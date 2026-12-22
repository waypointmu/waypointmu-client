// SPDX-License-Identifier: GPL-3.0-or-later

package datahist

import (
	"bytes"
	"context"
	"errors"
	"time"

	"github.com/waypointmu/waypointmu/front/gui"
	"github.com/waypointmu/waypointmu/line"

	"github.com/waypointmu/waypointmu-client/internal/attach"
)

// What the lines say where history is missing. They are lines of kind attach.KindHistoryGap, drawn
// by the window as dividers whose text a screen reader says.
const (
	NoKeyText    = "history is stored but this device does not have its key"
	MissingText  = "history gap: part of the stored history is missing"
	UnopenedText = "history gap: part of the stored history could not be opened and was left out"
)

const (
	pageSize = 200
	maxPages = 50 // 10,000 chunks, over 5 GiB of text: a bound, not a limit anyone meets
)

// Source is the data layer as a attach.HistorySource: the platform's sealed copy of a session,
// opened with the account's key.
//
// What it reads, and what it assumes. The text of a chunk is the game's bytes of the session at the
// offsets [seq_start, seq_end) (the relay's pipe/bridge sessions: the sequence is the byte offset,
// document 37 section 5). Each line this source returns carries as its Seq the offset just past the
// line's newline, so After (the newest seq held) and the merge by seq mean what they mean for the
// holder's numbering. Sessions whose live sequence is not a byte offset (engine sessions numbered
// by line) are not merged correctly by seq; that is not verified against a running relay.
//
// Nothing is returned (no error) when nobody is signed in or the platform has no such history.
type Source struct {
	Client *Client
	Keys   Keys
	// Timeout bounds one Fetch (default 60 s).
	Timeout time.Duration
}

// Name implements attach.HistorySource.
func (*Source) Name() string { return "data-layer" }

func gapLine(text string, seq uint64) gui.Line {
	return gui.Line{Seq: seq, Kind: attach.KindHistoryGap, Spans: []gui.Span{{S: text}}}
}

// Fetch implements attach.HistorySource.
func (s *Source) Fetch(q attach.HistoryRequest) (attach.HistoryResult, error) {
	if s == nil || s.Client == nil || s.Client.Account == nil || q.Session == "" {
		return attach.HistoryResult{}, nil
	}
	timeout := s.Timeout
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	_, token, account, err := s.Client.Account.Session(ctx)
	if err != nil {
		if errors.Is(err, ErrNotSignedIn) {
			return attach.HistoryResult{}, nil
		}
		return attach.HistoryResult{}, err
	}
	if token == "" || account == "" {
		return attach.HistoryResult{}, nil
	}
	d := &reader{s: s, q: q, account: account, dec: line.NewDecoder(line.Options{MXP: line.Off, Pueblo: line.Off}), keys: map[string][]byte{}}
	if err := d.run(ctx); err != nil {
		if errors.Is(err, ErrNotSignedIn) || errors.Is(err, ErrNoHistory) {
			return attach.HistoryResult{}, nil
		}
		return attach.HistoryResult{}, err
	}
	return d.result(), nil
}

type reader struct {
	s       *Source
	q       attach.HistoryRequest
	account string
	dec     *line.Decoder
	keys    map[string][]byte

	out      []gui.Line
	notice   *gui.Line // the no-key line: first of all
	complete bool
	gapped   bool

	expect  int64 // the offset the next chunk must start at (-1: none yet)
	carry   []byte
	carryAt int64 // the offset of carry[0]
	skipTo  int64 // text below this offset is the spool's already
	fresh   bool  // the next text starts a line (false: after a gap, drop the partial line)
}

func (d *reader) key(id string) ([]byte, error) {
	if k, ok := d.keys[id]; ok {
		return k, nil
	}
	k, err := d.s.Keys.Get(d.account, id)
	if err != nil {
		return nil, err
	}
	d.keys[id] = k
	return k, nil
}

