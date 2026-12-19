// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const b5Main = "#ifdef INSTALL\n" +
	"&INSTALLED #10=yes\n" +
	"#endif\n" +
	"#ifndef INSTALL\n" +
	"&PLAIN #10=plain\n" +
	"#endif\n" +
	"&ALWAYS #10=always\n"

func b5Env(t *testing.T) *liveEnv {
	t.Helper()
	le := newWbEnv(t)
	for n, c := range map[string]string{"opt.mush": b5Main, "other.mush": "&OTHER #10=other\n"} {
		if err := os.WriteFile(filepath.Join(le.dir, n), []byte(c), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return le
}

func compiledCommands(t *testing.T, pl any) float64 {
	t.Helper()
	return asMap(t, asMap(t, pl)["compiled"])["commands"].(float64)
}

func TestProjectForReportsTheProjectFile(t *testing.T) {
	le := newWbEnv(t)
	ref := asMap(t, le.ok("gmpp.projectFor", map[string]any{"root": le.root, "path": "wb.mush"}))
	if ref["found"] != true || ref["hasProjectFile"] != true || ref["configPath"] != "gmpp-project.json" || ref["configRel"] != "gmpp-project.json" || ref["role"] != "root" {
		t.Fatalf("%v", ref)
	}
	if err := os.Remove(filepath.Join(le.dir, "gmpp-project.json")); err != nil {
		t.Fatal(err)
	}
	ref = asMap(t, le.ok("gmpp.projectFor", map[string]any{"root": le.root, "path": "wb.mush"}))
	if ref["found"] != false || ref["hasProjectFile"] != false || ref["configPath"] != nil || ref["configRel"] != nil {
		t.Fatalf("%v", ref)
	}
}

func TestUploadPlanEntryAndArgv(t *testing.T) {
	le := b5Env(t)
	base := compiledCommands(t, le.ok("gmpp.upload.plan", le.proj(map[string]any{"entry": "opt.mush"})))
	// entry alone: the main file is opt.mush (PLAIN, ALWAYS), not the project's wb.mush
	other := compiledCommands(t, le.ok("gmpp.upload.plan", le.proj(map[string]any{"entry": "other.mush"})))
	if base != 3 || other != 2 { // the build's trailer counts
		t.Fatalf("base %v other %v", base, other)
	}
	// -DINSTALL turns the other branch on
	inst := asMap(t, le.ok("gmpp.upload.plan", le.proj(map[string]any{"entry": "opt.mush", "argv": []string{"-DINSTALL"}})))
	if compiledCommands(t, inst) != 3 {
		t.Fatalf("%v", inst)
	}
	txt := mustJSONString(inst["schedule"])
	if !strings.Contains(txt, "INSTALLED") || strings.Contains(txt, "PLAIN") {
		t.Fatalf("-DINSTALL did not change the plan: %s", txt)
	}
	if txt0 := mustJSONString(asMap(t, le.ok("gmpp.upload.plan", le.proj(map[string]any{"entry": "opt.mush"})))["schedule"]); !strings.Contains(txt0, "PLAIN") || strings.Contains(txt0, "INSTALLED") {
		t.Fatalf("%s", txt0)
	}
	// the old form (argv with the file) still works; -D=value and `-I dir` forms are read
	if c := compiledCommands(t, le.ok("gmpp.upload.plan", le.proj(map[string]any{"argv": []string{"-DINSTALL=1", "-I", ".", "opt.mush"}}))); c != 3 {
		t.Fatal(c)
	}
	le.ok("gmpp.upload.plan", le.proj(map[string]any{"entry": "opt.mush", "argv": []string{"-uf", "-w", "-b", "-imacros", "other.mush", "--game", "g"}}))
	// the project's own defines are kept under argv
	if err := os.WriteFile(filepath.Join(le.dir, "gmpp-project.json"), []byte(`{"roots":["opt.mush"],"defines":["INSTALL"]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	le.ok("gmpp.close", le.proj(nil))
	if txt := mustJSONString(asMap(t, le.ok("gmpp.upload.plan", le.proj(map[string]any{"argv": []string{"-b"}})))["schedule"]); !strings.Contains(txt, "INSTALLED") {
		t.Fatalf("%s", txt)
	}
	// refusals name the flag
	for _, c := range []struct {
		p    map[string]any
		want string
	}{
		{map[string]any{"argv": []string{"-Q"}}, "-Q"},
		{map[string]any{"argv": []string{"--nope=1"}}, "--nope=1"},
		{map[string]any{"argv": []string{"-h"}}, "-h"},
		{map[string]any{"argv": []string{"-D"}}, "-D"},
		{map[string]any{"argv": []string{"opt.mush"}, "entry": "other.mush"}, "entry"},
	} {
		m, rep := le.call("gmpp.upload.plan", le.proj(c.p))
		if rep.OK || rep.Error.Code != "bad-request" || !strings.Contains(rep.Error.Message, c.want) {
			t.Fatalf("%v: %v %+v", c.p, m, rep.Error)
		}
	}
}

func TestOffLinesDefinesIncludesWhatIf(t *testing.T) {
	le := b5Env(t)
	off := func(p map[string]any) []any {
		p["file"] = "opt.mush"
		return asMap(t, le.ok("gmpp.offlines", le.proj(p)))["ranges"].([]any)
	}
	rangeOf := func(r []any) string { return mustJSONString(r) }
	// opt.mush is no root of the project: entry gives the root, then INSTALL not defined: lines 1-3 off
	none := rangeOf(off(map[string]any{"entry": "opt.mush"}))
	if !strings.Contains(none, `"from":2`) || strings.Contains(none, `"from":5`) {
		t.Fatalf("%s", none)
	}
	// what-if INSTALL: the other branch is off (lines 4-6; the #ifndef line itself too)
	inst := rangeOf(off(map[string]any{"entry": "opt.mush", "options": map[string]any{"defines": []string{"INSTALL"}}}))
	if !strings.Contains(inst, `"from":5`) || strings.Contains(inst, `"from":2`) {
		t.Fatalf("%s", inst)
	}
	// the project itself is not changed
	if o := asMap(t, le.ok("gmpp.options.get", le.proj(nil)))["options"]; len(asMap(t, o)["defines"].([]any)) != 0 {
		t.Fatalf("%v", o)
	}
	// defines: INSTALL is defined only in the what-if
	has := func(rep any, name string) bool {
		for _, d := range asMap(t, rep)["defined"].([]any) {
			if asMap(t, d)["name"] == name {
				return true
			}
		}
		return false
	}
	if rep := le.ok("gmpp.defines", le.proj(map[string]any{"entry": "opt.mush"})); has(rep, "INSTALL") {
		t.Fatalf("%v", rep)
	}
	rep := le.ok("gmpp.defines", le.proj(map[string]any{"entry": "opt.mush", "options": map[string]any{"defines": []string{"INSTALL=2"}}}))
	if !has(rep, "INSTALL") || asMap(t, rep)["status"] != "done" {
		t.Fatalf("%v", rep)
	}
	// includes under a what-if include path
	tr := asMap(t, le.ok("gmpp.includes", le.proj(map[string]any{"options": map[string]any{"defines": []string{"X"}}})))
	if tr["root"] != "wb.mush" || tr["missing"].(float64) != 1 {
		t.Fatalf("%v", tr)
	}
	// an unsaved buffer counts in the what-if
	le.ok("gmpp.updateFile", le.proj(map[string]any{"name": "opt.mush", "text": "#ifdef Z\n&Z #10=z\n#endif\n"}))
	z := rangeOf(off(map[string]any{"entry": "opt.mush", "options": map[string]any{"defines": []string{}}}))
	if !strings.Contains(z, `"from":2`) {
		t.Fatalf("%s", z)
	}
	if z := rangeOf(off(map[string]any{"entry": "opt.mush", "options": map[string]any{"defines": []string{"Z"}}})); z != "[]" {
		t.Fatalf("%s", z)
	}
	// nothing was written
	if b, _ := os.ReadFile(filepath.Join(le.dir, "opt.mush")); string(b) != b5Main {
		t.Fatalf("%q", b)
	}
}

func TestOutputLocateOnAMarkerLine(t *testing.T) {
	le := newWbEnv(t)
	le.ok("gmpp.output", le.proj(map[string]any{"id": "m1"}))
	all := asMap(t, le.ok("gmpp.output.lines", map[string]any{"id": "m1", "from": 1, "count": 1000}))["lines"].([]any)
	var found int
	for _, l := range all {
		m := asMap(t, l)
		if !strings.HasPrefix(m["text"].(string), `\COBRALAUNCH_USER:`) {
			continue
		}
		found++
		loc := asMap(t, le.ok("gmpp.output.locate", map[string]any{"id": "m1", "line": m["n"]}))
		if loc["found"] != true || loc["marker"] != true || loc["file"] != "wb.mush" || loc["srcLine"] == nil {
			t.Fatalf("%v", loc)
		}
		want := map[string]float64{"Alice": 7, "Bob": 10}
		user := strings.TrimSpace(strings.TrimPrefix(m["text"].(string), `\COBRALAUNCH_USER:`))
		if loc["srcLine"].(float64) != want[user] {
			t.Fatalf("%s: %v", user, loc)
		}
	}
	if found != 2 {
		t.Fatalf("%d markers", found)
	}
	// an ordinary line is no marker
	if loc := asMap(t, le.ok("gmpp.output.locate", map[string]any{"id": "m1", "line": 1})); loc["marker"] != nil {
		t.Fatalf("%v", loc)
	}
}

func TestReloadAllDropsBuffers(t *testing.T) {
	le := b5Env(t)
	u := asMap(t, le.ok("gmpp.updateFile", le.proj(map[string]any{"name": "inc.mush", "text": "&CHANGED #10=1\n&TWO #10=2\n"})))
	if u["generation"] == nil {
		t.Fatalf("%v", u)
	}
	before := asMap(t, le.ok("gmpp.units", le.proj(map[string]any{"file": "inc.mush"})))["units"].([]any)
	r := asMap(t, le.ok("gmpp.reloadAll", le.proj(nil)))
	if r["diagnostics"] == nil || len(r["diagnostics"].([]any)) != 0 || r["generation"] == nil {
		t.Fatalf("%v", r)
	}
	after := asMap(t, le.ok("gmpp.units", le.proj(map[string]any{"file": "inc.mush"})))["units"].([]any)
	if len(before) != 2 || len(after) != 1 {
		t.Fatalf("before %d after %d", len(before), len(after))
	}
}

func TestLintAfterUpdateFileIsCached(t *testing.T) {
	le := b5Env(t)
	text := "&A #10=[nosuchfn(2)]\n&B #10=ok\n"
	le.ok("gmpp.updateFile", le.proj(map[string]any{"name": "inc.mush", "text": text}))
	runs := func() int { le.svc.lc.mu.Lock(); defer le.svc.lc.mu.Unlock(); return le.svc.lc.runs }
	r0 := runs()
	l1 := mustJSONString(le.ok("gmpp.lint", le.proj(map[string]any{"file": "inc.mush", "confidence": "low"})))
	if runs() != r0+1 {
		t.Fatalf("first lint made %d runs", runs()-r0)
	}
	l2 := mustJSONString(le.ok("gmpp.lint", le.proj(map[string]any{"file": "inc.mush", "confidence": "low"})))
	l3 := le.ok("gmpp.lint", le.proj(map[string]any{"confidence": "low"})) // another file, the whole project: same generation
	l4 := mustJSONString(le.ok("gmpp.lint", le.proj(map[string]any{"file": "opt.mush", "confidence": "low"})))
	if runs() != r0+1 || l1 != l2 || l3 == nil || l4 == "" {
		t.Fatalf("runs %d: %s | %s", runs()-r0, l1, l2)
	}
	if l1 == "[]" {
		t.Fatalf("lint found nothing for an unknown function")
	}
	// another option, or a new generation, is a real lint
	le.ok("gmpp.lint", le.proj(map[string]any{"file": "inc.mush", "confidence": "high"}))
	n := runs()
	le.ok("gmpp.updateFile", le.proj(map[string]any{"name": "inc.mush", "text": "&A #10=1\n"}))
	if l := mustJSONString(le.ok("gmpp.lint", le.proj(map[string]any{"file": "inc.mush", "confidence": "low"}))); l == l1 || runs() != n+1 {
		t.Fatalf("stale lint %s (runs %d)", l, runs()-n)
	}
}

func mustJSONString(v any) string { return string(mustJSON(v)) }
