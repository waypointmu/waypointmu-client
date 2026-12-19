// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// polFixture is newFixture with Home set to the folder around the granted root, so ModeOS has a
// "home" that is NOT inside the grant (and never the real home).
func polFixture(t *testing.T) *fixture {
	f := newFixture(t, nil)
	f.b.o.Home = f.out
	return f
}

func (f *fixture) as(p Policy) *Bridge { return f.b.View("t", p) }

func TestPolicyModeMatrix(t *testing.T) {
	f := polFixture(t)
	roots := f.as(RootsPolicy())
	osv := f.as(FileManagerPolicy())

	// roots mode: only the grant; "home" and "fs" are not roots, the outside is out of reach
	_, err := roots.Read("home", "secret.txt")
	wantCode(t, "roots: home", err, CodeNotGranted)
	_, err = roots.Read("fs", "etc/hosts")
	wantCode(t, "roots: fs", err, CodeNotGranted)
	if rs := roots.Roots(); len(rs) != 1 || rs[0].ID != f.id {
		t.Fatalf("%v", rs)
	}
	// os mode: home and fs exist, plus the grants (bookmarks); the same files are reachable
	if rs := osv.Roots(); len(rs) != 3 || rs[0].ID != "home" || rs[1].ID != "fs" {
		t.Fatalf("%v", rs)
	}
	if r, err := osv.Read("home", "secret.txt"); err != nil || r.Content != "secret" {
		t.Fatalf("%+v %v", r, err)
	}
	abs := strings.TrimPrefix(filepath.Join(f.out, "secret.txt"), "/")
	if r, err := osv.Read("fs", abs); err != nil || r.Content != "secret" {
		t.Fatalf("via fs %s: %+v %v", abs, r, err)
	}
	if e, err := osv.Write(WriteRequest{Root: "fs", Path: abs, Content: "changed"}); err != nil || e.Path != abs {
		t.Fatalf("%+v %v", e, err)
	}
	if b, _ := os.ReadFile(filepath.Join(f.out, "secret.txt")); string(b) != "changed" {
		t.Fatalf("%q", b)
	}
	// os mode still refuses NUL, ".." and absolute paths (the contract's shape), and writes atomically
	_, err = osv.Read("fs", "a\x00b")
	wantCode(t, "os NUL", err, CodeInvalidPath)
	_, err = osv.Read("home", "../x")
	wantCode(t, "os ..", err, CodeOutsideRoot)
	_, err = osv.Read("fs", "/etc/hosts")
	wantCode(t, "os absolute", err, CodeOutsideRoot)
	osv.beforeRename = func() { panic("crash") }
	func() {
		defer func() { _ = recover() }()
		_, _ = osv.Write(WriteRequest{Root: "home", Path: "secret.txt", Content: "HALF"})
	}()
	if b, _ := os.ReadFile(filepath.Join(f.out, "secret.txt")); string(b) != "changed" {
		t.Fatalf("os-mode write not atomic: %q", b)
	}
	osv.beforeRename = nil
	// os mode: size cap, trash, reveal, watch work on any path
	small := f.as(Policy{Mode: ModeOS, MaxBytes: 4})
	_, err = small.Write(WriteRequest{Root: "home", Path: "big", Content: "12345"})
	wantCode(t, "policy cap write", err, CodeTooLarge)
	_ = os.WriteFile(filepath.Join(f.out, "big"), []byte("12345"), 0o644)
	_, err = small.Read("home", "big")
	wantCode(t, "policy cap read", err, CodeTooLarge)
	if err := osv.Trash("home", "big"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(f.out, "Trash", "big")); err != nil {
		t.Fatal("not trashed:", err)
	}
	if err := osv.Watch("home"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(150 * time.Millisecond) // the first scan is the baseline
	_ = os.WriteFile(filepath.Join(f.out, "watched"), []byte("x"), 0o644)
	found := false
	for i := 0; i < 5 && !found; i++ {
		c, ok := recv(t, f.emit, 2*time.Second)
		if !ok {
			break
		}
		for _, p := range c.Changes {
			found = found || p.Path == "watched"
		}
	}
	if !found {
		t.Fatal("no change event for a path outside every grant in os mode")
	}
	called := ""
	g := newFixture(t, func(o *Options) { o.Reveal = func(abs string, _ bool) error { called = abs; return nil } })
	g.b.o.Home = g.out
	if err := g.as(FileManagerPolicy()).Reveal("home", "secret.txt"); err != nil || called != filepath.Join(g.out, "secret.txt") {
		t.Fatalf("%q %v", called, err)
	}
}

func TestPolicyReadOnly(t *testing.T) {
	f := polFixture(t)
	v := f.as(Policy{ReadOnly: true})
	if _, err := v.Read(f.id, "a.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := v.List(f.id, ""); err != nil {
		t.Fatal(err)
	}
	_, err := v.Write(WriteRequest{Root: f.id, Path: "a.txt", Content: "x"})
	wantCode(t, "write", err, CodeReadOnly)
	_, err = v.Mkdir(f.id, "d", false)
	wantCode(t, "mkdir", err, CodeReadOnly)
	_, err = v.Rename(f.id, "a.txt", "z")
	wantCode(t, "rename", err, CodeReadOnly)
	wantCode(t, "remove", v.Remove(f.id, "a.txt", false), CodeReadOnly)
	wantCode(t, "trash", v.Trash(f.id, "a.txt"), CodeReadOnly)
	wantCode(t, "create", v.CreateNew(f.id, "n", nil, 0o644), CodeReadOnly)
	wantCode(t, "replace", v.Replace(f.id, "a.txt", "b"), CodeReadOnly)
	if b, _ := os.ReadFile(filepath.Join(f.dir, "a.txt")); string(b) != "alpha" {
		t.Fatal("changed")
	}
	// and the effective policy says so, for the UI to hide its buttons
	d := NewDispatcher()
	f.b.Register(d, nil)
	rep := d.CallAs(Caller{ID: "x", Policy: Policy{ReadOnly: true}}, "caps", nil)
	pol := rep.Data.(map[string]any)["policy"].(Policy)
	if !pol.ReadOnly || pol.Mode != ModeRoots || pol.Symlinks != SymFollowInside {
		t.Fatalf("%+v", pol)
	}
	rep = d.CallAs(fmCaller, "caps", nil)
	if p := rep.Data.(map[string]any)["policy"].(Policy); p.Mode != ModeOS || p.Symlinks != SymOS {
		t.Fatalf("%+v", p)
	}
}

var fmCaller = Caller{ID: "filemanager", Policy: FileManagerPolicy()}

func TestPolicyDeny(t *testing.T) {
	f := polFixture(t)
	for p, c := range map[string]string{
		".git/config": "cfg", "secrets/k.txt": "k", "sub/x.key": "key", "sub/deep/private/z": "z", "ok.txt": "ok",
	} {
		_ = os.MkdirAll(filepath.Dir(filepath.Join(f.dir, p)), 0o755)
		_ = os.WriteFile(filepath.Join(f.dir, p), []byte(c), 0o644)
	}
	v := f.as(Policy{Deny: []string{".git", "secrets", "*.key", "sub/*/private"}})
	for _, p := range []string{".git/config", ".git", "secrets/k.txt", "sub/x.key", "sub/deep/private/z", "sub/deep/private"} {
		_, err := v.Read(f.id, p)
		wantCode(t, "read "+p, err, CodeDenied)
		_, err = v.Write(WriteRequest{Root: f.id, Path: p, Content: "x"})
		wantCode(t, "write "+p, err, CodeDenied)
	}
	if _, err := v.Read(f.id, "ok.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := v.Read(f.id, "sub/deep/other"); err == nil || AsError(err).Code == CodeDenied {
		t.Fatalf("an unrelated path was denied: %v", err)
	}
	es, _ := v.List(f.id, "")
	if has(es, ".git") || has(es, "secrets") || !has(es, "ok.txt") {
		t.Fatalf("%v", names(es))
	}
	es, _ = v.List(f.id, "sub")
	if has(es, "x.key") || !has(es, "deep") {
		t.Fatalf("%v", names(es))
	}
	// a link inside the root that leads to a denied place is denied too
	_ = os.Symlink("secrets", filepath.Join(f.dir, "sneak"))
	_, err := v.Read(f.id, "sneak/k.txt")
	wantCode(t, "link to denied", err, CodeDenied)
	// the library's walk and the watcher leave denied paths out
	var seen []string
	_ = v.WalkFiles(f.id, "", func(n string, _ int64) error { seen = append(seen, n); return nil })
	for _, n := range seen {
		if strings.HasPrefix(n, ".git") || strings.HasPrefix(n, "secrets") || strings.HasSuffix(n, ".key") {
			t.Fatalf("walk listed %s", n)
		}
	}
	if err := v.Watch(f.id); err != nil {
		t.Fatal(err)
	}
	time.Sleep(150 * time.Millisecond)
	_ = os.WriteFile(filepath.Join(f.dir, "secrets", "new"), []byte("x"), 0o644)
	_ = os.WriteFile(filepath.Join(f.dir, "visible"), []byte("x"), 0o644)
	c, ok := recv(t, f.emit, 3*time.Second)
	if !ok || len(c.Changes) == 0 {
		t.Fatalf("%+v", c)
	}
	for _, p := range c.Changes {
		if strings.HasPrefix(p.Path, "secrets") {
			t.Fatalf("event for a denied path: %v", c.Changes)
		}
	}
	if c.Who != "t" {
		t.Fatalf("who: %q", c.Who)
	}
}

func TestPolicySymlinkModes(t *testing.T) {
	f := polFixture(t)
	inside := f.as(Policy{Symlinks: SymFollowInside})
	refuse := f.as(Policy{Symlinks: SymRefuse})
	osl := f.as(Policy{Symlinks: SymOS})

	if r, err := inside.Read(f.id, "link-in/b.txt"); err != nil || r.Content != "beta" {
		t.Fatalf("%+v %v", r, err)
	}
	_, err := inside.Read(f.id, "link-out")
	wantCode(t, "inside: leaving link", err, CodeOutsideRoot)

	_, err = refuse.Read(f.id, "link-in/b.txt")
	wantCode(t, "refuse: inside link", err, CodeInvalidPath)
	_, err = refuse.Read(f.id, "link-in")
	wantCode(t, "refuse: last", err, CodeInvalidPath)
	es, err := refuse.List(f.id, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range es {
		if e.Name == "link-in" && (e.Kind != KindLink || !e.Link) {
			t.Fatalf("refuse lists a followed link: %+v", e)
		}
	}
	if err := refuse.Remove(f.id, "link-in", false); err != nil { // the link itself may go
		t.Fatalf("%v", err)
	}
	if _, err := os.Stat(filepath.Join(f.dir, "sub", "b.txt")); err != nil {
		t.Fatal("target removed")
	}

	// SymOS follows wherever the link leads, and shows the page's own spelling
	r, err := osl.Read(f.id, "link-out")
	if err != nil || r.Content != "secret" {
		t.Fatalf("%+v %v", r, err)
	}
	if r, err := osl.Read(f.id, "link-dir/secret.txt"); err != nil || r.Content != "secret" {
		t.Fatalf("%+v %v", r, err)
	}
	es, err = osl.List(f.id, "link-dir")
	if err != nil || !has(es, "secret.txt") {
		t.Fatalf("%v %v", names(es), err)
	}
	for _, e := range es {
		if e.Name == "secret.txt" && e.Path != "link-dir/secret.txt" {
			t.Fatalf("path %q", e.Path)
		}
	}
	e, err := osl.Write(WriteRequest{Root: f.id, Path: "link-out", Content: "via link"})
	if err != nil || e.Path != "link-out" {
		t.Fatalf("%+v %v", e, err)
	}
	if b, _ := os.ReadFile(filepath.Join(f.out, "secret.txt")); string(b) != "via link" {
		t.Fatalf("%q", b)
	}
	_, err = osl.Read(f.id, "link-dead")
	wantCode(t, "os: dead link", err, CodeNotFound)
	// the default for ModeOS is SymOS, for ModeRoots follow-inside
	if FileManagerPolicy().symlinks() != SymOS || RootsPolicy().symlinks() != SymFollowInside {
		t.Fatal("defaults")
	}
}

func TestPolicyOSPermissionErrors(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root ignores file modes")
	}
	f := polFixture(t)
	locked := filepath.Join(f.out, "locked")
	_ = os.MkdirAll(filepath.Join(locked, "in"), 0o755)
	_ = os.WriteFile(filepath.Join(locked, "f.txt"), []byte("x"), 0o644)
	ro := filepath.Join(f.out, "ro")
	_ = os.MkdirAll(ro, 0o755)
	_ = os.WriteFile(filepath.Join(ro, "f.txt"), []byte("x"), 0o644)
	_ = os.WriteFile(filepath.Join(f.out, "noread.txt"), []byte("x"), 0o000)
	_ = os.Chmod(ro, 0o555)
	_ = os.Chmod(locked, 0o000)
	t.Cleanup(func() { _ = os.Chmod(locked, 0o755); _ = os.Chmod(ro, 0o755) })
	for _, v := range []*Bridge{f.as(FileManagerPolicy()), f.as(RootsPolicy())} {
		root := "home"
		if v.pol.mode() == ModeRoots {
			continue // the confined view cannot reach f.out; its own permission case is below
		}
		_, err := v.List(root, "locked")
		wantCode(t, "list locked", err, CodePermission)
		_, err = v.Read(root, "locked/f.txt")
		wantCode(t, "read in locked", err, CodePermission)
		_, err = v.Read(root, "noread.txt")
		wantCode(t, "read 000 file", err, CodePermission)
		_, err = v.Write(WriteRequest{Root: root, Path: "ro/new.txt", Content: "x"})
		wantCode(t, "write in read-only dir", err, CodePermission)
		_, err = v.Mkdir(root, "ro/d", false)
		wantCode(t, "mkdir in read-only dir", err, CodePermission)
		wantCode(t, "remove in read-only dir", v.Remove(root, "ro/f.txt", false), CodePermission)
	}
	// the same mapping inside the jail
	_ = os.Chmod(filepath.Join(f.dir, "sub"), 0o000)
	t.Cleanup(func() { _ = os.Chmod(filepath.Join(f.dir, "sub"), 0o755) })
	_, err := f.as(RootsPolicy()).List(f.id, "sub")
	wantCode(t, "roots: list 000 dir", err, CodePermission)
}

func TestPolicyTrashOnRemoveAndFolders(t *testing.T) {
	f := polFixture(t)
	v := f.as(Policy{TrashOnRemove: true})
	if err := v.Remove(f.id, "a.txt", false); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(f.out, "Trash", "a.txt")); err != nil {
		t.Fatalf("remove did not trash: %v", err)
	}

	// a package's grants: only its folders, read-only without fs:write, no granting
	g := PolicyFromGrants(f.out, []string{"fs:read:" + f.dir, "net:fetch"})
	if !g.ReadOnly || len(g.Folders) != 1 {
		t.Fatalf("%+v", g)
	}
	pv := f.as(g)
	if rs := pv.Roots(); len(rs) != 1 || rs[0].Path != f.dir {
		t.Fatalf("%v", rs)
	}
	_, err := pv.Read("home", "x")
	wantCode(t, "pkg home", err, CodeNotGranted)
	if _, err := pv.Read(rs0(pv).ID, "sub/b.txt"); err != nil {
		t.Fatal(err)
	}
	_, err = pv.Write(WriteRequest{Root: rs0(pv).ID, Path: "n", Content: "x"})
	wantCode(t, "pkg write", err, CodeReadOnly)
	if p := PolicyFromGrants("/", []string{"fs:write:rel"}); p.ReadOnly || p.Folders[0] != "/rel" {
		t.Fatalf("%+v", p)
	}
	if p := PolicyFromGrants("/", []string{"fs:read"}); len(p.Folders) != 0 || p.Folders == nil {
		t.Fatalf("a grant without a folder must give no access: %+v", p)
	}
	d := NewDispatcher()
	f.b.Register(d, func() (string, error) { return f.out, nil })
	pkg := Caller{ID: "pkg:x", Policy: g}
	if rep := d.CallAs(pkg, "roots.pick", nil); rep.OK || rep.Error.Code != CodePermission {
		t.Fatalf("%+v", rep)
	}
	if rep := d.CallAs(pkg, "roots.remove", json.RawMessage(`{"root":"`+f.id+`"}`)); rep.OK {
		t.Fatalf("%+v", rep)
	}
	if len(f.b.Roots()) != 1 {
		t.Fatal("a package changed the grants")
	}
}

