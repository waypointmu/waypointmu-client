// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"encoding/json"
	"errors"
	"io/fs"
	"strings"
	"time"

	"github.com/waypointmu/gmpp/api"
	"github.com/waypointmu/gmpp/highlight"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// Syntax highlighting as data: gmpp.highlight and gmpp.highlight.lines. The JSON shapes are in
// contract.go (section "Highlighting"). With `file` the call reads the open project (its macros, its off
// lines, an unsaved buffer); with `text` and no file it is a pure function of the text and needs no
// project and no root, so any caller (the object editor included) can use it.

// highlightClassesVersion changes when a class name is added, renamed or removed (docs/highlight.md of
// gmpp is the vocabulary), so a client can tell its theme table is out of date.
const highlightClassesVersion = 1

// flag bits of a token's "f": the highlight package's own values (bit i is flagNames[i]).
var flagBit = map[string]uint8{"unknown": 1, "deprecated": 2, "dynamic": 4, "off": 8, "lazy": 16, "broken": 32, "dropped": 64}

type hlRange struct {
	FromLine int `json:"fromLine"`
	ToLine   int `json:"toLine"`
}

type hlReq struct {
	projRef
	File            string              `json:"file"`
	Text            *string             `json:"text"`
	Dialect         string              `json:"dialect"`
	Defines         []string            `json:"defines"`
	Deprecated      []string            `json:"deprecated"`
	Range           *hlRange            `json:"range"`
	State           *api.HighlightState `json:"state"`
	MaxBytes        int                 `json:"maxBytes"`
	CheckpointEvery int                 `json:"checkpointEvery"`
	MarkUnclosed    bool                `json:"markUnclosed"`
	FromLine        int                 `json:"fromLine"`
	ToLine          int                 `json:"toLine"`
}

// hlTok is one token in the compact keys.
type hlTok struct {
	S  int    `json:"s"`
	E  int    `json:"e"`
	US int    `json:"us"`
	UE int    `json:"ue"`
	C  string `json:"c"`
	F  uint8  `json:"f,omitempty"`
	D  int    `json:"d,omitempty"`
	R  *int32 `json:"r,omitempty"`
}

type hlCheckpoint struct {
	Line   int                `json:"line"`
	Offset int                `json:"offset"`
	State  api.HighlightState `json:"state"`
}

type hlReply struct {
	File           string             `json:"file,omitempty"`
	Generation     uint64             `json:"generation,omitempty"`
	Tokens         []hlTok            `json:"tokens"`
	ClassesVersion int                `json:"classesVersion"`
	Partial        bool               `json:"partial,omitempty"`
	FromLine       int                `json:"fromLine"`
	ToLine         int                `json:"toLine"`
	State          api.HighlightState `json:"state"`
	Checkpoints    []hlCheckpoint     `json:"checkpoints,omitempty"`
	Took           time.Duration      `json:"took"`
	TookMs         float64            `json:"tookMs"`
}

func (s *Service) registerHighlight(d *diskbridge.Dispatcher) {
	d.HandleCaller("gmpp.highlight", func(c diskbridge.Caller, p json.RawMessage) (any, error) { return s.callHighlight(c, p, false) })
	d.HandleCaller("gmpp.highlight.lines", func(c diskbridge.Caller, p json.RawMessage) (any, error) { return s.callHighlight(c, p, true) })
}

func hlBad(msg string) error { return &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: msg} }

// hlDefines reads "NAME", "NAME=value" and "F(a,b)=body".
func hlDefines(in []string) ([]api.HighlightDefine, error) {
	var out []api.HighlightDefine
	for _, d := range in {
		name, val, _ := strings.Cut(d, "=")
		params := false
		if i := strings.IndexByte(name, '('); i > 0 && strings.HasSuffix(name, ")") {
			name, params = name[:i], true
		}
		name = strings.TrimSpace(name)
		if name == "" {
			return nil, hlBad("a define has no name: " + jsonQuote(d))
		}
		out = append(out, api.HighlightDefine{Name: name, Value: val, Params: params})
	}
	return out, nil
}

