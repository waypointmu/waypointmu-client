// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/waypointmu/gmpp/api"
	"github.com/waypointmu/gmpp/minc"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

func asMap(t *testing.T, v any) map[string]any {
	t.Helper()
	m, ok := v.(map[string]any)
	if !ok {
		t.Fatalf("not an object: %T %v", v, v)
	}
	return m
}

func readMain(le *liveEnv) string {
	b, _ := os.ReadFile(filepath.Join(le.dir, "main.mush"))
	return string(b)
}

func TestUnitsOutlineSpansFoldsRefs(t *testing.T) {
	le := newLiveEnv(t)
	u := asMap(t, le.ok("gmpp.units", le.proj(nil)))
	units := u["units"].([]any)
	if len(units) < 5 || u["generation"] == nil {
		t.Fatalf("%v", u)
	}
	if got := asMap(t, le.ok("gmpp.units", le.proj(map[string]any{"file": "nothere.mush"})))["units"].([]any); len(got) != 0 {
		t.Fatal(got)
	}
	if c := le.code("gmpp.units", le.proj(map[string]any{"file": "../x"})); c != "outside-root" {
		t.Fatal(c)
	}
	// unit by file and line (FMT starts on line 3), with its text and spans
	one := asMap(t, le.ok("gmpp.unit", le.proj(map[string]any{"file": "main.mush", "line": 3})))
	un := asMap(t, one["unit"])
	if un["attr"] != "FMT" || !strings.HasPrefix(one["text"].(string), "&FMT #10=") || len(one["spans"].([]any)) == 0 {
		t.Fatalf("%v", one)
	}
	// by id
	id := un["id"].(float64)
	by := asMap(t, le.ok("gmpp.unit", le.proj(map[string]any{"unit": id})))
	if asMap(t, by["unit"])["attr"] != "FMT" {
		t.Fatalf("%v", by)
	}
	if c := le.code("gmpp.unit", le.proj(map[string]any{"unit": 9999})); c != "not-found" {
		t.Fatal(c)
	}
	if c := le.code("gmpp.unit", le.proj(nil)); c != "bad-request" {
		t.Fatal(c)
	}
	sp := asMap(t, le.ok("gmpp.spans", le.proj(map[string]any{"unit": id})))
	if sp["unit"] != id || len(sp["spans"].([]any)) == 0 {
		t.Fatalf("%v", sp)
	}
	// outline: the units by file, in line order
	ol := asMap(t, le.ok("gmpp.outline", le.proj(nil)))
	files := ol["files"].([]any)
	if len(files) != 1 {
		t.Fatalf("%v", ol)
	}
	f0 := asMap(t, files[0])
	items := f0["items"].([]any)
	if f0["file"] != "main.mush" || len(items) < 5 {
		t.Fatalf("%v", f0)
	}
	last := 0.0
	for _, it := range items {
		l := asMap(t, it)["line"].(float64)
		if l < last {
			t.Fatalf("outline is not in line order: %v", items)
		}
		last = l
	}
	fo := asMap(t, le.ok("gmpp.folds", le.proj(map[string]any{"file": "main.mush"})))
	if len(fo["folds"].([]any)) == 0 || fo["file"] != "main.mush" {
		t.Fatalf("%v", fo)
	}
	if c := le.code("gmpp.folds", le.proj(nil)); c != "bad-request" {
		t.Fatal(c)
	}
	rf := asMap(t, le.ok("gmpp.refs", le.proj(map[string]any{"name": "OLDNAME"})))
	if rf["count"].(float64) < 1 || rf["name"] != "OLDNAME" {
		t.Fatalf("%v", rf)
	}
	if c := le.code("gmpp.refs", le.proj(nil)); c != "bad-request" {
		t.Fatal(c)
	}
	info := asMap(t, le.ok("gmpp.info", le.proj(nil)))
	if info["units"].(float64) != float64(len(units)) {
		t.Fatalf("%v", info)
	}
}