func rs0(b *Bridge) Root { return b.Roots()[0] }

func TestPagesCannotRaiseTheirPolicy(t *testing.T) {
	f := polFixture(t)
	d := NewDispatcher()
	f.b.Register(d, nil)
	weak := Caller{ID: "pkg:weak", Policy: Policy{Mode: ModeRoots, ReadOnly: true, Deny: []string{"sub"}}}
	forge := `"policy":{"mode":"os","readOnly":false,"deny":[]},"mode":"os","readOnly":false,"symlinks":"os","maxBytes":99999999,"caller":"filemanager","who":"filemanager"`
	for _, c := range []struct{ m, p string }{
		{"write", `{"root":"` + f.id + `","path":"x.txt","content":"x",` + forge + `}`},
		{"write", `{"root":"home","path":"x.txt","content":"x",` + forge + `}`},
		{"read", `{"root":"` + f.id + `","path":"sub/b.txt",` + forge + `}`},
		{"read", `{"root":"` + f.id + `","path":"link-out",` + forge + `}`},
		{"remove", `{"root":"` + f.id + `","path":"a.txt",` + forge + `}`},
	} {
		if rep := d.CallAs(weak, c.m, json.RawMessage(c.p)); rep.OK {
			t.Errorf("%s with a forged policy succeeded", c.m)
		}
	}
	if _, err := os.Stat(filepath.Join(f.dir, "x.txt")); err == nil {
		t.Fatal("written")
	}
	// Call with no identity is the confined default
	if rep := d.Call("write", json.RawMessage(`{"root":"home","path":"x","content":"x"}`)); rep.OK || rep.Error.Code != CodeNotGranted {
		t.Fatalf("%+v", rep)
	}
	// the File Manager caller, set by the host, gets the OS
	if rep := d.CallAs(fmCaller, "read", json.RawMessage(`{"root":"home","path":"secret.txt"}`)); !rep.OK {
		t.Fatalf("%+v", rep.Error)
	}
}
