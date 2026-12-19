// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

const mainSrc = "#define F(x) [add(x,1)]\n" +
	"&SAME #10=same [add(1,2)]\n" +
	"&FMT #10=[if(1,\n  one,\n  two)]\n" +
	"&MAC #10=F(5)\n" +
	"&OLDNAME #10=x\n" +
	"&USER #10=[get(#10/OLDNAME)][nosuchfn(1)]\n"

type env struct {
	t    *testing.T
	b    *diskbridge.Bridge
	svc  *Service
	d    *diskbridge.Dispatcher
	root string
	dir  string
	out  string
}

func newEnv(t *testing.T) *env {
	t.Helper()
	out, _ := filepath.EvalSymlinks(t.TempDir())
	dir := filepath.Join(out, "proj")
	for p, c := range map[string]string{
		"gmpp-project.json": `{"roots":["main.mush"],"objects":["#10"]}` + "\n",
		"main.mush":         mainSrc,
		"notes/readme.txt":  "just words\n",
	} {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(dir, p)), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, p), []byte(c), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(out, "secret.mush"), []byte("&S #1=top secret\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	roots, err := diskbridge.OpenRoots(filepath.Join(out, "cfg"))
	if err != nil {
		t.Fatal(err)
	}
	r, err := roots.Grant(dir)
	if err != nil {
		t.Fatal(err)
	}
	b := diskbridge.New(diskbridge.Options{Roots: roots})
	t.Cleanup(b.Close)
	e := &env{t: t, b: b, svc: New(b), d: diskbridge.NewDispatcher(), root: r.ID, dir: dir, out: out}
	e.svc.Register(e.d)
	return e
}

// call runs a method and returns its reply as generic JSON.
func (e *env) call(method string, params any) (map[string]any, diskbridge.Reply) {
	e.t.Helper()
	pb, _ := json.Marshal(params)
	rep := e.d.Call(method, pb)
	rb, _ := json.Marshal(rep)
	var m map[string]any
	_ = json.Unmarshal(rb, &m)
	return m, rep
}

func (e *env) ok(method string, params any) any {
	e.t.Helper()
	m, rep := e.call(method, params)
	if !rep.OK {
		e.t.Fatalf("%s: %+v", method, rep.Error)
	}
	return m["data"]
}

func (e *env) code(method string, params any) string {
	e.t.Helper()
	_, rep := e.call(method, params)
	if rep.OK {
		e.t.Fatalf("%s: no error", method)
	}
	return string(rep.Error.Code)
}

func TestDetectAndProjectFor(t *testing.T) {
	e := newEnv(t)
	d := e.ok("gmpp.detect", map[string]any{"name": "x.mush", "head": "&ATTR #10=value\n@set #10=safe\n"}).(map[string]any)
	if d["kind"] != "mush-softcode" {
		t.Fatalf("%v", d)
	}
	if d := e.ok("gmpp.detect", map[string]any{"name": "notes.txt", "head": "plain prose here"}).(map[string]any); d["kind"] != "other" {
		t.Fatalf("%v", d)
	}
	ref := e.ok("gmpp.projectFor", map[string]any{"root": e.root, "path": "main.mush"}).(map[string]any)
	if ref["found"] != true || ref["role"] != "root" || ref["dir"] != "." {
		t.Fatalf("%v", ref)
	}
	if ref := e.ok("gmpp.projectFor", map[string]any{"root": e.root, "path": "notes/readme.txt"}).(map[string]any); ref["found"] != true || ref["role"] != "none" {
		t.Fatalf("%v", ref)
	}
	df := e.ok("gmpp.detectFile", map[string]any{"root": e.root, "path": "main.mush"}).(map[string]any)
	if df["detection"].(map[string]any)["kind"] == "other" {
		t.Fatalf("%v", df)
	}
	// the library cannot be pointed outside the grant
	if c := e.code("gmpp.projectFor", map[string]any{"root": e.root, "path": "../secret.mush"}); c != "outside-root" {
		t.Fatal(c)
	}
	if c := e.code("gmpp.detectFile", map[string]any{"root": e.root, "path": "/etc/passwd"}); c != "outside-root" {
		t.Fatal(c)
	}
	if c := e.code("gmpp.open", map[string]any{"root": "rnope", "dir": ""}); c != "not-granted" {
		t.Fatal(c)
	}
	if c := e.code("gmpp.open", map[string]any{"root": e.root, "dir": "../"}); c != "outside-root" {
		t.Fatal(c)
	}
}

func TestOpenUpdateLint(t *testing.T) {
	e := newEnv(t)
	p := map[string]any{"root": e.root, "dir": ""}
	info := e.ok("gmpp.open", p).(map[string]any)
	if info == nil {
		t.Fatal("no info")
	}
	files := e.ok("gmpp.files", p).([]any)
	if len(files) == 0 || files[0] != "main.mush" {
		t.Fatalf("%v", files)
	}
	edited := strings.Replace(mainSrc, "&SAME #10=same [add(1,2)]", "&SAME #10=same [add(1,2)][nosuchfn(2)]", 1)
	u := e.ok("gmpp.updateFile", map[string]any{"root": e.root, "dir": "", "name": "main.mush", "text": edited}).(map[string]any)
	if _, ok := u["diagnostics"]; !ok {
		t.Fatalf("%v", u)
	}
	// nothing was written: the editor's text is an overlay
	if b, _ := os.ReadFile(filepath.Join(e.dir, "main.mush")); string(b) != mainSrc {
		t.Fatal("updateFile wrote the file")
	}
	diags := e.ok("gmpp.lint", map[string]any{"root": e.root, "dir": "", "file": "main.mush", "confidence": "low"}).([]any)
	if len(diags) == 0 {
		t.Fatal("no lint findings for an unknown function")
	}
	// one handle per folder
	p1, _ := e.svc.Open(e.root, "")
	p2, _ := e.svc.Open(e.root, "./")
	if p1 == nil || p1 != p2 {
		t.Fatal("the project was opened twice")
	}
	if c := e.code("gmpp.updateFile", map[string]any{"root": e.root, "dir": "", "name": "../secret.mush", "text": "x"}); c != "outside-root" {
		t.Fatalf("updateFile accepted a name outside: %s", c)
	}
}

