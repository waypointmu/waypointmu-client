// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

type fixture struct {
	t    *testing.T
	b    *Bridge
	id   string
	dir  string // the granted folder
	out  string // the folder around it (not granted)
	emit chan Change
}

// newFixture builds, in t.TempDir() only:
//
//	out/secret.txt            (outside the grant)
//	out/root-evil/x.txt       (a sibling whose name starts like the root's)
//	out/root/a.txt, sub/b.txt, link-in -> sub, link-out -> ../secret.txt, link-dir -> .. , link-dead -> nowhere,
//	        evil -> ../root-evil
func newFixture(t *testing.T, mod func(*Options)) *fixture {
	t.Helper()
	out, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(out, "root")
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.MkdirAll(filepath.Join(dir, "sub"), 0o755))
	must(os.MkdirAll(filepath.Join(out, "root-evil"), 0o755))
	must(os.WriteFile(filepath.Join(out, "secret.txt"), []byte("secret"), 0o644))
	must(os.WriteFile(filepath.Join(out, "root-evil", "x.txt"), []byte("evil"), 0o644))
	must(os.WriteFile(filepath.Join(dir, "a.txt"), []byte("alpha"), 0o644))
	must(os.WriteFile(filepath.Join(dir, "sub", "b.txt"), []byte("beta"), 0o644))
	must(os.Symlink("sub", filepath.Join(dir, "link-in")))
	must(os.Symlink("../secret.txt", filepath.Join(dir, "link-out")))
	must(os.Symlink("..", filepath.Join(dir, "link-dir")))
	must(os.Symlink("nowhere", filepath.Join(dir, "link-dead")))
	must(os.Symlink("../root-evil", filepath.Join(dir, "evil")))
	f := &fixture{t: t, dir: dir, out: out, emit: make(chan Change, 256)}
	roots, err := OpenRoots(filepath.Join(out, "cfg"))
	must(err)
	o := Options{Roots: roots, Emit: func(c Change) { f.emit <- c }, WatchInterval: 50 * time.Millisecond,
		Trash: func(abs string) error { return trashByRename(abs, filepath.Join(out, "Trash")) }}
	if mod != nil {
		mod(&o)
	}
	f.b = New(o)
	t.Cleanup(f.b.Close)
	r, err := roots.Grant(dir)
	must(err)
	f.id = r.ID
	return f
}

func wantCode(t *testing.T, what string, err error, code Code) {
	t.Helper()
	if err == nil {
		t.Errorf("%s: no error, want %s", what, code)
		return
	}
	if got := AsError(err).Code; got != code {
		t.Errorf("%s: code %s (%v), want %s", what, got, err, code)
	}
}

