// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

type hlTokT struct {
	S, E, US, UE int
	C            string
	F, D         int
	R            *int
}

func hlToks(t *testing.T, m map[string]any) []hlTokT {
	t.Helper()
	b, _ := json.Marshal(m["tokens"])
	var raw []struct {
		S  int    `json:"s"`
		E  int    `json:"e"`
		US int    `json:"us"`
		UE int    `json:"ue"`
		C  string `json:"c"`
		F  int    `json:"f"`
		D  int    `json:"d"`
		R  *int   `json:"r"`
	}
	if err := json.Unmarshal(b, &raw); err != nil {
		t.Fatal(err)
	}
	out := make([]hlTokT, len(raw))
	for i, r := range raw {
		out[i] = hlTokT{r.S, r.E, r.US, r.UE, r.C, r.F, r.D, r.R}
	}
	return out
}

func hasHl(toks []hlTokT, text, class, word string) bool {
	for _, k := range toks {
		if k.C == class && text[k.S:k.E] == word {
			return true
		}
	}
	return false
}

func hlFlagOf(toks []hlTokT, text, word string, bit int) bool {
	for _, k := range toks {
		if text[k.S:k.E] == word && k.F&bit != 0 {
			return true
		}
	}
	return false
}

func TestHighlightPureText(t *testing.T) {
	e := newEnv(t) // no root granted: a pure call needs none
	text := "# note\n&A #10=[add(1,2)] 😀 [get(#10/B)] [nosuch(1)]\n"
	m := asMap(t, e.ok("gmpp.highlight", map[string]any{"text": text}))
	toks := hlToks(t, m)
	for _, w := range [][2]string{{"comment-hash", "# note"}, {"function", "add"}, {"attr-name", "B"}} {
		if !hasHl(toks, text, w[0], w[1]) {
			t.Errorf("missing %v in %v", w, toks)
		}
	}
	if !hlFlagOf(toks, text, "nosuch", 1) {
		t.Error("nosuch should carry the unknown bit")
	}
	for _, k := range toks { // utf-16 offsets: the emoji is two units, four bytes
		if text[k.S:k.E] == "get" && k.US != k.S-2 {
			t.Errorf("get: bytes %d utf-16 %d", k.S, k.US)
		}
	}
	if m["classesVersion"].(float64) != 1 || m["file"] != nil || m["generation"] != nil {
		t.Errorf("%v", m)
	}
	if m["state"] == nil || m["toLine"].(float64) != 2 || m["fromLine"].(float64) != 1 {
		t.Errorf("%v", m)
	}
	// defines in a pure call: the branch the text's own conditions do not take is off
	src := "#ifdef DEBUG\n&A #10=a\n#else\n&B #10=b\n#endif\n"
	toks = hlToks(t, asMap(t, e.ok("gmpp.highlight", map[string]any{"text": src, "defines": []string{"DEBUG"}})))
	if hlFlagOf(toks, src, "a", 8) == hlFlagOf(toks, src, "b", 8) {
		t.Errorf("exactly one branch is off: %v", toks)
	}
	// deprecated names and the mark of an unclosed opener
	toks = hlToks(t, asMap(t, e.ok("gmpp.highlight", map[string]any{"text": "think [add(1,2\n", "deprecated": []string{"add"}, "markUnclosed": true})))
	if !hlFlagOf(toks, "think [add(1,2\n", "add", 2) || !hlFlagOf(toks, "think [add(1,2\n", "[", 32) {
		t.Errorf("%v", toks)
	}
	// a range keeps the tokens of those lines
	toks = hlToks(t, asMap(t, e.ok("gmpp.highlight", map[string]any{"text": text, "range": map[string]any{"fromLine": 2, "toLine": 2}})))
	for _, k := range toks {
		if k.E <= len("# note\n") {
			t.Errorf("a token of line 1 in a line 2 range: %v", k)
		}
	}
	if len(toks) == 0 {
		t.Error("no token in the range")
	}
}