func TestApplyGoesThroughTheBridge(t *testing.T) {
	e := newEnv(t)
	pr, err := e.svc.Open(e.root, "")
	if err != nil {
		t.Fatal(err)
	}
	plan, err := pr.PlanFormat("readable")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pr.ApplyPlan(plan.ID, false); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(e.dir, "main.mush"))
	if string(b) == mainSrc || !strings.Contains(string(b), "&FMT") {
		t.Fatalf("the plan was not applied through the file system:\n%s", b)
	}
	if tmps, _ := filepath.Glob(filepath.Join(e.dir, "*gmpp*tmp*")); len(tmps) != 0 {
		t.Fatalf("temp files left: %v", tmps)
	}
}

func TestFSRefusals(t *testing.T) {
	e := newEnv(t)
	f := FS{B: e.b, Root: e.root}
	if _, err := f.ReadFile("../secret.mush"); err == nil {
		t.Fatal("read outside")
	}
	if err := f.WriteFile("../evil", []byte("x"), 0o644); err == nil {
		t.Fatal("wrote outside")
	}
	if err := f.WriteFile("main.mush", []byte("x"), 0o644); err == nil {
		t.Fatal("exclusive create replaced a file")
	}
	if err := f.Rename("main.mush", "../moved"); err == nil {
		t.Fatal("renamed outside")
	}
	if _, err := os.Stat(filepath.Join(e.out, "moved")); err == nil {
		t.Fatal("file escaped")
	}
	// a link out of the root is not readable through the library either
	if err := os.Symlink(filepath.Join(e.out, "secret.mush"), filepath.Join(e.dir, "leak.mush")); err != nil {
		t.Fatal(err)
	}
	if _, err := f.ReadFile("leak.mush"); err == nil {
		t.Fatal("read through a link out of the root")
	}
	var seen []string
	if err := f.Walk(func(n string, _ int64) error { seen = append(seen, n); return nil }); err != nil {
		t.Fatal(err)
	}
	for _, n := range seen {
		if n == "leak.mush" {
			t.Fatal("walk listed a link")
		}
	}
	// a project folder is a prefix: the same rules inside it
	sub := FS{B: e.b, Root: e.root, Dir: "notes"}
	if b, err := sub.ReadFile("readme.txt"); err != nil || string(b) != "just words\n" {
		t.Fatalf("%q %v", b, err)
	}
	if _, err := sub.ReadFile("../../secret.mush"); err == nil {
		t.Fatal("climbed out of the root")
	}
	if b, err := sub.ReadFile("../main.mush"); err != nil || len(b) == 0 {
		t.Fatalf("a name above the folder but inside the root: %v", err)
	}
}

func TestPureTextCalls(t *testing.T) {
	e := newEnv(t)
	x := e.ok("gmpp.expand", map[string]any{"text": "[if(1,a,b)]"}).(map[string]any)
	if x["text"] == "" {
		t.Fatalf("%v", x)
	}
	c := e.ok("gmpp.collapse", map[string]any{"text": x["text"]}).(map[string]any)
	if c["text"] != "[if(1,a,b)]" {
		t.Fatalf("%v", c)
	}
	k := e.ok("gmpp.canonical", map[string]any{"text": "[add( 1 , 2 )]"}).(map[string]any)
	if _, ok := k["text"]; !ok {
		t.Fatalf("%v", k)
	}
	f := e.ok("gmpp.format", map[string]any{"text": "[if(1,a,b)]", "options": map[string]any{"style": "readable"}}).(map[string]any)
	if _, ok := f["text"]; !ok {
		t.Fatalf("%v", f)
	}
	if c := e.code("gmpp.format", map[string]any{"text": "x", "options": map[string]any{"style": "no-such-style"}}); c != "gmpp" {
		t.Fatalf("bad style: %s", c)
	}
	if c := e.code("gmpp.sync", map[string]any{}); c != "unsupported" {
		t.Fatal(c)
	}
}

func TestPanicBecomesAnError(t *testing.T) {
	e := newEnv(t)
	e.d.Handle("gmpp.boom", func(json.RawMessage) (any, error) {
		var p *Service
		return p.pr, nil // nil dereference inside a handler
	})
	if c := e.code("gmpp.boom", nil); c != "panic" {
		t.Fatal(c)
	}
	// and a panic inside the library call itself (a nil file system) is caught where it is made
	var s Service
	err := diskbridge.Guard("open", func() error { _, err := s.Open("x", ""); return err })
	if err == nil {
		t.Fatal("no error")
	}
	if _, rep := e.call("gmpp.detect", nil); !rep.OK {
		t.Fatalf("empty params: %+v", rep.Error)
	}
}

func TestRemovingTheGrantDropsProjects(t *testing.T) {
	e := newEnv(t)
	if _, err := e.svc.Open(e.root, ""); err != nil {
		t.Fatal(err)
	}
	if err := e.b.RemoveRoot(e.root); err != nil {
		t.Fatal(err)
	}
	e.svc.mu.Lock()
	n := len(e.svc.pr)
	e.svc.mu.Unlock()
	if n != 0 {
		t.Fatal("project kept after its grant was removed")
	}
	if _, err := e.svc.Open(e.root, ""); err == nil {
		t.Fatal("opened without a grant")
	}
}