func (s *Service) callHighlight(c diskbridge.Caller, p json.RawMessage, lines bool) (any, error) {
	a, err := diskbridge.Decode[hlReq](p)
	if err != nil {
		return nil, err
	}
	if a.Text == nil && a.File == "" {
		return nil, hlBad("highlight needs a file (a project file) or a text")
	}
	if a.Text != nil {
		if err := checkText(*a.Text); err != nil {
			return nil, err
		}
	}
	if _, ok := highlight.DialectByName(a.Dialect); !ok {
		return nil, hlBad("unknown dialect " + jsonQuote(a.Dialect) + " (want auto, mush, lisp, umpp)")
	}
	if a.CheckpointEvery < 0 {
		return nil, hlBad("checkpointEvery is not negative")
	}
	o := api.HighlightOptions{Dialect: a.Dialect, Deprecated: a.Deprecated, MaxBytes: a.MaxBytes,
		CheckpointEvery: a.CheckpointEvery, MarkUnclosed: a.MarkUnclosed}
	if o.Defines, err = hlDefines(a.Defines); err != nil {
		return nil, err
	}
	if lines {
		if a.FromLine < 1 || a.ToLine < a.FromLine {
			return nil, hlBad("highlight.lines needs fromLine >= 1 and toLine >= fromLine")
		}
	}
	if a.Range != nil && (a.Range.FromLine < 1 || a.Range.ToLine < a.Range.FromLine) {
		return nil, hlBad("range needs fromLine >= 1 and toLine >= fromLine")
	}
	st := api.HighlightState{}
	if a.State != nil {
		st = *a.State
	}
	hasState := a.State != nil

	t0 := time.Now()
	var res *api.HighlightResult
	var gen uint64
	file := ""
	err = diskbridge.Guard("gmpp.highlight", func() error {
		var e error
		if a.File == "" { // pure: the text is all there is
			text := *a.Text
			if len(o.Defines) > 0 {
				o.WithOff = true
			}
			res, e = hlRun(text, a.Range, hasState, lines, a, st, o, nil)
			return e
		}
		file, e = diskbridge.CleanPath(a.File)
		if e != nil {
			return e
		}
		pr, e := s.open(s.viewOf(c), a.Root, a.Dir)
		if e != nil {
			return e
		}
		text := a.Text
		if text == nil {
			t, ok := pr.FileText(file)
			if !ok {
				return &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: "no file " + jsonQuote(file) + " in the project"}
			}
			text = &t
		}
		gen = pr.Generation()
		res, e = hlRun(*text, a.Range, hasState, lines, a, st, o, func(from, to int, st api.HighlightState, o api.HighlightOptions, whole bool) (*api.HighlightResult, error) {
			if whole {
				return pr.HighlightFile(file, a.Text, o)
			}
			return pr.HighlightFileLines(file, a.Text, from, to, st, o)
		})
		return e
	})
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			err = &diskbridge.Error{Code: diskbridge.CodeNotFound, Message: err.Error()}
		}
		return nil, projErr(err)
	}
	return hlReplyOf(file, gen, res, time.Since(t0)), nil
}

// hlRun picks the whole-text or the lines call. project is nil for the pure text.
func hlRun(text string, rg *hlRange, hasState, lines bool, a hlReq, st api.HighlightState, o api.HighlightOptions,
	project func(from, to int, st api.HighlightState, o api.HighlightOptions, whole bool) (*api.HighlightResult, error)) (*api.HighlightResult, error) {
	if rg != nil && !lines { // keep the tokens that touch the lines (the state before them is still read)
		o.RangeStart, o.RangeEnd = lineByteRange(text, rg.FromLine, rg.ToLine)
	}
	whole := !lines && !hasState
	from, to := a.FromLine, a.ToLine
	if !lines { // a text that starts with a given state: its first line is the state's line
		from, to = 1, 1<<30
	}
	if project != nil {
		return project(from, to, st, o, whole)
	}
	if whole {
		return api.HighlightText(text, o)
	}
	return api.HighlightLines(text, from, to, st, o)
}

// lineByteRange is the byte range of lines from..to (1-based, inclusive) of text, end > start.
func lineByteRange(text string, from, to int) (int, int) {
	start, end, line := -1, len(text), 1
	if from == 1 {
		start = 0
	}
	for i := 0; i < len(text); i++ {
		if text[i] != '\n' {
			continue
		}
		if line == to {
			end = i + 1
			break
		}
		line++
		if line == from {
			start = i + 1
		}
	}
	if start < 0 {
		start = len(text)
	}
	if end <= start {
		end = start + 1
	}
	return start, end
}

func hlReplyOf(file string, gen uint64, r *api.HighlightResult, took time.Duration) *hlReply {
	out := &hlReply{File: file, Generation: gen, ClassesVersion: highlightClassesVersion, Partial: r.Partial,
		FromLine: r.FromLine, ToLine: r.ToLine, State: r.End, Took: took, TookMs: float64(took) / float64(time.Millisecond)}
	out.Tokens = make([]hlTok, len(r.Tokens))
	var refs []int32
	for i, t := range r.Tokens {
		tk := hlTok{S: t.Start, E: t.End, US: t.UStart, UE: t.UEnd, C: t.Class, D: t.Depth}
		for _, f := range t.Flags {
			tk.F |= flagBit[f]
		}
		if t.Ref >= 0 {
			if refs == nil {
				refs = make([]int32, 0, 64)
			}
			if len(refs) == cap(refs) { // a fresh block: earlier pointers stay valid
				refs = make([]int32, 0, 2*cap(refs))
			}
			refs = append(refs, int32(t.Ref))
			tk.R = &refs[len(refs)-1]
		}
		out.Tokens[i] = tk
	}
	for _, c := range r.Checkpoints {
		out.Checkpoints = append(out.Checkpoints, hlCheckpoint{Line: c.Line, Offset: int(c.Offset), State: c.State})
	}
	return out
}
