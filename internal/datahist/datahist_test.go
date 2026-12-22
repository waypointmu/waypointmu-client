// SPDX-License-Identifier: GPL-3.0-or-later

package datahist

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/waypointmu/waypointmu/front/gui"

	"github.com/waypointmu/waypointmu-client/internal/attach"
	"github.com/waypointmu/waypointmu-client/internal/secrets"
)

// fakeAPI mimics PostgREST: named parameters, bytea as "\x" hex, errors as {"message"} with the
// status the platform's codes map to (PT404 -> 404).
type fakeAPI struct {
	mu      sync.Mutex
	token   string
	chunks  map[string][]Chunk // by session
	held    []Held
	calls   []string
	kept    map[string]bool
	forgot  []string
	signOut []bool
	fail    int // a status to answer every call with
}

func (f *fakeAPI) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		fn := strings.TrimPrefix(r.URL.Path, "/rpc/")
		f.calls = append(f.calls, fn)
		if r.Header.Get("Authorization") != "Bearer "+f.token {
			http.Error(w, `{"message":"JWT expired"}`, 401)
			return
		}
		if f.fail != 0 {
			w.WriteHeader(f.fail)
			_, _ = w.Write([]byte(`{"message":"history is closed"}`))
			return
		}
		var a map[string]any
		_ = json.NewDecoder(r.Body).Decode(&a)
		switch fn {
		case "my_history":
			_ = json.NewEncoder(w).Encode(f.held)
		case "get_history_chunks":
			sid, _ := a["p_session"].(string)
			cs, ok := f.chunks[sid]
			if !ok {
				w.WriteHeader(404)
				_, _ = w.Write([]byte(`{"message":"no such history","code":"PT404"}`))
				return
			}
			from, _ := a["p_from_seq"].(float64)
			limit, _ := a["p_limit"].(float64)
			var rows []map[string]any
			for _, c := range cs {
				if float64(c.SeqEnd) >= from && len(rows) < int(limit) {
					rows = append(rows, map[string]any{"seq_start": c.SeqStart, "seq_end": c.SeqEnd,
						"sealed": `\x` + hex.EncodeToString(c.Sealed), "key_id": c.KeyID, "created_at": "2026-12-21T00:00:00Z"})
				}
			}
			_ = json.NewEncoder(w).Encode(rows)
		case "keep_history":
			if f.kept == nil {
				f.kept = map[string]bool{}
			}
			f.kept[a["p_session"].(string)] = a["p_keep"].(bool)
		case "forget_history":
			f.forgot = append(f.forgot, a["p_session"].(string))
		case "sign_out_history":
			f.signOut = append(f.signOut, a["p_keep"].(bool))
			_, _ = w.Write([]byte("3"))
		default:
			w.WriteHeader(404)
		}
	})
}

type acct struct{ rest, token, id string }

func (a acct) Session(context.Context) (string, string, string, error) {
	return a.rest, a.token, a.id, nil
}

var theKey = []byte("0123456789abcdef0123456789abcdef")

const keyID = "00112233445566ff"

func seal(t *testing.T, sid string, start int64, text string, key []byte) Chunk {
	t.Helper()
	s, err := SealChunk(key, []byte("nonce-12byte"), sid, start, []byte(text))
	if err != nil {
		t.Fatal(err)
	}
	return Chunk{SeqStart: start, SeqEnd: start + int64(len(text)), Sealed: s, KeyID: keyID}
}

// split cuts text into chunks of the given sizes, each sealed in its place.
func split(t *testing.T, sid, text string, sizes ...int) []Chunk {
	var out []Chunk
	at := 0
	for _, n := range sizes {
		out = append(out, seal(t, sid, int64(at), text[at:at+n], theKey))
		at += n
	}
	return out
}

func newSource(t *testing.T, f *fakeAPI, withKey bool) (*Source, *httptest.Server) {
	t.Helper()
	srv := httptest.NewServer(f.handler())
	t.Cleanup(srv.Close)
	mem := secrets.NewMemory()
	keys := Keys{S: mem}
	if withKey {
		if err := keys.Put("acct-1", keyID, base64.StdEncoding.EncodeToString(theKey)); err != nil {
			t.Fatal(err)
		}
	}
	return &Source{Client: &Client{Account: acct{srv.URL, f.token, "acct-1"}}, Keys: keys}, srv
}

func texts(ls []gui.Line) []string {
	var out []string
	for _, l := range ls {
		out = append(out, l.Kind+":"+l.Text())
	}
	return out
}

const body = "one\ntwo\nthree\nfour\n"