func TestHighlightBadInput(t *testing.T) {
	e := newEnv(t)
	for name, p := range map[string]map[string]any{
		"no file or text": {},
		"bad dialect":     {"text": "x", "dialect": "cobol"},
		"bad define":      {"text": "x", "defines": []string{"=1"}},
		"bad range":       {"text": "x", "range": map[string]any{"fromLine": 3, "toLine": 2}},
		"neg checkpoint":  {"text": "x", "checkpointEvery": -1},
	} {
		if c := e.code("gmpp.highlight", p); c != "bad-request" {
			t.Errorf("%s: %s", name, c)
		}
	}
	if c := e.code("gmpp.highlight.lines", map[string]any{"text": "x", "fromLine": 0, "toLine": 1}); c != "bad-request" {
		t.Error(c)
	}
	if c := e.code("gmpp.highlight.lines", map[string]any{"text": "x"}); c != "bad-request" {
		t.Error(c)
	}
	// a state that is not a state
	if _, rep := e.call("gmpp.highlight.lines", map[string]any{"text": "x", "fromLine": 1, "toLine": 1, "state": "no"}); rep.OK || rep.Error.Code != "bad-request" {
		t.Errorf("%+v", rep)
	}
	// oversize guard
	big := strings.Repeat("&A #10=x\n", diskbridge.DefaultMaxBytes/8)
	if c := e.code("gmpp.highlight", map[string]any{"text": big}); c != "too-large" {
		t.Errorf("oversize: %s", c)
	}
	// a long text below the cap and a small maxBytes reads coarsely
	m := asMap(t, e.ok("gmpp.highlight", map[string]any{"text": strings.Repeat("# c\n&A #10=[add(1,2)]\n", 200), "maxBytes": 100}))
	if m["partial"] != true {
		t.Errorf("maxBytes: %v", m["partial"])
	}
}

const hlFile = "#define FN(a) [add(a,1)]\n#ifdef DEBUG\n&A #10=dbg\n#else\n&B #10=rel\n#endif\n#if FN(1) && NOSUCH\n&C #10=x\n#endif\n&D #10=FN(2) [nosuch(1)]\n"