func (d *reader) run(ctx context.Context) error {
	from := int64(d.q.After)
	d.expect, d.skipTo, d.fresh, d.complete = -1, from, true, true
	for page := 0; page < maxPages; page++ {
		rows, err := d.s.Client.Chunks(ctx, d.q.Session, from, pageSize)
		if err != nil {
			return err
		}
		n := 0
		for _, c := range rows {
			if d.expect >= 0 && c.SeqEnd <= d.expect {
				continue // the page's overlap with the last one
			}
			n++
			if stop := d.chunk(c); stop {
				d.finish()
				return nil
			}
		}
		if len(rows) < pageSize || n == 0 {
			break
		}
		from = rows[len(rows)-1].SeqEnd
	}
	d.finish()
	return nil
}

// chunk takes one chunk in order; it reports true when reading cannot go on (no key).
func (d *reader) chunk(c Chunk) (stop bool) {
	if d.expect >= 0 && c.SeqStart != d.expect {
		d.lose(MissingText, c.SeqStart)
	} else if d.expect < 0 && c.SeqStart > d.skipTo {
		d.lose(MissingText, c.SeqStart) // text the spool asked for is not stored
	}
	key, err := d.key(c.KeyID)
	if err != nil {
		if errors.Is(err, ErrNoKey) {
			l := gapLine(NoKeyText, 0)
			d.notice = &l
			d.complete = false
			return true
		}
		d.lose(UnopenedText, c.SeqEnd)
		d.expect = c.SeqEnd
		return false
	}
	plain, err := OpenChunk(key, d.q.Session, c.SeqStart, c.SeqEnd, c.Sealed)
	if err != nil {
		d.lose(UnopenedText, c.SeqEnd)
		d.expect = c.SeqEnd
		return false
	}
	d.expect = c.SeqEnd
	at := c.SeqStart
	if d.skipTo > at { // the part the spool already has
		cut := min(d.skipTo-at, int64(len(plain)))
		plain, at = plain[cut:], at+cut
	}
	if len(d.carry) == 0 {
		d.carryAt = at
	}
	d.carry = append(d.carry, plain...)
	d.lines()
	return false
}

// lose ends the text read so far (a half line before the hole is shown as it is) and puts a gap
// line where the hole is; the text after it starts in the middle of a line, which is dropped.
func (d *reader) lose(text string, nextSeq int64) {
	d.flush()
	d.out = append(d.out, gapLine(text, d.lastSeq()))
	d.gapped, d.complete, d.fresh = true, false, false
	d.carry, d.carryAt = nil, 0
	_ = nextSeq
}

func (d *reader) lastSeq() uint64 {
	if n := len(d.out); n > 0 {
		return d.out[n-1].Seq
	}
	return 0
}

// lines turns the whole lines in carry into lines.
func (d *reader) lines() {
	for {
		i := bytes.IndexByte(d.carry, '\n')
		if i < 0 {
			return
		}
		raw := d.carry[:i]
		end := d.carryAt + int64(i) + 1
		d.carry, d.carryAt = d.carry[i+1:], end
		if !d.fresh {
			d.fresh = true // the rest of a line cut by the hole
			continue
		}
		d.emit(d.dec.Decode(string(bytes.TrimSuffix(raw, []byte{'\r'}))), end)
	}
}

func (d *reader) emit(res line.Result, end int64) {
	for _, l := range res.Lines {
		g := gui.LineFrom(l, "")
		g.Seq = uint64(end)
		d.out = append(d.out, g)
	}
}

// flush shows text with no newline at its end as a prompt line.
func (d *reader) flush() {
	if len(d.carry) > 0 && d.fresh {
		end := d.carryAt + int64(len(d.carry))
		d.emit(d.dec.DecodePrompt(string(d.carry)), end)
	}
	d.emit(d.dec.Flush(), d.carryAt+int64(len(d.carry)))
	d.carry = nil
}

func (d *reader) finish() {
	d.flush()
}

func (d *reader) result() attach.HistoryResult {
	var res attach.HistoryResult
	if d.notice != nil {
		res.Lines = []gui.Line{*d.notice}
		return res
	}
	lines := d.out
	if d.q.Limit > 0 && len(lines) > d.q.Limit {
		lines = lines[len(lines)-d.q.Limit:]
	}
	for i := range lines {
		lines[i].Session = d.q.Session
	}
	res.Lines = lines
	for _, l := range lines {
		if l.Kind != attach.KindHistoryGap {
			res.First = l.Seq
			break
		}
	}
	res.Complete = d.complete && !d.gapped && (d.q.Limit <= 0 || len(d.out) <= d.q.Limit)
	return res
}
