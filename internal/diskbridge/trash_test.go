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

func TestTrashPureParts(t *testing.T) {
	at := time.Date(2026, 12, 18, 9, 5, 7, 0, time.UTC)
	got := trashInfo("/home/me/My Docs/é 100%.txt", at)
	want := "[Trash Info]\nPath=/home/me/My%20Docs/%C3%A9%20100%25.txt\nDeletionDate=2026-12-18T09:05:07\n"
	if got != want {
		t.Errorf("%q\nwant %q", got, want)
	}
	taken := map[string]bool{"a.txt": true, "a 2.txt": true, "dir": true}
	if n := uniqueName("a.txt", func(s string) bool { return taken[s] }); n != "a 3.txt" {
		t.Error(n)
	}
	if n := uniqueName("dir", func(s string) bool { return taken[s] }); n != "dir 2" {
		t.Error(n)
	}
	if n := uniqueName("free", func(s string) bool { return taken[s] }); n != "free" {
		t.Error(n)
	}
	if n := restoredName("a.txt", func(s string) bool { return s == "a (restored 1).txt" }); n != "a (restored 2).txt" {
		t.Error(n)
	}
	// the Recycle Bin buffer: UTF-16, two NULs at the end, refuses NUL, empty and too long
	u, err := recycleBuffer(`C:\Users\me\é日本.txt`)
	if err != nil || len(u) < 3 || u[len(u)-1] != 0 || u[len(u)-2] != 0 || u[len(u)-3] == 0 {
		t.Fatalf("%v %v", u, err)
	}
	if len(u) != len([]rune(`C:\Users\me\é日本.txt`))+2 {
		t.Errorf("length %d", len(u))
	}
	if u2, _ := recycleBuffer("😀"); len(u2) != 4 { // a surrogate pair is two units
		t.Errorf("%v", u2)
	}
	for _, bad := range []string{"", "a\x00b", `C:\` + strings.Repeat("x", 300)} {
		if _, err := recycleBuffer(bad); err == nil {
			t.Errorf("accepted %q", bad[:min(len(bad), 10)])
		}
	}
	if _, err := recycleBuffer(`C:\` + strings.Repeat("x", 256)); err != nil { // 259 units: the longest allowed
		t.Errorf("%v", err)
	}
	if _, err := recycleBuffer(`C:\` + strings.Repeat("x", 257)); err != errPathTooLong {
		t.Errorf("%v", err)
	}
	a, b2 := newItemID(at), newItemID(at)
	if a == b2 || !strings.HasPrefix(a, "20261218T090507-") {
		t.Error(a, b2)
	}
}

func TestFreedesktopTrash(t *testing.T) {
	dir := t.TempDir()
	trash := filepath.Join(dir, "Trash")
	mk := func(name, content string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	at := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	p := mk("my file.txt", "one")
	dst, err := trashFreedesktop(trash, p, p, at)
	if err != nil || dst != filepath.Join(trash, "files", "my file.txt") {
		t.Fatalf("%q %v", dst, err)
	}
	if _, err := os.Stat(p); err == nil {
		t.Fatal("still there")
	}
	info, _ := os.ReadFile(filepath.Join(trash, "info", "my file.txt.trashinfo"))
	if string(info) != trashInfo(p, at) || !strings.Contains(string(info), "my%20file.txt") {
		t.Fatalf("%s", info)
	}
	// a second with the same name gets a free one, with its own info; a directory works too
	p = mk("my file.txt", "two")
	dst, err = trashFreedesktop(trash, p, "rel/my file.txt", at)
	if err != nil || filepath.Base(dst) != "my file 2.txt" {
		t.Fatalf("%q %v", dst, err)
	}
	if b, _ := os.ReadFile(filepath.Join(trash, "info", "my file 2.txt.trashinfo")); !strings.Contains(string(b), "Path=rel/my%20file.txt") {
		t.Fatalf("%s", b)
	}
	d := filepath.Join(dir, "folder")
	_ = os.MkdirAll(filepath.Join(d, "in"), 0o755)
	if _, err := trashFreedesktop(trash, d, d, at); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(trash, "files", "folder", "in")); err != nil {
		t.Fatal(err)
	}
	// a failed move leaves no info behind
	if _, err := trashFreedesktop(trash, filepath.Join(dir, "missing"), "x", at); err == nil {
		t.Fatal("trashed a missing file")
	}
	es, _ := os.ReadDir(filepath.Join(trash, "info"))
	if len(es) != 3 {
		t.Fatalf("%d info files", len(es))
	}
}

// ---- the app trash

func appFixture(t *testing.T) *fixture {
	f := polFixture(t)
	f.b.o.TrashDir = filepath.Join(f.out, "apptrash")
	return f
}

var appPol = Policy{Trash: TrashApp}

func TestAppTrashAndRestore(t *testing.T) {
	f := appFixture(t)
	v := f.as(appPol)
	res, err := v.TrashItem(f.id, "sub/b.txt")
	if err != nil || res.Where != "app" || res.ID == "" {
		t.Fatalf("%+v %v", res, err)
	}
	if _, err := os.Stat(filepath.Join(f.dir, "sub", "b.txt")); err == nil {
		t.Fatal("still there")
	}
	items, err := v.TrashList()
	if err != nil || len(items) != 1 {
		t.Fatalf("%+v %v", items, err)
	}
	it := items[0]
	if it.Name != "b.txt" || it.Kind != KindFile || it.Size != 4 || it.OriginalPath != filepath.Join(f.dir, "sub", "b.txt") || it.OriginalRoot != f.id || it.Caller != "t" || it.DeletedAt == 0 {
		t.Fatalf("%+v", it)
	}
	// the info is valid JSON on disk, no temp file left
	raw, _ := os.ReadFile(infoPath(f.b.o.TrashDir, it.ID))
	var back TrashItem
	if json.Unmarshal(raw, &back) != nil || back.ID != it.ID {
		t.Fatalf("%s", raw)
	}
	if tmps, _ := filepath.Glob(filepath.Join(f.b.o.TrashDir, "info", "*.tmp*")); len(tmps) != 0 {
		t.Fatal(tmps)
	}
	e, err := v.TrashRestore(RestoreRequest{ID: it.ID})
	if err != nil || e.Path != "sub/b.txt" {
		t.Fatalf("%+v %v", e, err)
	}
	if b, _ := os.ReadFile(filepath.Join(f.dir, "sub", "b.txt")); string(b) != "beta" {
		t.Fatalf("%q", b)
	}
	if items, _ := v.TrashList(); len(items) != 0 {
		t.Fatal(items)
	}
	if es, _ := os.ReadDir(filepath.Join(f.b.o.TrashDir, "files")); len(es) != 0 {
		t.Fatal("item folder left")
	}
	// a folder with content
	res, err = v.TrashItem(f.id, "sub")
	if err != nil {
		t.Fatal(err)
	}
	items, _ = v.TrashList()
	if len(items) != 1 || items[0].Kind != KindDir || items[0].Size != 4 {
		t.Fatalf("%+v", items)
	}
	if _, err := v.TrashRestore(RestoreRequest{ID: res.ID}); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(f.dir, "sub", "b.txt")); string(b) != "beta" {
		t.Fatal("folder not restored")
	}
	// the root itself, and the trash mode "system" without a system trash
	wantCode(t, "trash root", func() error { _, e := v.TrashItem(f.id, ""); return e }(), CodeOutsideRoot)
}

func TestRestoreAfterParentVanished(t *testing.T) {
	f := appFixture(t)
	v := f.as(appPol)
	res, err := v.TrashItem(f.id, "sub/b.txt")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(filepath.Join(f.dir, "sub")); err != nil {
		t.Fatal(err)
	}
	if _, err := v.TrashRestore(RestoreRequest{ID: res.ID}); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(f.dir, "sub", "b.txt")); string(b) != "beta" {
		t.Fatal("not restored into the recreated folder")
	}
	// but not when the policy forbids changes
	res, _ = v.TrashItem(f.id, "a.txt")
	ro := f.as(Policy{Trash: TrashApp, ReadOnly: true})
	_, err = ro.TrashRestore(RestoreRequest{ID: res.ID})
	wantCode(t, "read-only restore", err, CodeReadOnly)
	wantCode(t, "read-only purge", ro.TrashPurge(res.ID), CodeReadOnly)
}

func TestRestoreClash(t *testing.T) {
	f := appFixture(t)
	v := f.as(appPol)
	res, _ := v.TrashItem(f.id, "a.txt")
	_ = os.WriteFile(filepath.Join(f.dir, "a.txt"), []byte("new a"), 0o644)
	_, err := v.TrashRestore(RestoreRequest{ID: res.ID})
	wantCode(t, "clash", err, CodeExists)
	if b, _ := os.ReadFile(filepath.Join(f.dir, "a.txt")); string(b) != "new a" {
		t.Fatalf("clash overwrote: %q", b)
	}
	e, err := v.TrashRestore(RestoreRequest{ID: res.ID, Rename: true})
	if err != nil || e.Name != "a (restored 1).txt" {
		t.Fatalf("%+v %v", e, err)
	}
	if b, _ := os.ReadFile(filepath.Join(f.dir, "a (restored 1).txt")); string(b) != "alpha" {
		t.Fatalf("%q", b)
	}
	// a second one: restored 2
	_ = os.WriteFile(filepath.Join(f.dir, "a.txt"), []byte("x"), 0o644)
	res2, _ := v.TrashItem(f.id, "a (restored 1).txt")
	_ = os.WriteFile(filepath.Join(f.dir, "a (restored 1).txt"), []byte("y"), 0o644)
	if e, err := v.TrashRestore(RestoreRequest{ID: res2.ID, Rename: true}); err != nil || e.Name != "a (restored 1) (restored 1).txt" {
		t.Fatalf("%+v %v", e, err)
	}
	// to: another place
	res3, _ := v.TrashItem(f.id, "a.txt")
	if e, err := v.TrashRestore(RestoreRequest{ID: res3.ID, To: &RootPath{Root: f.id, Path: "elsewhere/deep/a2.txt"}}); err != nil || e.Path != "elsewhere/deep/a2.txt" {
		t.Fatalf("%+v %v", e, err)
	}
}

func TestCrashLeavesNothingLost(t *testing.T) {
	f := appFixture(t)
	v := f.as(appPol)
	// crash after the info file, before the move: the file is where it was, no phantom item
	v.beforeMove = func() { panic("crash") }
	func() {
		defer func() { _ = recover() }()
		_, _ = v.TrashItem(f.id, "a.txt")
	}()
	v.beforeMove = nil
	if b, _ := os.ReadFile(filepath.Join(f.dir, "a.txt")); string(b) != "alpha" {
		t.Fatal("the file was touched")
	}
	if items, _ := v.TrashList(); len(items) != 0 {
		t.Fatalf("phantom item: %+v", items)
	}
	if es, _ := os.ReadDir(filepath.Join(f.b.o.TrashDir, "info")); len(es) != 0 {
		t.Fatal("stale info not cleaned")
	}
	// an item whose info is lost is an orphan: listed (to the File Manager), restorable with a target
	res, _ := v.TrashItem(f.id, "a.txt")
	_ = os.Remove(infoPath(f.b.o.TrashDir, res.ID))
	if items, _ := v.TrashList(); len(items) != 0 {
		t.Fatal("a confined caller saw an orphan")
	}
	fm := f.as(Policy{Trash: TrashApp, Mode: ModeOS})
	items, err := fm.TrashList()
	if err != nil || len(items) != 1 || !items[0].Orphan || items[0].Name != "a.txt" {
		t.Fatalf("%+v %v", items, err)
	}
	_, err = fm.TrashRestore(RestoreRequest{ID: res.ID})
	wantCode(t, "orphan without target", err, CodeBadRequest)
	if _, err := fm.TrashRestore(RestoreRequest{ID: res.ID, To: &RootPath{Root: f.id, Path: "back.txt"}}); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(f.dir, "back.txt")); string(b) != "alpha" {
		t.Fatalf("%q", b)
	}
}

func TestTrashSizeCapAndAge(t *testing.T) {
	f := appFixture(t)
	v := f.as(Policy{Trash: TrashApp, TrashMaxBytes: 8})
	if _, err := v.TrashItem(f.id, "a.txt"); err != nil { // 5 bytes
		t.Fatal(err)
	}
	_, err := v.TrashItem(f.id, "sub/b.txt") // 4 more: 9 > 8
	wantCode(t, "cap", err, CodeTrashFull)
	if b, _ := os.ReadFile(filepath.Join(f.dir, "sub", "b.txt")); string(b) != "beta" {
		t.Fatal("the file was touched")
	}
	if items, _ := v.TrashList(); len(items) != 1 {
		t.Fatalf("an item was deleted to make room: %+v", items)
	}
	// age: an item older than the limit goes on list; a newer one stays
	items, _ := v.TrashList()
	p := infoPath(f.b.o.TrashDir, items[0].ID)
	raw, _ := os.ReadFile(p)
	var it TrashItem
	_ = json.Unmarshal(raw, &it)
	it.DeletedAt = time.Now().Add(-40 * 24 * time.Hour).UnixMilli()
	_ = atomicJSON(p, it)
	young := f.as(Policy{Trash: TrashApp, TrashMaxAgeDays: 60})
	if l, _ := young.TrashList(); len(l) != 1 {
		t.Fatal("a 40 day old item was purged at 60 days")
	}
	old := f.as(Policy{Trash: TrashApp, TrashMaxAgeDays: 30})
	if l, _ := old.TrashList(); len(l) != 0 {
		t.Fatalf("expired item kept: %+v", l)
	}
	if es, _ := os.ReadDir(filepath.Join(f.b.o.TrashDir, "files")); len(es) != 0 {
		t.Fatal("expired item's files kept")
	}
}

func TestTrashPurgeEmpty(t *testing.T) {
	f := appFixture(t)
	v := f.as(appPol)
	r1, _ := v.TrashItem(f.id, "a.txt")
	_, _ = v.TrashItem(f.id, "sub/b.txt")
	if err := v.TrashPurge(r1.ID); err != nil {
		t.Fatal(err)
	}
	wantCode(t, "purge twice", v.TrashPurge(r1.ID), CodeNotFound)
	if n, err := v.TrashEmpty(1); err != nil || n != 0 { // nothing is a day old
		t.Fatalf("%d %v", n, err)
	}
	if n, err := v.TrashEmpty(0); err != nil || n != 1 {
		t.Fatalf("%d %v", n, err)
	}
	if l, _ := v.TrashList(); len(l) != 0 {
		t.Fatal(l)
	}
}

func TestTrashRespectsThePolicy(t *testing.T) {
	f := appFixture(t)
	fm := f.as(Policy{Mode: ModeOS, Trash: TrashApp})
	res, err := fm.TrashItem("home", "secret.txt") // outside the granted folder
	if err != nil {
		t.Fatal(err)
	}
	confined := f.as(appPol)
	if l, _ := confined.TrashList(); len(l) != 0 {
		t.Fatalf("a confined caller sees another place's items: %+v", l)
	}
	_, err = confined.TrashRestore(RestoreRequest{ID: res.ID})
	wantCode(t, "restore outside", err, CodeNotFound)
	wantCode(t, "purge outside", confined.TrashPurge(res.ID), CodeNotFound)
	// and a confined caller cannot aim a restore outside its folders
	res2, _ := confined.TrashItem(f.id, "a.txt")
	for _, to := range []string{"../escaped.txt", "/etc/x", "link-dir/e.txt", "a\x00b"} {
		_, err = confined.TrashRestore(RestoreRequest{ID: res2.ID, To: &RootPath{Root: f.id, Path: to}})
		if err == nil {
			t.Fatalf("restored to %q", to)
		}
	}
	_, err = confined.TrashRestore(RestoreRequest{ID: res2.ID, To: &RootPath{Root: "home", Path: "e.txt"}})
	wantCode(t, "to another root", err, CodeNotGranted)
	if _, err := os.Stat(filepath.Join(f.out, "escaped.txt")); err == nil {
		t.Fatal("escaped")
	}
	// denied paths stay hidden
	dv := f.as(Policy{Trash: TrashApp, Deny: []string{"sub"}})
	if l, _ := dv.TrashList(); len(l) != 1 {
		t.Fatalf("%+v", l)
	}
	_, _ = confined.TrashItem(f.id, "sub/b.txt")
	for _, it := range func() []TrashItem { l, _ := dv.TrashList(); return l }() {
		if strings.Contains(it.OriginalPath, "sub") {
			t.Fatal("a denied path is listed")
		}
	}
	// the OS caller can restore the one it trashed
	if _, err := fm.TrashRestore(RestoreRequest{ID: res.ID}); err != nil {
		t.Fatal(err)
	}
}

func TestTrashModes(t *testing.T) {
	calls := 0
	failing := func(o *Options) {
		o.Trash = func(string) error { calls++; return errf(CodeUnsupported, "", "no system trash") }
	}
	f := newFixture(t, failing)
	f.b.o.TrashDir = filepath.Join(f.out, "apptrash")
	// auto: the system trash is tried, then the app trash takes it
	res, err := f.as(Policy{}).TrashItem(f.id, "a.txt")
	if err != nil || res.Where != "app" || calls != 1 {
		t.Fatalf("%+v %v %d", res, err, calls)
	}
	// system: never falls back
	_, err = f.as(Policy{Trash: TrashSystem}).TrashItem(f.id, "sub/b.txt")
	wantCode(t, "system", err, CodeUnsupported)
	if _, e := os.Stat(filepath.Join(f.dir, "sub", "b.txt")); e != nil {
		t.Fatal("system mode moved it")
	}
	// app: the system trash is not asked
	calls = 0
	if _, err := f.as(appPol).TrashItem(f.id, "sub/b.txt"); err != nil || calls != 0 {
		t.Fatalf("%v %d", err, calls)
	}
	// a system trash that works is used in auto
	g := newFixture(t, nil)
	g.b.o.TrashDir = filepath.Join(g.out, "apptrash")
	if res, err := g.as(Policy{}).TrashItem(g.id, "a.txt"); err != nil || res.Where != "system" {
		t.Fatalf("%+v %v", res, err)
	}
	// system mode has no app-trash methods; they say unsupported
	_, err = g.as(Policy{Trash: TrashSystem}).TrashList()
	wantCode(t, "list in system mode", err, CodeUnsupported)
	// no app trash configured: the methods are unsupported too
	h := newFixture(t, nil)
	_, err = h.as(Policy{}).TrashList()
	wantCode(t, "no store", err, CodeUnsupported)

	d := NewDispatcher()
	g.b.Register(d, nil)
	get := func(p Policy) TrashInfo {
		return d.CallAs(Caller{ID: "x", Policy: p}, "caps", nil).Data.(map[string]any)["trash"].(TrashInfo)
	}
	if ti := get(Policy{}); ti.Mode != "auto" || ti.Effective != "system" || len(ti.Methods) != 4 {
		t.Fatalf("%+v", ti)
	}
	if ti := get(appPol); ti.Effective != "app" || len(ti.Methods) != 4 {
		t.Fatalf("%+v", ti)
	}
	if ti := get(Policy{Trash: TrashSystem}); ti.Effective != "system" || len(ti.Methods) != 0 {
		t.Fatalf("%+v", ti)
	}
	if ti := (func() TrashInfo { return h.as(Policy{}).TrashCaps() })(); len(ti.Methods) != 0 {
		t.Fatalf("methods without a store: %+v", ti)
	}
	// through the dispatcher
	rep := d.CallAs(Caller{ID: "x", Policy: appPol}, "trash", json.RawMessage(`{"root":"`+g.id+`","path":"sub/b.txt"}`))
	if !rep.OK || rep.Data.(TrashResult).Where != "app" {
		t.Fatalf("%+v", rep)
	}
	rep = d.CallAs(Caller{ID: "x", Policy: appPol}, "trash.list", nil)
	if l := rep.Data.([]TrashItem); !rep.OK || len(l) != 1 {
		t.Fatalf("%+v", rep)
	}
	rep = d.CallAs(Caller{ID: "x", Policy: appPol}, "trash.empty", json.RawMessage(`{}`))
	if !rep.OK || rep.Data.(map[string]int)["removed"] != 1 {
		t.Fatalf("%+v", rep)
	}
}

func TestStoreSelection(t *testing.T) {
	f := appFixture(t)
	st, _ := os.Lstat(filepath.Join(f.dir, "a.txt"))
	s, err := f.b.storeFor(filepath.Join(f.dir, "a.txt"), st)
	if err != nil || s != f.b.o.TrashDir {
		t.Fatalf("a file on the settings volume must use the settings store: %q %v", s, err)
	}
	top := volumeTopDir(filepath.Join(f.dir, "a.txt"), st)
	if !strings.HasPrefix(filepath.Join(f.dir, "a.txt"), top) {
		t.Fatalf("top %q", top)
	}
}

func TestConcurrentTrashAndRestore(t *testing.T) {
	f := appFixture(t)
	v := f.as(appPol)
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		i := i
		wg.Add(1)
		go func() {
			defer wg.Done()
			name := "c" + string(rune('a'+i)) + ".txt"
			for j := 0; j < 10; j++ {
				if err := os.WriteFile(filepath.Join(f.dir, name), []byte(name), 0o644); err != nil {
					t.Error(err)
					return
				}
				res, err := v.TrashItem(f.id, name)
				if err != nil {
					t.Error(err)
					return
				}
				_, _ = v.TrashList()
				if _, err := v.TrashRestore(RestoreRequest{ID: res.ID}); err != nil {
					t.Error(err)
					return
				}
				if b, _ := os.ReadFile(filepath.Join(f.dir, name)); string(b) != name {
					t.Errorf("%s: %q", name, b)
				}
			}
		}()
	}
	wg.Wait()
	if l, _ := v.TrashList(); len(l) != 0 {
		t.Fatalf("%d left", len(l))
	}
}