func TestReadsAcrossChunksAndSeqIsLineEnd(t *testing.T) {
	f := &fakeAPI{token: "tok", chunks: map[string][]Chunk{"s1": split(t, "s1", body, 6, 5, 8)}}
	src, _ := newSource(t, f, true)
	r, err := src.Fetch(attach.HistoryRequest{Tab: "t", Session: "s1"})
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(texts(r.Lines), "|"); got != "game:one|game:two|game:three|game:four" {
		t.Fatalf("lines %v", got)
	}
	var seqs []uint64
	for _, l := range r.Lines {
		seqs = append(seqs, l.Seq)
	}
	if seqs[0] != 4 || seqs[3] != uint64(len(body)) || !r.Complete || r.First != 4 {
		t.Fatalf("seqs %v complete %v first %d", seqs, r.Complete, r.First)
	}
	if r.Lines[0].Session != "s1" {
		t.Fatalf("session %q", r.Lines[0].Session)
	}
}

func TestAfterSkipsWhatTheSpoolHolds(t *testing.T) {
	f := &fakeAPI{token: "tok", chunks: map[string][]Chunk{"s1": split(t, "s1", body, 6, 5, 8)}}
	src, _ := newSource(t, f, true)
	r, err := src.Fetch(attach.HistoryRequest{Session: "s1", After: 8}) // "one\ntwo\n" held
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(texts(r.Lines), "|"); got != "game:three|game:four" || !r.Complete {
		t.Fatalf("lines %v complete %v", got, r.Complete)
	}
	if r.Lines[0].Seq != 14 {
		t.Fatalf("seq %d", r.Lines[0].Seq)
	}
}

func TestLimitKeepsTheNewest(t *testing.T) {
	f := &fakeAPI{token: "tok", chunks: map[string][]Chunk{"s1": split(t, "s1", body, 19)}}
	src, _ := newSource(t, f, true)
	r, _ := src.Fetch(attach.HistoryRequest{Session: "s1", Limit: 2})
	if got := strings.Join(texts(r.Lines), "|"); got != "game:three|game:four" || r.Complete {
		t.Fatalf("%v complete %v", got, r.Complete)
	}
}

func TestMissingChunkIsAGapLineNotGuessedText(t *testing.T) {
	cs := split(t, "s1", body, 6, 5, 8)
	f := &fakeAPI{token: "tok", chunks: map[string][]Chunk{"s1": {cs[0], cs[2]}}} // the middle one is gone
	src, _ := newSource(t, f, true)
	r, err := src.Fetch(attach.HistoryRequest{Session: "s1"})
	if err != nil {
		t.Fatal(err)
	}
	got := strings.Join(texts(r.Lines), "|")
	// chunk 1 "one\ntw" shows its complete line and its half line "tw"; the text after the hole starts
	// in the middle of a line ("ee" of three), which is dropped, then whole lines come.
	if got != "game:one|game:tw|history-gap:"+MissingText+"|game:four" || r.Complete {
		t.Fatalf("lines %v complete %v", got, r.Complete)
	}
}

func TestStartMissingIsAGap(t *testing.T) {
	cs := split(t, "s1", body, 6, 5, 8)
	f := &fakeAPI{token: "tok", chunks: map[string][]Chunk{"s1": cs[1:]}}
	src, _ := newSource(t, f, true)
	r, _ := src.Fetch(attach.HistoryRequest{Session: "s1"})
	if len(r.Lines) == 0 || r.Lines[0].Kind != attach.KindHistoryGap || r.Complete {
		t.Fatalf("lines %v complete %v", texts(r.Lines), r.Complete)
	}
}

func TestNoKeySaysSo(t *testing.T) {
	f := &fakeAPI{token: "tok", chunks: map[string][]Chunk{"s1": split(t, "s1", body, 19)}}
	src, _ := newSource(t, f, false)
	r, err := src.Fetch(attach.HistoryRequest{Session: "s1"})
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Lines) != 1 || r.Lines[0].Kind != attach.KindHistoryGap || r.Lines[0].Text() != NoKeyText || r.Lines[0].Seq != 0 {
		t.Fatalf("%v", texts(r.Lines))
	}
	if NoKeyText != "history is stored but this device does not have its key" {
		t.Fatal("the wording is part of the contract")
	}
}

func TestChunkMovedToAnotherPlaceDoesNotOpen(t *testing.T) {
	cs := split(t, "s1", body, 6, 5, 8)
	// the second chunk of another session: AAD names the other session
	other := seal(t, "s2", 6, body[6:11], theKey)
	cs[1] = other
	f := &fakeAPI{token: "tok", chunks: map[string][]Chunk{"s1": cs}}
	src, _ := newSource(t, f, true)
	r, _ := src.Fetch(attach.HistoryRequest{Session: "s1"})
	if got := strings.Join(texts(r.Lines), "|"); !strings.Contains(got, UnopenedText) || strings.Contains(got, "two") && strings.Contains(got, "game:two") {
		t.Fatalf("lines %v", got)
	}
	// and a chunk with its range claimed wrongly does not open either
	c := seal(t, "s1", 0, "abc\n", theKey)
	c.SeqEnd = 99
	if _, err := OpenChunk(theKey, "s1", c.SeqStart, c.SeqEnd, c.Sealed); !errors.Is(err, ErrBadChunk) {
		t.Fatalf("err %v", err)
	}
}