func TestReloadAndReloadAll(t *testing.T) {
	le := newLiveEnv(t)
	le.ok("gmpp.open", le.proj(nil))
	// the file changes on disk behind the handle
	src := strings.Replace(mainSrc, "&OLDNAME #10=x", "&OLDNAME #10=y\n&FRESH #10=new", 1)
	if err := os.WriteFile(filepath.Join(le.dir, "main.mush"), []byte(src), 0o644); err != nil {
		t.Fatal(err)
	}
	before := len(asMap(t, le.ok("gmpp.units", le.proj(nil)))["units"].([]any))
	up := asMap(t, le.ok("gmpp.reload", le.proj(map[string]any{"files": []string{"main.mush"}})))
	if up["generation"] == nil || up["diagnostics"] == nil {
		t.Fatalf("%v", up)
	}
	if after := len(asMap(t, le.ok("gmpp.units", le.proj(nil)))["units"].([]any)); after != before+1 {
		t.Fatalf("units %d -> %d", before, after)
	}
	src = strings.Replace(src, "&FRESH #10=new\n", "", 1)
	_ = os.WriteFile(filepath.Join(le.dir, "main.mush"), []byte(src), 0o644)
	le.ok("gmpp.reloadAll", le.proj(nil))
	if after := len(asMap(t, le.ok("gmpp.units", le.proj(nil)))["units"].([]any)); after != before {
		t.Fatalf("units %d", after)
	}
	if c := le.code("gmpp.reload", le.proj(nil)); c != "bad-request" {
		t.Fatal(c)
	}
	if c := le.code("gmpp.reload", le.proj(map[string]any{"files": []string{"../x"}})); c != "outside-root" {
		t.Fatal(c)
	}
}

func TestProjectCheckDeadAndProgress(t *testing.T) {
	le := newLiveEnv(t)
	ck := asMap(t, le.ok("gmpp.project.check", le.proj(map[string]any{"id": "c1", "confidence": "low"})))
	if ck["status"] != "done" || ck["id"] != "c1" || len(ck["diagnostics"].([]any)) != int(ck["count"].(float64)) {
		t.Fatalf("%v", ck) // mainSrc calls nosuchfn()
	}
	evs := le.evs("c1")
	if len(evs) < 3 || evs[0].Phase != "start" || evs[1].Phase != "check" || evs[len(evs)-1].Phase != "done" || evs[len(evs)-1].Status != "done" {
		t.Fatalf("%+v", evs)
	}
	dd := asMap(t, le.ok("gmpp.dead", le.proj(map[string]any{"id": "d1", "mentioned": true})))
	if dd["status"] != "done" || dd["diagnostics"] == nil || dd["count"] == nil {
		t.Fatalf("%v", dd)
	}
	if evs := le.evs("d1"); len(evs) < 3 || evs[1].Phase != "dead" {
		t.Fatalf("%+v", evs)
	}
	if c := le.code("gmpp.project.check", "{bad"); c != "bad-request" {
		t.Fatal(c)
	}
}

// the project jobs have ids, and gmpp.cancel reaches them without any game
func TestProjectJobCancelAndBusy(t *testing.T) {
	le := newLiveEnv(t)
	lv := le.svc.lv
	ctx, cancel := context.WithCancel(context.Background())
	lv.mu.Lock()
	lv.jobs["held"] = &job{caller: "filemanager", cancel: cancel}
	lv.mu.Unlock()
	if c := le.code("gmpp.project.check", le.proj(map[string]any{"id": "held"})); c != "busy" {
		t.Fatal(c)
	}
	c := asMap(t, le.ok("gmpp.cancel", map[string]any{"id": "held"}))
	if c["cancelled"] != true || ctx.Err() == nil {
		t.Fatalf("%v", c)
	}
	// no live host: the project calls and cancel still work
	e := newEnv(t)
	if m := asMap(t, e.ok("gmpp.cancel", map[string]any{"id": "x"})); m["cancelled"] != false {
		t.Fatal(m)
	}
	if got := asMap(t, e.ok("gmpp.project.check", map[string]any{"root": e.root, "dir": ""})); got["status"] != "done" {
		t.Fatal(got)
	}
	// but a game call is still unsupported there
	if c := e.code("gmpp.fetch", map[string]any{"root": e.root, "dir": ""}); c != "unsupported" {
		t.Fatal(c)
	}
}