func newHlEnv(t *testing.T) *liveEnv {
	t.Helper()
	le := newLiveEnv(t)
	for n, c := range map[string]string{"gmpp-project.json": `{"roots":["h.mush"]}` + "\n", "h.mush": hlFile, "secret.mush": "&S #10=x\n"} {
		if err := os.WriteFile(filepath.Join(le.dir, n), []byte(c), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return le
}

func TestHighlightProjectFileDefinesAndOffLines(t *testing.T) {
	le := newHlEnv(t)
	m := asMap(t, le.ok("gmpp.highlight", le.proj(map[string]any{"file": "h.mush"})))
	toks := hlToks(t, m)
	if m["file"] != "h.mush" || m["generation"] == nil {
		t.Errorf("%v", m)
	}
	// the function-like macro is a macro of the build; NOSUCH is not
	if hlFlagOf(toks, hlFile, "FN", 1) || !hlFlagOf(toks, hlFile, "NOSUCH", 1) {
		t.Errorf("unknown flags: %v", toks)
	}
	// the off lines are the ones gmpp.offlines reports
	off := map[int]bool{}
	for _, r := range asMap(t, le.ok("gmpp.offlines", le.proj(map[string]any{"file": "h.mush"})))["ranges"].([]any) {
		rm := asMap(t, r)
		for l := int(rm["from"].(float64)); l <= int(rm["to"].(float64)); l++ {
			off[l] = true
		}
	}
	if len(off) == 0 {
		t.Fatal("the file has off lines")
	}
	for _, k := range toks {
		if line := strings.Count(hlFile[:k.S], "\n") + 1; (k.F&8 != 0) != off[line] {
			t.Errorf("line %d %q: off=%v, offlines says %v", line, hlFile[k.S:k.E], k.F&8 != 0, off[line])
		}
	}
	// the project's active options count: DEBUG on moves the off lines
	le.ok("gmpp.options.set", le.proj(map[string]any{"patch": map[string]any{"addDefines": []string{"DEBUG"}}}))
	toks2 := hlToks(t, asMap(t, le.ok("gmpp.highlight", le.proj(map[string]any{"file": "h.mush"}))))
	if hlFlagOf(toks2, hlFile, "dbg", 8) || !hlFlagOf(toks2, hlFile, "rel", 8) {
		t.Errorf("-DDEBUG: dbg is on and rel off: %v", toks2)
	}
	// a missing file; a file the caller may not read
	if c := le.code("gmpp.highlight", le.proj(map[string]any{"file": "nope.mush"})); c != "not-found" {
		t.Errorf("missing: %s", c)
	}
	if c := le.code("gmpp.highlight", le.proj(map[string]any{"file": "../x"})); c != "outside-root" {
		t.Errorf("outside: %s", c)
	}
}

func TestHighlightUnsavedBuffer(t *testing.T) {
	le := newHlEnv(t)
	buf := "&Z #10=[strlen(x)]\n"
	le.ok("gmpp.updateFile", le.proj(map[string]any{"name": "h.mush", "text": buf}))
	toks := hlToks(t, asMap(t, le.ok("gmpp.highlight", le.proj(map[string]any{"file": "h.mush"}))))
	if !hasHl(toks, buf, "function", "strlen") {
		t.Errorf("the unsaved buffer is what is read: %v", toks)
	}
	// text given with the call is read in place of the model's, and not stored
	other := "&Y #10=[mid(a,1,1)]\n"
	toks = hlToks(t, asMap(t, le.ok("gmpp.highlight", le.proj(map[string]any{"file": "h.mush", "text": other}))))
	if !hasHl(toks, other, "function", "mid") {
		t.Errorf("%v", toks)
	}
	toks = hlToks(t, asMap(t, le.ok("gmpp.highlight", le.proj(map[string]any{"file": "h.mush"}))))
	if !hasHl(toks, buf, "function", "strlen") {
		t.Error("the call's text was stored")
	}
	if b, _ := os.ReadFile(filepath.Join(le.dir, "h.mush")); string(b) != hlFile {
		t.Error("the buffer was written to disk")
	}
}

// tokenKey identifies a token apart from its identity in the list.
func tokenKey(k hlTokT) string {
	r := -1
	if k.R != nil {
		r = *k.R
	}
	return fmt.Sprint(k.S, k.E, k.US, k.UE, k.C, k.F, k.D, r)
}

func TestHighlightIncrementalEqualsFull(t *testing.T) {
	le := newHlEnv(t)
	for _, mode := range []string{"text", "file"} {
		t.Run(mode, func(t *testing.T) {
			base := map[string]any{}
			if mode == "file" {
				base = le.proj(map[string]any{"file": "h.mush"})
			} else {
				base["text"] = hlFile
				base["defines"] = []string{"FN(a)=[add(a,1)]"}
			}
			with := func(extra map[string]any) map[string]any {
				m := map[string]any{}
				for k, v := range base {
					m[k] = v
				}
				for k, v := range extra {
					m[k] = v
				}
				return m
			}
			full := asMap(t, le.ok("gmpp.highlight", with(map[string]any{"checkpointEvery": 1})))
			ft := hlToks(t, full)
			cps := full["checkpoints"].([]any)
			if len(cps) < 5 {
				t.Fatalf("%d checkpoints", len(cps))
			}
			for _, c := range cps {
				cp := asMap(t, c)
				from := int(cp["line"].(float64))
				part := asMap(t, le.ok("gmpp.highlight.lines", with(map[string]any{"fromLine": from, "toLine": 1 << 20, "state": cp["state"]})))
				var want []string
				for _, k := range ft {
					if k.S >= int(cp["offset"].(float64)) {
						want = append(want, tokenKey(k))
					}
				}
				var got []string
				for _, k := range hlToks(t, part) {
					got = append(got, tokenKey(k))
				}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("from line %d:\n got %v\nwant %v", from, got, want)
				}
				if !reflect.DeepEqual(part["state"], full["state"]) {
					t.Errorf("from line %d: end state differs", from)
				}
			}
			// one line: tokens of that logical line, and its end state is the next checkpoint's
			c2 := asMap(t, cps[2])
			c3 := asMap(t, cps[3])
			one := asMap(t, le.ok("gmpp.highlight.lines", with(map[string]any{"fromLine": c2["line"], "toLine": c2["line"], "state": c2["state"]})))
			if !reflect.DeepEqual(one["state"], c3["state"]) || one["fromLine"] != c2["line"] {
				t.Errorf("single line: %v vs checkpoint %v", one["state"], c3["state"])
			}
		})
	}
}

func TestHighlightPolicy(t *testing.T) {
	le := newHlEnv(t)
	// a caller with no folders can still highlight text
	none := diskbridge.Policy{Mode: diskbridge.ModeRoots, ReadOnly: true, Folders: []string{}}
	if rep := le.d.CallAs(diskbridge.Caller{ID: "pkg", Policy: none}, "gmpp.highlight", mustJSON(map[string]any{"text": "think x\n"})); !rep.OK {
		t.Errorf("pure text for a caller with no folder: %+v", rep.Error)
	}
	// ... but not a file of the project
	if rep := le.d.CallAs(diskbridge.Caller{ID: "pkg", Policy: none}, "gmpp.highlight", mustJSON(le.proj(map[string]any{"file": "h.mush"}))); rep.OK {
		t.Error("a file read needs read access")
	}
	// read-only is enough to read
	if rep := le.callAs("ro", true, "gmpp.highlight", le.proj(map[string]any{"file": "h.mush"})); !rep.OK {
		t.Errorf("read-only: %+v", rep.Error)
	}
	// a denied file
	deny := diskbridge.FileManagerPolicy()
	deny.Deny = []string{"secret.mush"}
	if rep := le.d.CallAs(diskbridge.Caller{ID: "d", Policy: deny}, "gmpp.highlight", mustJSON(le.proj(map[string]any{"file": "secret.mush"}))); rep.OK {
		t.Error("a denied file was highlighted")
	}
}

func TestHighlightPerformance(t *testing.T) {
	if testing.Short() {
		t.Skip()
	}
	e := newEnv(t)
	var sb strings.Builder
	sb.WriteString("#define BASE value\n")
	for i := 0; sb.Len() < 60*1024; i++ {
		fmt.Fprintf(&sb, "&ATTR%d #%d=$cmd%d *:@pemit %%#=[iter(%%0,add(##,%d))] BASE\n# comment %d\n", i%97, 10+i%40, i, i, i)
	}
	text := sb.String()
	req := mustJSON(map[string]any{"text": text})
	best := time.Hour
	var enc time.Duration
	for i := 0; i < 15; i++ {
		t0 := time.Now()
		rep := e.d.Call("gmpp.highlight", req)
		if d := time.Since(t0); d < best {
			best = d
		}
		if !rep.OK {
			t.Fatal(rep.Error)
		}
		t1 := time.Now()
		if _, err := json.Marshal(rep); err != nil {
			t.Fatal(err)
		}
		if d := time.Since(t1); i == 0 || d < enc {
			enc = d
		}
	}
	t.Logf("gmpp.highlight of %d bytes: %v through the dispatcher (JSON encoding %v more)", len(text), best, enc)
	if best+enc > hlBudget() {
		t.Fatalf("highlight took %v + %v", best, enc)
	}
	// the same text as a project file: macros and off lines come from the open project
	le := newHlEnv(t)
	if err := os.WriteFile(filepath.Join(le.dir, "h.mush"), []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
	le.ok("gmpp.open", le.proj(nil))
	freq := mustJSON(le.proj(map[string]any{"file": "h.mush"}))
	le.d.Call("gmpp.highlight", freq) // the first call builds the project's report
	fbest := time.Hour
	for i := 0; i < 15; i++ {
		t0 := time.Now()
		rep := le.d.Call("gmpp.highlight", freq)
		if d := time.Since(t0); d < fbest {
			fbest = d
		}
		if !rep.OK {
			t.Fatal(rep.Error)
		}
	}
	t.Logf("gmpp.highlight of the same text as a project file: %v through the dispatcher (before JSON encoding)", fbest)
	if fbest+enc > hlBudget() {
		t.Fatalf("file highlight took %v + %v", fbest, enc)
	}
}

// hlBudget is the 15 ms of the contract; the race detector slows the JSON encoding far more than ten times.
func hlBudget() time.Duration {
	if raceOn {
		return 500 * time.Millisecond
	}
	return 15 * time.Millisecond
}