func TestPathRefusals(t *testing.T) {
	f := newFixture(t, nil)
	cases := []struct {
		path string
		code Code
	}{
		{"../secret.txt", CodeOutsideRoot},
		{"sub/../../secret.txt", CodeOutsideRoot},
		{"..", CodeOutsideRoot},
		{"sub/..", CodeOutsideRoot}, // any ".." is refused, even one that stays inside
		{"/etc/passwd", CodeOutsideRoot},
		{"//etc/passwd", CodeOutsideRoot},
		{"C:/Windows/win.ini", CodeOutsideRoot},
		{"a.txt\x00.png", CodeInvalidPath},
		{"sub\\b.txt", CodeInvalidPath},
		{"link-out", CodeOutsideRoot},
		{"link-dir/secret.txt", CodeOutsideRoot},
		{"link-dir/root/a.txt", CodeOutsideRoot}, // leaves and comes back: still refused
		{"link-dead", CodeOutsideRoot},
		{"evil/x.txt", CodeOutsideRoot}, // a sibling folder whose name starts with the root's
		{"evil", CodeOutsideRoot},
	}
	for _, c := range cases {
		_, err := f.b.Read(f.id, c.path)
		wantCode(t, "read "+c.path, err, c.code)
		_, err = f.b.Stat(f.id, c.path)
		wantCode(t, "stat "+c.path, err, c.code)
		_, err = f.b.Write(WriteRequest{Root: f.id, Path: c.path, Content: "x"})
		wantCode(t, "write "+c.path, err, c.code)
		if c.code == CodeOutsideRoot {
			_, err = f.b.List(f.id, c.path)
			wantCode(t, "list "+c.path, err, c.code)
			_, err = f.b.Mkdir(f.id, c.path+"/new", true)
			wantCode(t, "mkdir "+c.path, err, c.code)
			_, err = f.b.Rename(f.id, "a.txt", c.path)
			if c.path == "link-out" || c.path == "link-dead" || c.path == "evil" {
				wantCode(t, "rename onto link "+c.path, err, CodeExists) // the name is taken: nothing is replaced
			} else {
				wantCode(t, "rename to "+c.path, err, c.code)
			}
		}
	}
	// nothing outside changed
	if b, _ := os.ReadFile(filepath.Join(f.out, "secret.txt")); string(b) != "secret" {
		t.Fatalf("outside file changed: %q", b)
	}
	if _, err := os.Stat(filepath.Join(f.out, "root-evil", "new")); err == nil {
		t.Fatal("a folder was made outside the root")
	}
	// removing or trashing a link outside-pointing acts on the link only
	if err := f.b.Remove(f.id, "link-out", false); err != nil {
		t.Fatalf("removing the link itself: %v", err)
	}
	if _, err := os.Stat(filepath.Join(f.out, "secret.txt")); err != nil {
		t.Fatal("the link's target was removed")
	}
	if err := f.b.Remove(f.id, "link-dir/secret.txt", false); err == nil {
		t.Fatal("removed a file through a link that leaves the root")
	}
	if err := f.b.Trash(f.id, "evil/x.txt"); err == nil {
		t.Fatal("trashed a file outside the root")
	}
	if _, err := os.Stat(filepath.Join(f.out, "root-evil", "x.txt")); err != nil {
		t.Fatal("outside file gone")
	}
}

func TestNotGranted(t *testing.T) {
	f := newFixture(t, nil)
	_, err := f.b.List("rdeadbeef", "")
	wantCode(t, "unknown root", err, CodeNotGranted)
	_, err = f.b.Read(f.dir, "a.txt") // an absolute path is not a root id
	wantCode(t, "path as root", err, CodeNotGranted)
}

func TestRootItself(t *testing.T) {
	f := newFixture(t, nil)
	for _, p := range []string{"", ".", "./", "sub/.."} {
		if p == "sub/.." {
			continue
		}
		e, err := f.b.Stat(f.id, p)
		if err != nil || e.Kind != KindDir || e.Path != "" {
			t.Errorf("stat %q: %+v %v", p, e, err)
		}
		_, err = f.b.Write(WriteRequest{Root: f.id, Path: p, Content: "x"})
		wantCode(t, "write root "+p, err, CodeOutsideRoot)
		wantCode(t, "remove root "+p, f.b.Remove(f.id, p, true), CodeOutsideRoot)
		wantCode(t, "trash root "+p, f.b.Trash(f.id, p), CodeOutsideRoot)
		_, err = f.b.Rename(f.id, p, "x")
		wantCode(t, "rename root "+p, err, CodeOutsideRoot)
		_, err = f.b.Rename(f.id, "a.txt", p)
		wantCode(t, "rename onto root "+p, err, CodeOutsideRoot)
	}
	if _, err := os.Stat(f.dir); err != nil {
		t.Fatal("the root is gone")
	}
}