func TestRenamePlanApply(t *testing.T) {
	le := newLiveEnv(t)
	pl := asMap(t, le.ok("gmpp.rename.plan", le.proj(map[string]any{"id": "r1", "from": "OLDNAME", "to": "NEWNAME", "object": "#10"})))
	if pl["status"] != "done" {
		t.Fatalf("%v", pl)
	}
	plan := asMap(t, pl["plan"])
	if plan["id"] == nil || plan["diff"] == "" || !strings.Contains(plan["diff"].(string), "NEWNAME") {
		t.Fatalf("%v", plan)
	}
	if evs := le.evs("r1"); len(evs) < 4 || evs[1].Phase != "plan" || evs[1].Current != "OLDNAME" {
		t.Fatalf("%+v", evs)
	}
	if !strings.Contains(readMain(le), "OLDNAME") || strings.Contains(readMain(le), "NEWNAME") {
		t.Fatal("a plan wrote")
	}
	if c := le.code("gmpp.rename.plan", le.proj(map[string]any{"from": "A"})); c != "bad-request" {
		t.Fatal(c)
	}
	// read-only: refused, nothing written
	ro := diskbridge.FileManagerPolicy()
	ro.ReadOnly = true
	rep := le.d.CallAs(diskbridge.Caller{ID: "ro", Policy: ro}, "gmpp.plan.apply", mustJSON(le.proj(map[string]any{"planId": plan["id"]})))
	if rep.OK || rep.Error.Code != diskbridge.CodeReadOnly {
		t.Fatalf("%+v", rep)
	}
	ap := asMap(t, le.ok("gmpp.plan.apply", le.proj(map[string]any{"planId": plan["id"]})))
	res := asMap(t, ap["result"])
	if len(res["files"].([]any)) != 1 {
		t.Fatalf("%v", res)
	}
	if got := readMain(le); !strings.Contains(got, "NEWNAME") || strings.Contains(got, "OLDNAME") {
		t.Fatalf("%s", got)
	}
	// the plan is spent: a second apply is not-found
	if c := le.code("gmpp.plan.apply", le.proj(map[string]any{"planId": plan["id"]})); c != "not-found" {
		t.Fatal(c)
	}
}

func TestValuesAndFormatPlans(t *testing.T) {
	le := newLiveEnv(t)
	u := asMap(t, le.ok("gmpp.unit", le.proj(map[string]any{"file": "main.mush", "line": 2})))
	id := asMap(t, u["unit"])["id"]
	pl := asMap(t, le.ok("gmpp.values.plan", le.proj(map[string]any{"sets": []map[string]any{{"unit": id, "value": "set by a plan"}}})))
	plan := asMap(t, pl["plan"])
	if plan["diff"] == nil || !strings.Contains(plan["diff"].(string), "set by a plan") {
		t.Fatalf("%v", plan)
	}
	le.ok("gmpp.plan.apply", le.proj(map[string]any{"planId": plan["id"]}))
	if !strings.Contains(readMain(le), "&SAME #10=set by a plan") {
		t.Fatal(readMain(le))
	}
	if c := le.code("gmpp.values.plan", le.proj(nil)); c != "bad-request" {
		t.Fatal(c)
	}
	fp := asMap(t, le.ok("gmpp.format.plan", le.proj(map[string]any{"style": "compact"})))
	if asMap(t, fp["plan"])["id"] == nil || fp["status"] != "done" {
		t.Fatalf("%v", fp)
	}
}

func TestFormatRange(t *testing.T) {
	e := newEnv(t)
	text := "&A #1=[if(1,\n  one,\n  two)]\n&B #1=[add(1,\n2)]\n"
	at := 20 // inside &A's value
	r := asMap(t, e.ok("gmpp.format.range", map[string]any{"text": text, "from": at, "to": at, "cursors": []int{at, len(text) - 1}, "options": map[string]any{"style": "compact"}}))
	out := r["text"].(string)
	if out != "&A #1=[if(1,one,two)]\n&B #1=[add(1,\n2)]\n" || r["changed"] != true || r["mapOk"] != true || len(r["cursorsAfter"].([]any)) != 2 {
		t.Fatalf("%v", r)
	}
	// a cursor in &B's lines leaves &A as written
	at = strings.Index(text, "&B")
	r = asMap(t, e.ok("gmpp.format.range", map[string]any{"text": text, "from": at, "to": at, "options": map[string]any{"style": "compact"}}))
	if !strings.HasPrefix(r["text"].(string), "&A #1=[if(1,\n  one,\n  two)]\n") {
		t.Fatalf("%v", r)
	}
	if c := e.code("gmpp.format.range", map[string]any{"text": "abc", "from": 2, "to": 9}); c != "bad-request" {
		t.Fatal(c)
	}
	if c := e.code("gmpp.format.range", map[string]any{"text": "abc", "from": 2, "to": 1}); c != "bad-request" {
		t.Fatal(c)
	}
	if c := e.code("gmpp.format.range", map[string]any{"text": strings.Repeat("x", maxText+1), "from": 0, "to": 0}); c != "too-large" {
		t.Fatal(c)
	}
}

