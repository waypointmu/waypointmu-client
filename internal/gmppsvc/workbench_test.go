// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/waypointmu/gmpp/api"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

const wbMain = "#define GREET hello\n" +
	"#include \"inc.mush\"\n" +
	"#include \"nothere.mush\"\n" +
	"#ifdef EXTRA\n" +
	"&EXTRA_ATTR #10=extra\n" +
	"#endif\n" +
	"\\COBRALAUNCH_USER: Alice\n" +
	"&A1 #10=GREET world\n" +
	"&A1 #10=again\n" +
	"\\COBRALAUNCH_USER: Bob\n" +
	"&B1 #10=bob\n"

func newWbEnv(t *testing.T) *liveEnv {
	t.Helper()
	le := newLiveEnv(t)
	for n, c := range map[string]string{
		"gmpp-project.json": `{"roots":["wb.mush"]}` + "\n",
		"wb.mush":           wbMain,
		"inc.mush":          "&INC #10=included\n",
	} {
		if err := os.WriteFile(filepath.Join(le.dir, n), []byte(c), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return le
}

func (le *liveEnv) callAs(who string, ro bool, m string, params any) diskbridge.Reply {
	pol := diskbridge.FileManagerPolicy()
	pol.ReadOnly = ro
	return le.d.CallAs(diskbridge.Caller{ID: who, Policy: pol}, m, mustJSON(params))
}

func TestOutputSummaryPagingLocate(t *testing.T) {
	le := newWbEnv(t)
	sum := asMap(t, le.ok("gmpp.output", le.proj(map[string]any{"id": "o1", "options": map[string]any{"defines": []string{"EXTRA"}}})))
	if sum["id"] != "o1" || sum["status"] != "done" || sum["total"].(float64) < 50 || sum["lineCount"].(float64) < 5 {
		t.Fatalf("%v", sum)
	}
	if sum["commandCount"].(float64) < 5 || sum["counts"] == nil || sum["chunks"] == nil || sum["markers"] == nil || sum["problems"] == nil {
		t.Fatalf("%v", sum)
	}
	if len(sum["chunks"].([]any)) != 3 || len(sum["markers"].([]any)) != 2 { // the include's command comes before the first marker
		t.Fatalf("%v", sum)
	}
	if _, has := sum["lines"]; has {
		t.Fatal("lines sent without includeLines")
	}
	// a fast build says nothing on the event channel
	if len(le.evs("o1")) != 0 {
		t.Fatalf("%+v", le.evs("o1"))
	}
	pg := asMap(t, le.ok("gmpp.output.lines", map[string]any{"id": "o1", "from": 1, "count": 3}))
	lines := pg["lines"].([]any)
	if len(lines) != 3 || pg["next"].(float64) != 4 {
		t.Fatalf("%v", pg)
	}
	all := asMap(t, le.ok("gmpp.output.lines", map[string]any{"id": "o1", "from": 1, "count": 100000}))["lines"].([]any)
	if len(all) != int(sum["lineCount"].(float64)) {
		t.Fatalf("%d vs %v", len(all), sum["lineCount"])
	}
	// find the A1 line, locate it, and come back
	var n float64
	for _, l := range all {
		m := asMap(t, l)
		if strings.Contains(m["text"].(string), "hello world") {
			n = m["n"].(float64)
			if m["user"] != "Alice" || m["line"] == nil || m["origin"] == nil {
				t.Fatalf("%v", m)
			}
		}
	}
	if n == 0 {
		t.Fatalf("no expanded line in %v", all)
	}
	loc := asMap(t, le.ok("gmpp.output.locate", map[string]any{"id": "o1", "line": n}))
	if loc["found"] != true || loc["file"] != "wb.mush" || loc["srcLine"].(float64) != 8 {
		t.Fatalf("%v", loc)
	}
	back := asMap(t, le.ok("gmpp.output.linesAt", map[string]any{"id": "o1", "file": "wb.mush", "line": 8}))
	if bl := back["lines"].([]any); len(bl) != 1 || bl[0].(float64) != n {
		t.Fatalf("%v (want %v)", back, n)
	}
	cm := asMap(t, le.ok("gmpp.output.commands", map[string]any{"id": "o1", "from": 0, "count": 2}))
	cl := cm["commands"].([]any)
	if len(cl) != 2 || asMap(t, cl[0])["text"] == "" || cm["total"].(float64) != sum["commandCount"].(float64) {
		t.Fatalf("%v", cm)
	}
	// the source of an attribute command names its file
	found := false
	for _, c := range asMap(t, le.ok("gmpp.output.commands", map[string]any{"id": "o1", "count": 100}))["commands"].([]any) {
		m := asMap(t, c)
		if m["attr"] == "INC" {
			found = len(m["source"].([]any)) > 0 && asMap(t, m["source"].([]any)[0])["file"] == "inc.mush" && m["object"] == "#10"
		}
	}
	if !found {
		t.Fatalf("%v", cm)
	}
	if c := le.code("gmpp.output.locate", map[string]any{"id": "o1", "line": 0}); c != "bad-request" {
		t.Fatal(c)
	}
	// includeLines
	il := asMap(t, le.ok("gmpp.output", le.proj(map[string]any{"id": "o2", "includeLines": true})))
	if len(il["lines"].([]any)) != int(il["lineCount"].(float64)) {
		t.Fatalf("%v", il)
	}
	// a range
	rg := asMap(t, le.ok("gmpp.output", le.proj(map[string]any{"id": "o3", "range": map[string]any{"from": 3, "to": 4}, "includeLines": true})))
	rl := rg["lines"].([]any)
	if len(rl) == 0 || len(rl) >= int(il["lineCount"].(float64)) || rg["commandCount"] != il["commandCount"] {
		t.Fatalf("%v", rg)
	}
}

func TestLongCommandTextIsCapped(t *testing.T) {
	le := newWbEnv(t)
	big := "&BIG #10=" + strings.Repeat("é", 3000) + "\n"
	if err := os.WriteFile(filepath.Join(le.dir, "wb.mush"), []byte(big), 0o644); err != nil {
		t.Fatal(err)
	}
	le.ok("gmpp.output", le.proj(map[string]any{"id": "big"}))
	c := asMap(t, asMap(t, le.ok("gmpp.output.commands", map[string]any{"id": "big"}))["commands"].([]any)[0])
	if c["truncated"] != true || len(c["text"].(string)) > 4096 || c["bytes"].(float64) < 6000 {
		t.Fatalf("%v", c["truncated"])
	}
}

func TestOptionsSetThenOutputAndDefines(t *testing.T) {
	le := newWbEnv(t)
	has := func(id string) bool {
		le.ok("gmpp.output", le.proj(map[string]any{"id": id}))
		for _, l := range asMap(t, le.ok("gmpp.output.lines", map[string]any{"id": id, "count": 1000}))["lines"].([]any) {
			if strings.Contains(asMap(t, l)["text"].(string), "EXTRA_ATTR") {
				return true
			}
		}
		return false
	}
	if has("a") {
		t.Fatal("EXTRA is off")
	}
	og := asMap(t, le.ok("gmpp.options.get", le.proj(nil)))
	if og["options"] == nil || og["presets"] == nil || og["overrides"] == nil {
		t.Fatalf("%v", og)
	}
	ch := asMap(t, le.ok("gmpp.options.set", le.proj(map[string]any{"patch": map[string]any{"addDefines": []string{"EXTRA"}}})))
	if ch["changed"] != true || ch["rebuilt"] != true {
		t.Fatalf("%v", ch)
	}
	if !has("b") {
		t.Fatal("options.set did not reach the output")
	}
	// the earlier output is a snapshot: unchanged
	for _, l := range asMap(t, le.ok("gmpp.output.lines", map[string]any{"id": "a", "count": 1000}))["lines"].([]any) {
		if strings.Contains(asMap(t, l)["text"].(string), "EXTRA_ATTR") {
			t.Fatal("a kept output changed")
		}
	}
	// presets
	le.ok("gmpp.options.set", le.proj(map[string]any{"patch": map[string]any{"presets": map[string]any{"full": map[string]any{"defines": []string{"FULL=1"}, "note": "n"}}, "activePreset": "full"}}))
	og = asMap(t, le.ok("gmpp.options.get", le.proj(nil)))
	if og["activePreset"] != "full" || asMap(t, og["presets"])["full"] == nil {
		t.Fatalf("%v", og)
	}
	// defines
	df := asMap(t, le.ok("gmpp.defines", le.proj(map[string]any{"guesses": true})))
	names := map[string]bool{}
	for _, d := range df["defined"].([]any) {
		names[asMap(t, d)["name"].(string)] = true
	}
	if !names["GREET"] || !names["EXTRA"] || !names["FULL"] || df["status"] != "done" {
		t.Fatalf("%v", names)
	}
	// options are a what-if now (whatif.go): X is defined there, not in the project
	wi := asMap(t, le.ok("gmpp.defines", le.proj(map[string]any{"options": map[string]any{"defines": []string{"X"}}})))
	hasX := false
	for _, d := range wi["defined"].([]any) {
		hasX = hasX || asMap(t, d)["name"] == "X"
	}
	if !hasX || names["X"] {
		t.Fatalf("what-if defines: %v", wi)
	}
	if c := le.code("gmpp.options.set", le.proj(map[string]any{"patch": map[string]any{"addDefines": []string{"="}}})); c != "bad-request" {
		t.Fatal(c)
	}
}

func TestIncludesOffLinesSymbols(t *testing.T) {
	le := newWbEnv(t)
	tr := asMap(t, le.ok("gmpp.includes", le.proj(nil)))
	if tr["missing"].(float64) != 1 || tr["files"].(float64) < 2 {
		t.Fatalf("%v", tr)
	}
	states := map[string]string{}
	for _, c := range asMap(t, tr["node"])["children"].([]any) {
		m := asMap(t, c)
		states[m["name"].(string)] = m["state"].(string)
	}
	if states["inc.mush"] != "ok" || states["nothere.mush"] != "missing" {
		t.Fatalf("%v", states)
	}
	off := asMap(t, le.ok("gmpp.offlines", le.proj(map[string]any{"file": "wb.mush"})))
	rg := off["ranges"].([]any)
	if off["file"] != "wb.mush" || len(rg) == 0 {
		t.Fatalf("%v", off)
	}
	if r := asMap(t, rg[0]); r["from"].(float64) > 5 || r["to"].(float64) < 5 {
		t.Fatalf("EXTRA_ATTR is on line 5: %v", rg)
	}
	if o := asMap(t, le.ok("gmpp.offlines", le.proj(map[string]any{"file": "inc.mush"}))); len(o["ranges"].([]any)) != 0 {
		t.Fatalf("%v", o)
	}
	if c := le.code("gmpp.offlines", le.proj(map[string]any{"file": "../x"})); c != "outside-root" {
		t.Fatal(c)
	}
	// the define at its use (line 8: "GREET world", col 11)
	sy := asMap(t, le.ok("gmpp.symbolAt", le.proj(map[string]any{"file": "wb.mush", "line": 8, "col": 11})))
	if sy["kind"] != "define-use" || sy["name"] != "GREET" {
		t.Fatalf("%v", sy)
	}
	if d := asMap(t, sy["definition"]); d["file"] != "wb.mush" || d["line"].(float64) != 1 {
		t.Fatalf("%v", sy)
	}
	do := asMap(t, le.ok("gmpp.definitionOf", le.proj(map[string]any{"name": "GREET"})))
	if do["found"] != true || len(do["sites"].([]any)) != 1 {
		t.Fatalf("%v", do)
	}
	if do := asMap(t, le.ok("gmpp.definitionOf", le.proj(map[string]any{"name": "NOPE"}))); do["found"] != false || len(do["sites"].([]any)) != 0 {
		t.Fatalf("%v", do)
	}
	us := asMap(t, le.ok("gmpp.usesOf", le.proj(map[string]any{"name": "GREET"})))
	if us["count"].(float64) < 2 {
		t.Fatalf("%v", us)
	}
	if c := le.code("gmpp.usesOf", le.proj(nil)); c != "bad-request" {
		t.Fatal(c)
	}
	sr := asMap(t, le.ok("gmpp.suggestRoots", le.proj(nil)))
	if len(sr["roots"].([]any)) == 0 {
		t.Fatalf("%v", sr)
	}
}

func TestCheckAndDryRun(t *testing.T) {
	le := newWbEnv(t)
	ck := asMap(t, le.ok("gmpp.check", le.proj(map[string]any{"options": map[string]any{"defines": []string{"EXTRA"}}})))
	if ck["commands"].(float64) < 4 || len(ck["chunks"].([]any)) != 3 || ck["blocked"] == nil || ck["objects"] == nil || ck["status"] != "done" {
		t.Fatalf("%v", ck)
	}
	dr := asMap(t, le.ok("gmpp.dryrun", le.proj(map[string]any{"markers": map[string]any{"userMap": map[string]any{"alice": "Alicia"}}, "pace": map[string]any{"ratePerSec": 1, "burst": 2}})))
	txt := dr["text"].(string)
	if !strings.HasPrefix(txt, "# upload") || !strings.Contains(txt, "Alicia") || !strings.Contains(txt, "hello world") {
		t.Fatalf("%s", txt)
	}
	est := asMap(t, dr["estimate"])
	if est["ms"].(float64) <= 0 {
		t.Fatalf("%v", est)
	}
	// unsaved text counts
	le.ok("gmpp.updateFile", le.proj(map[string]any{"name": "wb.mush", "text": "&ONLYBUFFER #10=1\n"}))
	if d := asMap(t, le.ok("gmpp.dryrun", le.proj(nil)))["text"].(string); !strings.Contains(d, "ONLYBUFFER") {
		t.Fatal(d)
	}
}

func TestUnsavedBufferOutput(t *testing.T) {
	le := newWbEnv(t)
	le.ok("gmpp.updateFile", le.proj(map[string]any{"name": "wb.mush", "text": "&UNSAVED #10=typed but not saved\n"}))
	le.ok("gmpp.output", le.proj(map[string]any{"id": "u"}))
	ls := asMap(t, le.ok("gmpp.output.lines", map[string]any{"id": "u"}))["lines"].([]any)
	if len(ls) != 1 || !strings.Contains(asMap(t, ls[0])["text"].(string), "UNSAVED") {
		t.Fatalf("%v", ls)
	}
	if b, _ := os.ReadFile(filepath.Join(le.dir, "wb.mush")); strings.Contains(string(b), "UNSAVED") {
		t.Fatal("the overlay was written")
	}
}

func TestConfigPlanSaveConflict(t *testing.T) {
	le := newWbEnv(t)
	pl := asMap(t, le.ok("gmpp.config.plan", le.proj(map[string]any{"patch": map[string]any{"addDefines": []string{"EXTRA=1"}}})))
	if pl["changed"] != true || pl["token"] == "" || !strings.Contains(pl["after"].(string), "EXTRA=1") {
		t.Fatalf("%v", pl)
	}
	disk := func() string { b, _ := os.ReadFile(filepath.Join(le.dir, "gmpp-project.json")); return string(b) }
	if strings.Contains(disk(), "EXTRA") {
		t.Fatal("plan wrote")
	}
	// the file changes behind the plan
	if err := os.WriteFile(filepath.Join(le.dir, "gmpp-project.json"), []byte(`{"roots":["wb.mush"],"game":"g2"}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if c := le.code("gmpp.config.save", le.proj(map[string]any{"token": pl["token"]})); c != "conflict" {
		t.Fatal(c)
	}
	if strings.Contains(disk(), "EXTRA") {
		t.Fatal("a conflicting save wrote")
	}
	// plan again and save
	pl = asMap(t, le.ok("gmpp.config.plan", le.proj(nil)))
	sv := asMap(t, le.ok("gmpp.config.save", le.proj(map[string]any{"token": pl["token"]})))
	// the project file is rewritten from the options the handle holds: the plan names what that changes
	// (fields: the game key an outside edit added is among them), the token guards the window between
	// the plan and the save
	if f := fmt.Sprint(pl["fields"]); !strings.Contains(f, "game") {
		t.Fatal(f)
	}
	if sv["saved"] != true || !strings.Contains(disk(), "EXTRA=1") {
		t.Fatalf("%v %s", sv, disk())
	}
	if c := le.code("gmpp.config.save", le.proj(nil)); c != "bad-request" {
		t.Fatal(c)
	}
	// config.set in one step, and with a stale token
	cs := asMap(t, le.ok("gmpp.config.set", le.proj(map[string]any{"patch": map[string]any{"addDefines": []string{"MORE"}}})))
	if cs["saved"] != true || asMap(t, cs["change"])["changed"] != true || !strings.Contains(disk(), "MORE") {
		t.Fatalf("%v %s", cs, disk())
	}
	stale := pl["token"]
	if c := le.code("gmpp.config.set", le.proj(map[string]any{"patch": map[string]any{"addDefines": []string{"NEVER"}}, "token": stale})); c != "conflict" {
		t.Fatal(c)
	}
	if strings.Contains(disk(), "NEVER") {
		t.Fatal("a conflicting set wrote")
	}
	// read-only callers
	for _, m := range []string{"gmpp.config.save", "gmpp.config.set", "gmpp.options.set", "gmpp.extractMinc"} {
		rep := le.callAs("ro", true, m, le.proj(map[string]any{"token": "x", "patch": map[string]any{}, "path": "a.minc", "steps": []any{map[string]any{}}}))
		if rep.OK || rep.Error.Code != diskbridge.CodeReadOnly {
			t.Fatalf("%s: %+v", m, rep)
		}
	}
	// ... who may still read
	for _, m := range []string{"gmpp.output", "gmpp.check", "gmpp.dryrun", "gmpp.defines", "gmpp.includes", "gmpp.options.get", "gmpp.config.plan", "gmpp.suggestRoots"} {
		if rep := le.callAs("ro", true, m, le.proj(nil)); !rep.OK {
			t.Fatalf("%s: %+v", m, rep.Error)
		}
	}
	// a plan with a patch changes the options held: not for a read-only caller
	if rep := le.callAs("ro", true, "gmpp.config.plan", le.proj(map[string]any{"patch": map[string]any{"addDefines": []string{"Z"}}})); rep.OK || rep.Error.Code != diskbridge.CodeReadOnly {
		t.Fatalf("%+v", rep)
	}
}

func TestExtractMinc(t *testing.T) {
	le := newWbEnv(t)
	steps := []any{map[string]any{"seq": 1, "replies": []string{"noise", "ROOM | #12", "THING | #13"}}}
	p := le.proj(map[string]any{"path": "gen/created.minc", "steps": steps})
	// the folder does not exist: the bridge refuses (not-found), nothing written
	if err := os.MkdirAll(filepath.Join(le.dir, "gen"), 0o755); err != nil {
		t.Fatal(err)
	}
	ex := asMap(t, le.ok("gmpp.extractMinc", p))
	if ex["written"] != true || ex["path"] != "gen/created.minc" || len(ex["names"].([]any)) != 2 {
		t.Fatalf("%v", ex)
	}
	read := func() string { b, _ := os.ReadFile(filepath.Join(le.dir, "gen/created.minc")); return string(b) }
	if !strings.Contains(read(), "#define ROOM #12") || !strings.Contains(read(), "__CREATED_MINC__") {
		t.Fatal(read())
	}
	if err := os.WriteFile(filepath.Join(le.dir, "gen/created.minc"), []byte("MINE\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if c := le.code("gmpp.extractMinc", p); c != "exists" {
		t.Fatal(c)
	}
	if read() != "MINE\n" {
		t.Fatal("overwritten without overwrite:true")
	}
	p["overwrite"] = true
	if ex := asMap(t, le.ok("gmpp.extractMinc", p)); ex["overwrote"] != true || !strings.Contains(read(), "#define THING #13") {
		t.Fatalf("%v %s", ex, read())
	}
	// nothing to extract: not an error, nothing written
	no := asMap(t, le.ok("gmpp.extractMinc", le.proj(map[string]any{"path": "gen/none.minc", "steps": []any{map[string]any{"seq": 1, "replies": []string{"x"}}}})))
	if no["written"] != false || no["reason"] == nil {
		t.Fatalf("%v", no)
	}
	if _, err := os.Stat(filepath.Join(le.dir, "gen/none.minc")); err == nil {
		t.Fatal("written")
	}
	for _, c := range []struct {
		code string
		p    map[string]any
	}{
		{"bad-request", le.proj(map[string]any{"path": "x.minc"})},
		{"bad-request", le.proj(map[string]any{"steps": steps})},
		{"not-found", le.proj(map[string]any{"path": "x.minc", "uploadResultId": "nope"})},
		{"outside-root", le.proj(map[string]any{"path": "../x.minc", "steps": steps})},
	} {
		if got := le.code("gmpp.extractMinc", c.p); got != c.code {
			t.Fatalf("%v: %s", c.p, got)
		}
	}
	// a kept upload result
	le.svc.keepResult(diskbridge.Caller{ID: "filemanager"}, "run1", &api.UploadResult{Steps: []api.StepResult{{Seq: 1, Replies: []string{"KEPT | #99"}}}})
	if ex := asMap(t, le.ok("gmpp.extractMinc", le.proj(map[string]any{"path": "gen/kept.minc", "uploadResultId": "run1"}))); ex["written"] != true {
		t.Fatalf("%v", ex)
	}
}

func TestUploadPlanUsersAndMaxReplies(t *testing.T) {
	le := newWbEnv(t)
	pl := asMap(t, le.ok("gmpp.upload.plan", le.proj(map[string]any{
		"argv":       []string{"wb.mush"},
		"maxReplies": -1,
		"users":      map[string]any{"aliases": true, "defaultUser": "Zed", "userMap": map[string]any{"alice": "Alicia"}},
	})))
	sched := asMap(t, pl["schedule"])
	var accounts []string
	var walk func(steps []any)
	walk = func(steps []any) {
		for _, s := range steps {
			m := asMap(t, s)
			if m["kind"] == "switch" {
				accounts = append(accounts, fmt.Sprint(m["account"]))
			}
		}
	}
	walk(sched["steps"].([]any))
	if strings.Join(accounts, ",") != "Zed,Alicia,Bob" {
		t.Fatalf("%v: %v", accounts, sched)
	}
	if c := le.code("gmpp.upload.plan", le.proj(map[string]any{"argv": []string{"wb.mush"}, "users": map[string]any{"pattern": "("}})); c != "bad-request" {
		t.Fatal(c)
	}
}

func TestOutputCancelAndEvents(t *testing.T) {
	le := newWbEnv(t)
	le.svc.wb.hold = func(ctx context.Context) { <-ctx.Done() }
	done := make(chan diskbridge.Reply, 1)
	go func() { done <- le.callAs("filemanager", false, "gmpp.output", le.proj(map[string]any{"id": "slow"})) }()
	// the job outlasts the quiet period, then it has said so
	deadline := time.Now().Add(3 * time.Second)
	for len(le.evs("slow")) == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	evs := le.evs("slow")
	if len(evs) < 2 || evs[0].Phase != "start" || evs[1].Phase != "preprocess" || evs[1].Done != 0 {
		t.Fatalf("%+v", evs)
	}
	if c := asMap(t, le.ok("gmpp.cancel", map[string]any{"id": "slow"})); c["cancelled"] != true {
		t.Fatalf("%v", c)
	}
	rep := <-done
	if rep.OK || rep.Error.Code != diskbridge.CodeCancelled {
		t.Fatalf("%+v", rep)
	}
	evs = le.evs("slow")
	if last := evs[len(evs)-1]; last.Phase != "done" || last.Status != "cancelled" {
		t.Fatalf("%+v", evs)
	}
	// nothing was kept, and a long build that does finish reports preprocess 0/1, 1/1, done
	if c := le.code("gmpp.output.lines", map[string]any{"id": "slow"}); c != "not-found" {
		t.Fatal(c)
	}
	le.svc.wb.hold = func(ctx context.Context) { time.Sleep(120 * time.Millisecond) }
	sum := asMap(t, le.ok("gmpp.output", le.proj(map[string]any{"id": "slow2"})))
	var ph []string
	for _, e := range le.evs("slow2") {
		ph = append(ph, fmt.Sprintf("%s:%d/%d", e.Phase, e.Done, e.Total))
	}
	if sum["status"] != "done" || strings.Join(ph, " ") != "start:0/0 preprocess:0/1 preprocess:1/1 done:0/0" {
		t.Fatalf("%v %v", ph, sum["status"])
	}
	// a busy id
	le.svc.wb.hold = func(ctx context.Context) { <-ctx.Done() }
	go le.callAs("filemanager", false, "gmpp.output", le.proj(map[string]any{"id": "twice"}))
	time.Sleep(100 * time.Millisecond)
	if c := le.code("gmpp.output", le.proj(map[string]any{"id": "twice"})); c != "busy" {
		t.Fatal(c)
	}
	le.ok("gmpp.cancel", map[string]any{"id": "twice"})
}

func TestOutputLRUAndCallerIsolation(t *testing.T) {
	le := newWbEnv(t)
	for i := 0; i < outputsPerProject+2; i++ {
		le.ok("gmpp.output", le.proj(map[string]any{"id": fmt.Sprintf("k%d", i)}))
	}
	_, rep := le.call("gmpp.output.lines", map[string]any{"id": "k0"})
	if rep.OK || rep.Error.Code != diskbridge.CodeNotFound || !strings.Contains(rep.Error.Message, "build it again with gmpp.output") {
		t.Fatalf("%+v", rep)
	}
	for _, m := range []string{"gmpp.output.commands", "gmpp.output.locate", "gmpp.output.linesAt"} {
		if c := le.code(m, map[string]any{"id": "k1", "line": 1, "file": "wb.mush"}); c != "not-found" {
			t.Fatalf("%s: %s", m, c)
		}
	}
	le.ok("gmpp.output.lines", map[string]any{"id": "k9"})
	// another caller does not see it
	if rep := le.callAs("someone-else", false, "gmpp.output.lines", map[string]any{"id": "k9"}); rep.OK || rep.Error.Code != diskbridge.CodeNotFound {
		t.Fatalf("%+v", rep)
	}
	// closing the project drops its outputs
	le.ok("gmpp.close", le.proj(nil))
	if c := le.code("gmpp.output.lines", map[string]any{"id": "k9"}); c != "not-found" {
		t.Fatal(c)
	}
	if c := le.code("gmpp.output.lines", map[string]any{}); c != "bad-request" {
		t.Fatal(c)
	}
}

func TestWorkbenchPerformance(t *testing.T) {
	if testing.Short() {
		t.Skip()
	}
	le := newWbEnv(t)
	var sb strings.Builder
	sb.WriteString("#define BASE value\n")
	for i := 0; i < 5000; i++ {
		fmt.Fprintf(&sb, "&ATTR%d #%d=BASE %d [add(%d,1)]\n", i%97, 10+i%40, i, i)
	}
	if err := os.WriteFile(filepath.Join(le.dir, "wb.mush"), []byte(sb.String()), 0o644); err != nil {
		t.Fatal(err)
	}
	le.ok("gmpp.open", le.proj(nil))
	best := time.Hour
	var sum map[string]any
	for i := 0; i < 5; i++ {
		t0 := time.Now()
		sum = asMap(t, le.ok("gmpp.output", le.proj(map[string]any{"id": fmt.Sprintf("p%d", i), "options": map[string]any{"defines": []string{fmt.Sprintf("N%d", i)}}})))
		if d := time.Since(t0); d < best {
			best = d
		}
	}
	if sum["commandCount"].(float64) != 5000 {
		t.Fatalf("%v", sum["commandCount"])
	}
	t.Logf("output summary of 5000 commands: %v (what-if build each time, %v bytes)", best, sum["total"])
	if best > slack(100*time.Millisecond) {
		t.Fatalf("output summary took %v", best)
	}
	// the project's own build is cached: the warm call
	le.ok("gmpp.output", le.proj(map[string]any{"id": "own"}))
	t0 := time.Now()
	le.ok("gmpp.output", le.proj(map[string]any{"id": "own2"}))
	t.Logf("warm output summary: %v", time.Since(t0))
	bestPage := time.Hour
	for i := 0; i < 20; i++ {
		pb := mustJSON(map[string]any{"id": "own", "from": 1 + i*100, "count": 100})
		t0 := time.Now()
		rep := le.d.Call("gmpp.output.lines", pb) // the dispatcher's own cost, not the test's re-decoding
		if d := time.Since(t0); d < bestPage {
			bestPage = d
		}
		if !rep.OK || len(rep.Data.(map[string]any)["lines"].([]outLine)) != 100 {
			t.Fatalf("%+v", rep)
		}
	}
	t.Logf("lines page of 100: %v", bestPage)
	if bestPage > slack(5*time.Millisecond) {
		t.Fatalf("paging took %v", bestPage)
	}
}

// slack widens a time limit under the race detector, which slows everything by an order of magnitude.
func slack(d time.Duration) time.Duration {
	if raceOn {
		return d * 10
	}
	return d
}