func TestNotSignedInReadsNothing(t *testing.T) {
	f := &fakeAPI{token: "tok", chunks: map[string][]Chunk{"s1": split(t, "s1", body, 19)}}
	src, srv := newSource(t, f, true)
	src.Client.Account = acct{srv.URL, "", ""}
	r, err := src.Fetch(attach.HistoryRequest{Session: "s1"})
	if err != nil || len(r.Lines) != 0 {
		t.Fatalf("%v %v", r, err)
	}
	if len(f.calls) != 0 {
		t.Fatalf("called the platform signed out: %v", f.calls)
	}
	// a token the platform refuses (expired) is also "not signed in", not an error line
	src.Client.Account = acct{srv.URL, "stale", "acct-1"}
	if r, err := src.Fetch(attach.HistoryRequest{Session: "s1"}); err != nil || len(r.Lines) != 0 {
		t.Fatalf("%v %v", r, err)
	}
}

func TestNoSuchHistoryReadsNothing(t *testing.T) {
	f := &fakeAPI{token: "tok", chunks: map[string][]Chunk{}}
	src, _ := newSource(t, f, true)
	if r, err := src.Fetch(attach.HistoryRequest{Session: "nope"}); err != nil || len(r.Lines) != 0 {
		t.Fatalf("%v %v", r, err)
	}
}

func TestRefusalIsAnErrorWithTheirWords(t *testing.T) {
	f := &fakeAPI{token: "tok", fail: 409}
	src, _ := newSource(t, f, true)
	_, err := src.Fetch(attach.HistoryRequest{Session: "s1"})
	var re *RefusedError
	if !errors.As(err, &re) || re.Status != 409 || err.Error() != "history is closed" {
		t.Fatalf("err %v", err)
	}
}

func TestPagingWalksAllChunks(t *testing.T) {
	var text strings.Builder
	var sizes []int
	for i := 0; i < 450; i++ {
		text.WriteString("x\n")
		sizes = append(sizes, 2)
	}
	f := &fakeAPI{token: "tok", chunks: map[string][]Chunk{"s1": split(t, "s1", text.String(), sizes...)}}
	src, _ := newSource(t, f, true)
	r, _ := src.Fetch(attach.HistoryRequest{Session: "s1"})
	if len(r.Lines) != 450 || !r.Complete || r.Lines[449].Seq != 900 {
		t.Fatalf("%d lines complete %v", len(r.Lines), r.Complete)
	}
}

func TestMyHistoryKeepForgetSignOut(t *testing.T) {
	f := &fakeAPI{token: "tok", held: []Held{{Session: "s1", World: "w", Keep: true, Bytes: 12}}}
	_, srv := newSource(t, f, true)
	c := &Client{Account: acct{srv.URL, "tok", "acct-1"}}
	ctx := context.Background()
	h, err := c.MyHistory(ctx)
	if err != nil || len(h) != 1 || h[0].Session != "s1" || !h[0].Keep {
		t.Fatalf("%v %v", h, err)
	}
	if err := c.Keep(ctx, "s1", false); err != nil || f.kept["s1"] {
		t.Fatalf("keep %v %v", err, f.kept)
	}
	if err := c.Forget(ctx, "s1"); err != nil || len(f.forgot) != 1 {
		t.Fatal(err)
	}
	if n, err := c.SignOut(ctx, true); err != nil || n != 3 || !f.signOut[0] {
		t.Fatalf("%d %v", n, err)
	}
	if _, err := (&Client{}).MyHistory(ctx); !errors.Is(err, ErrNotSignedIn) {
		t.Fatalf("%v", err)
	}
}

func TestKeysValidateAndNeverLeak(t *testing.T) {
	mem := secrets.NewMemory()
	k := Keys{S: mem}
	good := base64.StdEncoding.EncodeToString(theKey)
	for _, bad := range [][3]string{{"", keyID, good}, {"a", "xyz", good}, {"a", keyID, "!!"}, {"a", keyID, base64.StdEncoding.EncodeToString([]byte("short"))}} {
		err := k.Put(bad[0], bad[1], bad[2])
		if err == nil {
			t.Fatalf("accepted %v", bad)
		}
		if strings.Contains(err.Error(), good) {
			t.Fatal("an error carries the key")
		}
	}
	if _, err := k.Get("a", keyID); !errors.Is(err, ErrNoKey) {
		t.Fatalf("%v", err)
	}
	if err := k.Put("a", keyID, good); err != nil {
		t.Fatal(err)
	}
	got, err := k.Get("a", keyID)
	if err != nil || string(got) != string(theKey) {
		t.Fatalf("%v", err)
	}
	if _, err := k.Get("b", keyID); !errors.Is(err, ErrNoKey) {
		t.Fatal("another account's key")
	}
	if err := k.Forget("a", keyID); err != nil {
		t.Fatal(err)
	}
	if _, err := k.Get("a", keyID); !errors.Is(err, ErrNoKey) {
		t.Fatal("still there")
	}
}