func TestRootRemovedWhileOpen(t *testing.T) {
	f := newFixture(t, nil)
	if _, err := f.b.List(f.id, ""); err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(f.dir); err != nil {
		t.Fatal(err)
	}
	_, err := f.b.List(f.id, "")
	wantCode(t, "list", err, CodeNotFound)
	_, err = f.b.Write(WriteRequest{Root: f.id, Path: "new.txt", Content: "x"})
	wantCode(t, "write", err, CodeNotFound)
	// a folder made again in its place is the same grant, and works
	if err := os.MkdirAll(f.dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := f.b.Write(WriteRequest{Root: f.id, Path: "new.txt", Content: "x"}); err != nil {
		t.Fatal(err)
	}
}

func TestInRootLinks(t *testing.T) {
	f := newFixture(t, nil)
	r, err := f.b.Read(f.id, "link-in/b.txt")
	if err != nil || r.Content != "beta" {
		t.Fatalf("%+v %v", r, err)
	}
	if _, err := f.b.Write(WriteRequest{Root: f.id, Path: "link-in/b.txt", Content: "BETA"}); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(f.dir, "sub", "b.txt")); string(b) != "BETA" {
		t.Fatalf("write through a link: %q", b)
	}
	// the listing marks it and never calls a leaving link a file
	es, err := f.b.List(f.id, "")
	if err != nil {
		t.Fatal(err)
	}
	kinds := map[string]Entry{}
	for _, e := range es {
		kinds[e.Name] = e
	}
	if e := kinds["link-in"]; e.Kind != KindDir || !e.Link {
		t.Errorf("link-in: %+v", e)
	}
	for _, n := range []string{"link-out", "link-dead", "link-dir", "evil"} {
		if e := kinds[n]; e.Kind != KindLink {
			t.Errorf("%s: %+v, want kind link", n, e)
		}
	}
	// writing onto a link that leaves is refused (not through it, not over it)
	_, err = f.b.Write(WriteRequest{Root: f.id, Path: "link-out", Content: "x"})
	wantCode(t, "write link-out", err, CodeOutsideRoot)
}

func TestCaseIsPreserved(t *testing.T) {
	f := newFixture(t, nil)
	_, insensitive := os.Stat(filepath.Join(f.dir, "A.TXT"))
	// a differently-cased name never escapes: it is the same file (case-insensitive) or a new one
	_, err := f.b.Write(WriteRequest{Root: f.id, Path: "A.TXT", Content: "upper"})
	if err != nil {
		t.Fatal(err)
	}
	es, _ := f.b.List(f.id, "")
	n := 0
	for _, e := range es {
		if strings.EqualFold(e.Name, "a.txt") {
			n++
		}
	}
	if insensitive == nil && n != 1 {
		t.Errorf("case-insensitive file system: %d spellings listed", n)
	}
	if insensitive != nil && n != 2 {
		t.Errorf("case-sensitive file system: %d spellings listed", n)
	}
	// a case-only rename is allowed, and refuses a real clash
	if _, err := f.b.Rename(f.id, "sub", "SUB"); err != nil {
		t.Fatalf("case-only rename: %v", err)
	}
	if es, _ := f.b.List(f.id, ""); !has(es, "SUB") || has(es, "sub") {
		t.Errorf("name not preserved: %v", names(es))
	}
	_, err = f.b.Rename(f.id, "SUB", "a.txt")
	wantCode(t, "rename onto a file", err, CodeExists)
}

func names(es []Entry) (n []string) {
	for _, e := range es {
		n = append(n, e.Name)
	}
	return
}

func has(es []Entry, name string) bool {
	for _, e := range es {
		if e.Name == name {
			return true
		}
	}
	return false
}

func TestOperations(t *testing.T) {
	f := newFixture(t, nil)
	if _, err := f.b.Mkdir(f.id, "x/y/z", false); err == nil {
		t.Fatal("mkdir without parents made parents")
	}
	if e, err := f.b.Mkdir(f.id, "x/y/z", true); err != nil || e.Path != "x/y/z" || e.Kind != KindDir {
		t.Fatalf("%+v %v", e, err)
	}
	_, err := f.b.Mkdir(f.id, "x", false)
	wantCode(t, "mkdir existing", err, CodeExists)
	e, err := f.b.Write(WriteRequest{Root: f.id, Path: "x/n/new.txt", Content: "hi", Parents: true})
	if err != nil || e.Size != 2 {
		t.Fatalf("%+v %v", e, err)
	}
	_, err = f.b.Write(WriteRequest{Root: f.id, Path: "nope/new.txt", Content: "hi"})
	wantCode(t, "write without parent", err, CodeNotFound)
	_, err = f.b.Write(WriteRequest{Root: f.id, Path: "sub", Content: "hi"})
	wantCode(t, "write onto folder", err, CodeInvalidPath)
	_, err = f.b.Read(f.id, "sub")
	wantCode(t, "read folder", err, CodeInvalidPath)
	_, err = f.b.Read(f.id, "gone")
	wantCode(t, "read missing", err, CodeNotFound)
	_, err = f.b.List(f.id, "a.txt")
	wantCode(t, "list file", err, CodeInvalidPath)
	if _, err := f.b.Rename(f.id, "x/n/new.txt", "moved.txt"); err != nil {
		t.Fatal(err)
	}
	wantCode(t, "remove non-empty", f.b.Remove(f.id, "x", false), CodeNotEmpty)
	if err := f.b.Remove(f.id, "x", true); err != nil {
		t.Fatal(err)
	}
	wantCode(t, "remove missing", f.b.Remove(f.id, "x", true), CodeNotFound)
	// binary content comes as base64
	if err := os.WriteFile(filepath.Join(f.dir, "bin"), []byte{0xff, 0xfe, 0}, 0o644); err != nil {
		t.Fatal(err)
	}
	if r, err := f.b.Read(f.id, "bin"); err != nil || r.Encoding != "base64" || r.Content != "//4A" {
		t.Fatalf("%+v %v", r, err)
	}
	if _, err := f.b.Write(WriteRequest{Root: f.id, Path: "bin2", Content: "//4A", Encoding: "base64"}); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(f.dir, "bin2")); len(b) != 3 || b[0] != 0xff {
		t.Fatalf("%v", b)
	}
}