func TestAddRemoveAndConfig(t *testing.T) {
	le := newLiveEnv(t)
	cfg := asMap(t, asMap(t, le.ok("gmpp.config.get", le.proj(nil)))["config"])
	if objs := cfg["objects"].([]any); len(objs) != 1 || objs[0] != "#10" || cfg["roots"] == nil {
		t.Fatalf("%v", cfg)
	}
	ad := asMap(t, le.ok("gmpp.add", le.proj(map[string]any{"objects": []string{"#12", "11", "#10"}})))
	if a := ad["added"].([]any); len(a) != 2 || a[0] != "#11" || a[1] != "#12" || ad["alreadyTracked"].(float64) != 1 {
		t.Fatalf("%v", ad)
	}
	if o := ad["objects"].([]any); len(o) != 3 || o[0] != "#10" {
		t.Fatalf("%v", o)
	}
	// the open handle sees it: fetch with no objects now reads three
	if got := le.ok("gmpp.fetch", le.proj(nil)).(map[string]any)["fetch"].(map[string]any)["requested"].([]any); len(got) != 3 {
		t.Fatal(got)
	}
	rm := asMap(t, le.ok("gmpp.remove", le.proj(map[string]any{"objects": []string{"#11", "#99"}})))
	if r := rm["removed"].([]any); len(r) != 1 || r[0] != "#11" || rm["notTracked"].([]any)[0] != "#99" || len(rm["objects"].([]any)) != 2 {
		t.Fatalf("%v", rm)
	}
	b, _ := os.ReadFile(filepath.Join(le.dir, "gmpp-project.json"))
	if !strings.Contains(string(b), `"#12"`) || strings.Contains(string(b), `"#11"`) || !strings.Contains(string(b), "main.mush") {
		t.Fatalf("%s", b)
	}
	if matches, _ := filepath.Glob(filepath.Join(le.dir, "*.gmpp-tmp-*")); len(matches) != 0 {
		t.Fatal(matches)
	}
	for _, c := range []struct {
		m, code string
		p       map[string]any
	}{
		{"gmpp.add", "bad-request", le.proj(nil)},
		{"gmpp.add", "bad-request", le.proj(map[string]any{"objects": []string{"banana"}})},
		{"gmpp.remove", "bad-request", le.proj(map[string]any{"objects": []string{"#x"}})},
		{"gmpp.config.set", "unsupported", le.proj(map[string]any{"config": map[string]any{}})},
	} {
		if got := le.code(c.m, c.p); got != c.code {
			t.Fatalf("%s: %s", c.m, got)
		}
	}
	ro := diskbridge.FileManagerPolicy()
	ro.ReadOnly = true
	for _, m := range []string{"gmpp.add", "gmpp.remove", "gmpp.config.set", "gmpp.plan.apply", "gmpp.base.advance"} {
		rep := le.d.CallAs(diskbridge.Caller{ID: "ro", Policy: ro}, m, mustJSON(le.proj(map[string]any{"objects": []string{"#5"}, "planId": 1, "to": "x"})))
		if rep.OK || rep.Error.Code != diskbridge.CodeReadOnly {
			t.Fatalf("%s: %+v", m, rep)
		}
	}
	// a folder with no project file gets one
	if err := os.MkdirAll(filepath.Join(le.dir, "newproj"), 0o755); err != nil {
		t.Fatal(err)
	}
	le.ok("gmpp.add", map[string]any{"root": le.root, "dir": "newproj", "objects": []string{"#7"}})
	if b, err := os.ReadFile(filepath.Join(le.dir, "newproj", "gmpp-project.json")); err != nil || !strings.Contains(string(b), "#7") {
		t.Fatalf("%s %v", b, err)
	}
}