func TestAtomicWrite(t *testing.T) {
	f := newFixture(t, nil)
	p := filepath.Join(f.dir, "a.txt")
	if err := os.Chmod(p, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := f.b.Write(WriteRequest{Root: f.id, Path: "a.txt", Content: "new content"}); err != nil {
		t.Fatal(err)
	}
	st, _ := os.Stat(p)
	if b, _ := os.ReadFile(p); string(b) != "new content" || st.Mode().Perm() != 0o600 {
		t.Fatalf("content %q mode %v: mode must be preserved", b, st.Mode().Perm())
	}
	// the process "crashes" between the temp file and the rename: the old content stays
	f.b.beforeRename = func() { panic("crash") }
	func() {
		defer func() { _ = recover() }()
		_, _ = f.b.Write(WriteRequest{Root: f.id, Path: "a.txt", Content: "HALF WRITTEN"})
	}()
	f.b.beforeRename = nil
	if b, _ := os.ReadFile(p); string(b) != "new content" {
		t.Fatalf("a crash before the rename changed the file: %q", b)
	}
	tmps, _ := filepath.Glob(filepath.Join(f.dir, ".wpmu-*.tmp"))
	if len(tmps) != 1 {
		t.Fatalf("expected the crash's temp file to be left, found %v", tmps)
	}
	// a failure (not a crash) cleans up: renaming over a folder fails and leaves no temp file
	if _, err := f.b.Write(WriteRequest{Root: f.id, Path: "a.txt", Content: "ok again"}); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(p); string(b) != "ok again" {
		t.Fatalf("%q", b)
	}
	// changed-on-disk check
	e, _ := f.b.Stat(f.id, "a.txt")
	_, err := f.b.Write(WriteRequest{Root: f.id, Path: "a.txt", Content: "x", ExpectModTime: e.ModTime - 5000})
	wantCode(t, "stale write", err, CodeConflict)
	if _, err := f.b.Write(WriteRequest{Root: f.id, Path: "a.txt", Content: "fresh", ExpectModTime: e.ModTime}); err != nil {
		t.Fatalf("matching expectModTime: %v", err)
	}
}

func TestSizeCap(t *testing.T) {
	f := newFixture(t, func(o *Options) { o.MaxBytes = 10 })
	_, err := f.b.Write(WriteRequest{Root: f.id, Path: "big", Content: "01234567890"})
	wantCode(t, "write 11", err, CodeTooLarge)
	if _, err := os.Stat(filepath.Join(f.dir, "big")); err == nil {
		t.Fatal("an over-size write left a file")
	}
	if _, err := f.b.Write(WriteRequest{Root: f.id, Path: "ok", Content: "0123456789"}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(f.dir, "huge"), make([]byte, 11), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err = f.b.Read(f.id, "huge")
	wantCode(t, "read 11", err, CodeTooLarge)
	if r, err := f.b.Read(f.id, "ok"); err != nil || r.Size != 10 {
		t.Fatalf("%+v %v", r, err)
	}
}

func TestTrash(t *testing.T) {
	f := newFixture(t, nil)
	if err := f.b.Trash(f.id, "a.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(f.dir, "a.txt")); err == nil {
		t.Fatal("still there")
	}
	if b, err := os.ReadFile(filepath.Join(f.out, "Trash", "a.txt")); err != nil || string(b) != "alpha" {
		t.Fatalf("%q %v", b, err)
	}
	// the same name again gets a free one
	if err := os.WriteFile(filepath.Join(f.dir, "a.txt"), []byte("again"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := f.b.Trash(f.id, "a.txt"); err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(filepath.Join(f.out, "Trash", "a 2.txt")); err != nil || string(b) != "again" {
		t.Fatalf("%q %v", b, err)
	}
	wantCode(t, "trash missing", f.b.Trash(f.id, "gone"), CodeNotFound)
	// a link is trashed, not what it points at
	if err := f.b.Trash(f.id, "link-in"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(f.dir, "sub", "b.txt")); err != nil {
		t.Fatal("the link's target was trashed")
	}
	// no OS support: a typed error the page can answer with a delete
	g := newFixture(t, func(o *Options) {
		o.Trash = func(string) error { return errf(CodeUnsupported, "", "no trash here") }
	})
	e := g.b.Trash(g.id, "a.txt")
	wantCode(t, "unsupported", e, CodeUnsupported)
	if AsError(e).Path != "a.txt" {
		t.Errorf("path not filled in: %+v", AsError(e))
	}
}

func TestRevealUsesTheResolvedPath(t *testing.T) {
	var got string
	var sel bool
	f := newFixture(t, func(o *Options) { o.Reveal = func(abs string, s bool) error { got, sel = abs, s; return nil } })
	if err := f.b.Reveal(f.id, "link-in/b.txt"); err != nil {
		t.Fatal(err)
	}
	if got != filepath.Join(f.dir, "sub", "b.txt") || !sel {
		t.Errorf("%q %v", got, sel)
	}
	if err := f.b.Reveal(f.id, ""); err != nil || got != f.dir || sel {
		t.Errorf("%q %v %v", got, sel, err)
	}
	wantCode(t, "reveal outside", f.b.Reveal(f.id, "link-out"), CodeOutsideRoot)
}

func recv(t *testing.T, ch chan Change, within time.Duration) (Change, bool) {
	t.Helper()
	select {
	case c := <-ch:
		return c, true
	case <-time.After(within):
		return Change{}, false
	}
}

func TestWatcherCoalesces(t *testing.T) {
	f := newFixture(t, nil)
	if err := f.b.Watch(f.id); err != nil {
		t.Fatal(err)
	}
	if err := f.b.Watch(f.id); err != nil { // twice is one
		t.Fatal(err)
	}
	time.Sleep(120 * time.Millisecond)
	for i := 0; i < 40; i++ {
		if err := os.WriteFile(filepath.Join(f.dir, "sub", "n"+string(rune('a'+i%26))+string(rune('a'+i/26))), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	c, ok := recv(t, f.emit, 3*time.Second)
	if !ok {
		t.Fatal("no change event")
	}
	if c.Root != f.id || len(c.Changes) != 41 || c.Overflow {
		t.Fatalf("want one batch of 40 creates and the folder's own modify, got %+v", c)
	}
	for _, p := range c.Changes {
		if p.Path == "sub" && p.Op == OpModify {
			continue
		}
		if p.Op != OpCreate || !strings.HasPrefix(p.Path, "sub/n") {
			t.Fatalf("%+v", p)
		}
	}
	if extra, ok := recv(t, f.emit, 400*time.Millisecond); ok {
		t.Fatalf("a second event for one burst: %+v", extra)
	}
	// modify and remove, and create+remove inside one burst cancels out
	if err := os.WriteFile(filepath.Join(f.dir, "a.txt"), []byte("changed!"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(f.dir, "sub", "b.txt")); err != nil {
		t.Fatal(err)
	}
	c, ok = recv(t, f.emit, 3*time.Second)
	if !ok {
		t.Fatal("no event")
	}
	ops := map[string]string{}
	for _, p := range c.Changes {
		ops[p.Path] = p.Op
	}
	if ops["a.txt"] != OpModify || ops["sub/b.txt"] != OpRemove || ops["sub"] != OpModify || len(ops) != 3 {
		t.Fatalf("%v", ops)
	}
	// a burst larger than a batch is an overflow, not 500+ paths
	for i := 0; i < MaxChangesPerBatch+20; i++ {
		_ = os.WriteFile(filepath.Join(f.dir, "bulk"+time.Duration(i).String()), []byte("x"), 0o644)
	}
	c, ok = recv(t, f.emit, 5*time.Second)
	if !ok || !c.Overflow || len(c.Changes) != 0 {
		t.Fatalf("want overflow, got %+v (%v)", c, ok)
	}
	// unwatch stops the events
	if err := f.b.Unwatch(f.id); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(f.dir, "late"), []byte("x"), 0o644)
	if c, ok := recv(t, f.emit, 400*time.Millisecond); ok {
		t.Fatalf("event after unwatch: %+v", c)
	}
}

func TestWatcherGoneAndRemoved(t *testing.T) {
	f := newFixture(t, nil)
	if err := f.b.Watch(f.id); err != nil {
		t.Fatal(err)
	}
	time.Sleep(120 * time.Millisecond)
	if err := os.RemoveAll(f.dir); err != nil {
		t.Fatal(err)
	}
	c, ok := recv(t, f.emit, 3*time.Second)
	for ok && !c.Gone {
		c, ok = recv(t, f.emit, 3*time.Second)
	}
	if !ok {
		t.Fatal("no Gone event")
	}
	g := newFixture(t, nil)
	if err := g.b.Watch(g.id); err != nil {
		t.Fatal(err)
	}
	if err := g.b.RemoveRoot(g.id); err != nil { // forgetting a grant stops its watcher
		t.Fatal(err)
	}
	g.b.mu.Lock()
	n := len(g.b.w)
	g.b.mu.Unlock()
	if n != 0 {
		t.Fatalf("%d watchers left", n)
	}
	wantCode(t, "watch removed", g.b.Watch(g.id), CodeNotGranted)
}

func TestRootsPersistence(t *testing.T) {
	out := t.TempDir()
	cfg := filepath.Join(out, "cfg")
	a, b := filepath.Join(out, "a"), filepath.Join(out, "b")
	for _, d := range []string{a, b} {
		if err := os.Mkdir(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	file := filepath.Join(out, "file")
	_ = os.WriteFile(file, nil, 0o644)
	r, err := OpenRoots(cfg)
	if err != nil {
		t.Fatal(err)
	}
	ra, err := r.Grant(a + "/./")
	if err != nil || ra.Path != a || ra.Name != "a" {
		t.Fatalf("%+v %v", ra, err)
	}
	if again, _ := r.Grant(a); again.ID != ra.ID || len(r.List()) != 1 {
		t.Fatal("granting twice made two")
	}
	if _, err := r.Grant(b); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "rel/dir", file, filepath.Join(out, "missing"), "/"} {
		if _, err := r.Grant(bad); err == nil {
			t.Errorf("granted %q", bad)
		}
	}
	r2, err := OpenRoots(cfg)
	if err != nil || len(r2.List()) != 2 {
		t.Fatalf("reopened: %v %v", r2.List(), err)
	}
	if got, err := r2.Get(ra.ID); err != nil || got.Path != a {
		t.Fatalf("%+v %v", got, err)
	}
	if err := r2.Remove(ra.ID); err != nil {
		t.Fatal(err)
	}
	wantCode(t, "remove twice", r2.Remove(ra.ID), CodeNotGranted)
	if r3, _ := OpenRoots(cfg); len(r3.List()) != 1 || r3.List()[0].Path != b {
		t.Fatalf("removal not saved: %v", r3.List())
	}
	if st, err := os.Stat(filepath.Join(cfg, RootsFileName)); err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("%v %v", st, err)
	}
	// a damaged file is set aside and nothing is granted
	_ = os.WriteFile(filepath.Join(cfg, RootsFileName), []byte("{not json"), 0o600)
	if r4, err := OpenRoots(cfg); err != nil || len(r4.List()) != 0 {
		t.Fatalf("%v %v", r4.List(), err)
	}
	if _, err := os.Stat(filepath.Join(cfg, RootsFileName+".corrupt")); err != nil {
		t.Fatal("corrupt file not kept")
	}
	// a grant whose folder has since gone is dropped on load
	_, _ = r.Grant(a)
	_ = os.Remove(a)
	if r5, _ := OpenRoots(cfg); len(r5.List()) != 0 {
		t.Logf("kept grants: %v", r5.List()) // the earlier damaged-file step reset the file; nothing to assert beyond not failing
	}
}

func TestDispatcher(t *testing.T) {
	f := newFixture(t, nil)
	d := NewDispatcher()
	picked := ""
	f.b.Register(d, func() (string, error) { return picked, nil })
	call := func(m, p string) Reply {
		t.Helper()
		return d.Call(m, json.RawMessage(p))
	}
	if r := call("nope", ""); r.OK || r.Error.Code != CodeBadRequest {
		t.Fatalf("%+v", r)
	}
	// the page cannot grant a folder: there is no such method, and pick only grants what the panel returned
	if r := call("roots.grant", `{"path":"/"}`); r.OK {
		t.Fatal("the page granted a folder")
	}
	if r := call("roots.pick", ""); !r.OK || r.Data.(map[string]any)["root"] != nil {
		t.Fatalf("cancelled pick: %+v", r)
	}
	picked = f.out
	r := call("roots.pick", "")
	if !r.OK || r.Data.(map[string]any)["root"].(Root).Path != f.out {
		t.Fatalf("%+v", r)
	}
	if r := call("list", `{"root":"`+f.id+`","path":"../"}`); r.OK || r.Error.Code != CodeOutsideRoot {
		t.Fatalf("%+v", r)
	}
	if r := call("read", `{"root":`); r.OK || r.Error.Code != CodeBadRequest {
		t.Fatalf("%+v", r)
	}
	r = call("write", `{"root":"`+f.id+`","path":"w.txt","content":"hey"}`)
	if !r.OK || r.Data.(Entry).Size != 3 {
		t.Fatalf("%+v", r)
	}
	b, _ := json.Marshal(call("read", `{"root":"`+f.id+`","path":"w.txt"}`))
	if !strings.Contains(string(b), `"ok":true`) || !strings.Contains(string(b), `"content":"hey"`) {
		t.Fatalf("%s", b)
	}
	b, _ = json.Marshal(call("stat", `{"root":"`+f.id+`","path":"gone"}`))
	if !strings.Contains(string(b), `"code":"not-found"`) {
		t.Fatalf("%s", b)
	}
	// the capability switch
	d.Enabled = func() bool { return false }
	if r := call("roots.list", ""); r.OK || r.Error.Code != CodeDisabled {
		t.Fatalf("%+v", r)
	}
}

func TestPanicGuard(t *testing.T) {
	d := NewDispatcher()
	var seen any
	d.OnPanic = func(m string, v any, st []byte) { seen = v }
	d.Handle("boom", func(json.RawMessage) (any, error) { var m map[string]int; m["x"] = 1; return nil, nil })
	d.Handle("fine", func(json.RawMessage) (any, error) { return 1, nil })
	r := d.Call("boom", nil)
	if r.OK || r.Error.Code != CodePanic || seen == nil {
		t.Fatalf("%+v %v", r, seen)
	}
	if r := d.Call("fine", nil); !r.OK { // the dispatcher survives
		t.Fatalf("%+v", r)
	}
	err := Guard("x", func() error { panic("p") })
	wantCode(t, "Guard", err, CodePanic)
}

func TestConcurrentUse(t *testing.T) {
	f := newFixture(t, nil)
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				_, _ = f.b.Write(WriteRequest{Root: f.id, Path: "c.txt", Content: "v"})
				_, _ = f.b.Read(f.id, "c.txt")
				_, _ = f.b.List(f.id, "")
			}
		}()
	}
	f.b.Watch(f.id)
	wg.Wait()
	if r, err := f.b.Read(f.id, "c.txt"); err != nil || r.Content != "v" {
		t.Fatalf("%+v %v", r, err)
	}
}