func TestStoreSnapshotsDiffAndBase(t *testing.T) {
	le := newLiveEnv(t)
	// no store yet
	s0 := asMap(t, le.ok("gmpp.store.snapshots", le.proj(nil)))
	if s0["store"] != false || len(s0["snapshots"].([]any)) != 0 {
		t.Fatalf("%v", s0)
	}
	if b := asMap(t, le.ok("gmpp.base.show", le.proj(nil))); b["store"] != false {
		t.Fatalf("%v", b)
	}
	if c := le.code("gmpp.store.diff", le.proj(map[string]any{"a": "1", "b": "2"})); c != "not-found" {
		t.Fatal(c)
	}
	if _, rep := le.call("gmpp.store.diff", le.proj(nil)); rep.OK || rep.Error.Code != diskbridge.CodeBadRequest {
		t.Fatalf("%+v", rep)
	}
	// two snapshots of the game, the second after an edit
	b := le.svc.viewOf(diskbridge.Caller{ID: "filemanager", Policy: diskbridge.FileManagerPolicy()})
	dump := func() []byte {
		f := asMap(t, asMap(t, le.ok("gmpp.fetch", le.proj(map[string]any{"includeDump": true})))["fetch"])
		return []byte(f["dump"].(string))
	}
	err := le.svc.withStore(b, le.root, ".murcs", true, true, func(st *api.Store) error {
		if _, err := st.SnapshotDump(dump(), "one", api.SnapshotDumpOptions{Game: "g", Ref: "games/g/base"}); err != nil {
			return err
		}
		le.host.m.Set(10, "OLDNAME", "edited")
		_, err := st.SnapshotDump(dump(), "two", api.SnapshotDumpOptions{Game: "g"})
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	s1 := asMap(t, le.ok("gmpp.store.snapshots", le.proj(nil)))
	sn := s1["snapshots"].([]any)
	if s1["store"] != true || len(sn) != 2 || len(s1["refs"].([]any)) == 0 {
		t.Fatalf("%v", s1)
	}
	id1, id2 := asMap(t, sn[0])["id"], asMap(t, sn[1])["id"]
	df := asMap(t, asMap(t, le.ok("gmpp.store.diff", le.proj(map[string]any{"a": id1, "b": id2, "detail": true})))["diff"])
	if ch := df["changed"].([]any); len(ch) != 1 {
		t.Fatalf("%v", df)
	}
	if at := asMap(t, df["attrs"]); len(at) != 1 {
		t.Fatalf("%v", df)
	}
	if c := le.code("gmpp.store.diff", le.proj(map[string]any{"a": id1, "b": "nosuchsnapshot"})); c != "gmpp" {
		t.Fatal(c)
	}
	bs := asMap(t, le.ok("gmpp.base.show", le.proj(map[string]any{"game": "g", "log": true})))
	base := asMap(t, bs["base"])
	if bs["store"] != true || base["game"] != "g" || bs["log"] == nil {
		t.Fatalf("%v", bs)
	}
	adv := asMap(t, asMap(t, le.ok("gmpp.base.advance", le.proj(map[string]any{"game": "g", "to": id2, "note": "moved"})))["result"])
	if adv["to"] != id2 {
		t.Fatalf("%v", adv)
	}
	bs = asMap(t, le.ok("gmpp.base.show", le.proj(map[string]any{"game": "g", "log": true})))
	if asMap(t, bs["base"])["id"] != id2 || len(bs["log"].([]any)) == 0 {
		t.Fatalf("%v", bs)
	}
	if c := le.code("gmpp.base.advance", le.proj(map[string]any{"game": "g"})); c != "bad-request" {
		t.Fatal(c)
	}
	// the store of a call in flight is busy for these calls too
	held, release := make(chan struct{}), make(chan struct{})
	go func() {
		_ = le.svc.withStore(b, le.root, ".murcs", true, false, func(*api.Store) error { close(held); <-release; return nil })
	}()
	<-held
	if c := le.code("gmpp.store.snapshots", le.proj(nil)); c != "busy" {
		t.Fatal(c)
	}
	close(release)
	time.Sleep(50 * time.Millisecond)
}

func TestSyncUnitFilter(t *testing.T) {
	le := newLiveEnv(t)
	// BASE is the game as the recipes were built from: a snapshot the base ref points at
	b := le.svc.viewOf(diskbridge.Caller{ID: "filemanager", Policy: diskbridge.FileManagerPolicy()})
	f := asMap(t, asMap(t, le.ok("gmpp.fetch", le.proj(map[string]any{"includeDump": true})))["fetch"])
	if err := le.svc.withStore(b, le.root, ".murcs", true, true, func(st *api.Store) error {
		_, err := st.SnapshotDump([]byte(f["dump"].(string)), "base", api.SnapshotDumpOptions{Game: api.DefaultGame, Ref: "games/" + api.DefaultGame + "/base"})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	le.host.m.Set(10, "OLDNAME", "changed in game")
	le.host.m.Set(10, "SAME", "also changed")
	before := readMain(le)
	// a dry run restricted to one attribute
	d := asMap(t, le.ok("gmpp.sync", le.proj(map[string]any{"units": []string{"#10/oldname"}})))
	if d["status"] != "done" || readMain(le) != before {
		t.Fatalf("%v", d)
	}
	// apply only OLDNAME
	d = asMap(t, le.ok("gmpp.sync", le.proj(map[string]any{"apply": true, "units": []string{"#10/OLDNAME"}})))
	if d["applied"] != true {
		t.Fatalf("%v", d)
	}
	got := readMain(le)
	if !strings.Contains(got, "changed in game") || strings.Contains(got, "also changed") {
		t.Fatalf("%s", got)
	}
	rep := asMap(t, d["report"])
	n := 0
	for _, it := range rep["items"].([]any) {
		if asMap(t, it)["applied"] == true {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("applied %d: %v", n, rep["items"])
	}
	// then by object: the rest
	d = asMap(t, le.ok("gmpp.sync", le.proj(map[string]any{"apply": true, "objects": []string{"#10"}})))
	if !strings.Contains(readMain(le), "also changed") || d["applied"] != true {
		t.Fatalf("%s", readMain(le))
	}
	// a unit that is no difference, and a malformed one
	// (the fetch was read, so the reply carries it with status "error" and the library's reason)
	keep := readMain(le)
	d = asMap(t, le.ok("gmpp.sync", le.proj(map[string]any{"apply": true, "units": []string{"#10/NOSUCH"}})))
	if d["status"] != "error" || !strings.Contains(d["error"].(string), "#10/NOSUCH") || d["applied"] != false || readMain(le) != keep {
		t.Fatalf("%v", d)
	}
	for _, u := range []string{"10/OLDNAME", "#10", "#x/A", "#10/"} {
		if c := le.code("gmpp.sync", le.proj(map[string]any{"units": []string{u}})); c != "bad-request" {
			t.Fatalf("%q: %s", u, c)
		}
	}
	if c := le.code("gmpp.sync", le.proj(map[string]any{"objects": []string{"zz"}})); c != "bad-request" {
		t.Fatal(c)
	}
}

func TestSessionCurrentIdentity(t *testing.T) {
	le := newLiveEnv(t)
	probes := func() int {
		le.host.mu.Lock()
		defer le.host.mu.Unlock()
		return le.host.n
	}
	s := asMap(t, asMap(t, le.ok("gmpp.session.current", nil))["session"])
	if s["dbref"] != "#1" || s["account"] != "Wizard" || s["canExamine"] != true || s["exempt"] != true || s["identityError"] != nil {
		t.Fatalf("%v", s)
	}
	n := probes()
	if n != 1 {
		t.Fatalf("probes %d", n)
	}
	// cached: no more game commands
	le.ok("gmpp.session.current", nil)
	if probes() != n {
		t.Fatal("a second call probed")
	}
	// a fetch's connection updates the cache for free; refresh asks again
	le.ok("gmpp.session.current", map[string]any{"refresh": true})
	if probes() != n+1 {
		t.Fatalf("refresh did not probe: %d", probes())
	}
	// a session that is not connected has no identity (and is not probed)
	le.host.mu.Lock()
	le.host.state = "connecting"
	le.host.mu.Unlock()
	n = probes()
	s = asMap(t, asMap(t, le.ok("gmpp.session.current", nil))["session"])
	if s["dbref"] != nil || s["exempt"] != nil || s["state"] != "connecting" || probes() != n {
		t.Fatalf("%v", s)
	}
}

func TestNeedsDecisionAndCreateStop(t *testing.T) {
	res := &api.UploadResult{Steps: []api.StepResult{{Seq: 1, Status: "done"}, {Seq: 4, Status: "ambiguous"}}}
	if got := needsDecision(res, errors.New("x: "+api.ErrNeedsDecision.Error())); len(got) != 0 {
		t.Fatal(got)
	}
	err := errors.Join(errors.New("step 4 (send)"), api.ErrNeedsDecision)
	if got := needsDecision(res, err); len(got) != 1 || got[0] != 4 {
		t.Fatal(got)
	}
	if got := needsDecision(res, nil); got == nil || len(got) != 0 {
		t.Fatal(got)
	}
	if createStop(errors.New("plain")) != nil {
		t.Fatal("not a stop")
	}
	cs := createStop(&minc.StopError{Name: "Door", Candidates: []string{"#4", "#9"}})
	if cs == nil || cs.Name != "Door" || len(cs.Candidates) != 2 {
		t.Fatalf("%+v", cs)
	}
}
