// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

func cacheEnv(t *testing.T) (*env, string) {
	t.Helper()
	e := newEnv(t)
	e.d.Default = diskbridge.Caller{ID: "filemanager", Policy: diskbridge.FileManagerPolicy()}
	dir := filepath.Join(e.out, "wpmu-cache")
	e.svc.SetCacheDir(dir)
	return e, dir
}

func (e *env) cacheReq(extra map[string]any) map[string]any {
	m := map[string]any{"root": e.root, "dir": "", "kind": "check", "key": "space"}
	for k, v := range extra {
		m[k] = v
	}
	return m
}

// cc calls a method and returns the data of its reply (nil when it failed) and the reply.
func (e *env) cc(method string, params any) (map[string]any, diskbridge.Reply) {
	e.t.Helper()
	m, rep := e.call(method, params)
	d, _ := m["data"].(map[string]any)
	return d, rep
}

func cacheFiles(t *testing.T, dir string) []string {
	t.Helper()
	var out []string
	filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			out = append(out, p)
		}
		return nil
	})
	return out
}

func TestCachePutGetRoundTrip(t *testing.T) {
	e, dir := cacheEnv(t)
	if r, _ := e.cc("gmpp.cache.get", e.cacheReq(nil)); r["found"] != false {
		t.Fatalf("%v", r)
	}
	r, rep := e.cc("gmpp.cache.put", e.cacheReq(map[string]any{"payload": map[string]any{"fingerprint": "abc", "n": 3}}))
	if !rep.OK || r["at"].(float64) <= 0 {
		t.Fatalf("%v %+v", r, rep)
	}
	g, _ := e.cc("gmpp.cache.get", e.cacheReq(nil))
	p := asMap(t, g["payload"])
	if g["found"] != true || p["fingerprint"] != "abc" || g["at"] != r["at"] {
		t.Fatalf("%v", g)
	}
	// another key and another kind are other entries
	if g, _ := e.cc("gmpp.cache.get", e.cacheReq(map[string]any{"key": "dev"})); g["found"] != false {
		t.Fatalf("%v", g)
	}
	// the file lives under <cache>/projects/<hash>/ and is outside the project
	fs := cacheFiles(t, dir)
	if len(fs) != 1 || !strings.HasPrefix(fs[0], filepath.Join(dir, "projects")+string(filepath.Separator)) || strings.HasPrefix(fs[0], e.dir) {
		t.Fatalf("%v", fs)
	}
	var f cacheFile
	b, _ := os.ReadFile(fs[0])
	if json.Unmarshal(b, &f) != nil || f.Schema != CacheSchema || f.Kind != "check" || f.Key != "space" {
		t.Fatalf("%s", b)
	}
	// a new Service over the same cache dir (a restart) reads it
	s2 := New(e.b)
	s2.SetCacheDir(dir)
	d2 := diskbridge.NewDispatcher()
	d2.Default = e.d.Default
	s2.Register(d2)
	pb, _ := json.Marshal(e.cacheReq(nil))
	rr := d2.Call("gmpp.cache.get", pb)
	if m, _ := rr.Data.(map[string]any); !rr.OK || m["found"] != true {
		t.Fatalf("%+v", rr)
	}
	// nothing was written into the project
	if _, err := os.Stat(filepath.Join(e.dir, ".murcs")); err == nil {
		t.Error(".murcs was made")
	}
}

func TestCacheReplaceIsAtomicAndLeavesNoTemp(t *testing.T) {
	e, dir := cacheEnv(t)
	for i := 0; i < 3; i++ {
		e.cc("gmpp.cache.put", e.cacheReq(map[string]any{"payload": map[string]any{"i": i}}))
	}
	fs := cacheFiles(t, dir)
	if len(fs) != 1 || strings.HasSuffix(fs[0], ".tmp") {
		t.Fatalf("%v", fs)
	}
	g, _ := e.cc("gmpp.cache.get", e.cacheReq(nil))
	if asMap(t, g["payload"])["i"].(float64) != 2 {
		t.Fatalf("%v", g)
	}
}

func TestCacheCorruptAndForeignFilesAreIgnored(t *testing.T) {
	e, dir := cacheEnv(t)
	e.cc("gmpp.cache.put", e.cacheReq(map[string]any{"payload": map[string]any{"a": 1}}))
	file := cacheFiles(t, dir)[0]
	good, _ := os.ReadFile(file)
	for name, bad := range map[string][]byte{
		"garbage":    []byte("{not json"),
		"empty":      nil,
		"schema":     bytes.Replace(good, []byte(`"schema":1`), []byte(`"schema":99`), 1),
		"other key":  bytes.Replace(good, []byte(`"key":"space"`), []byte(`"key":"other"`), 1),
		"no payload": []byte(`{"schema":1,"kind":"check","key":"space","at":1}`),
	} {
		if err := os.WriteFile(file, bad, 0o600); err != nil {
			t.Fatal(err)
		}
		if g, rep := e.cc("gmpp.cache.get", e.cacheReq(nil)); !rep.OK || g["found"] != false {
			t.Errorf("%s: %v %+v", name, g, rep)
		}
	}
}

func TestCacheLimitsAndPolicy(t *testing.T) {
	e, _ := cacheEnv(t)
	big := map[string]any{"payload": strings.Repeat("x", CacheMaxPayload)}
	if _, rep := e.cc("gmpp.cache.put", e.cacheReq(big)); rep.OK || rep.Error.Code != diskbridge.CodeTooLarge {
		t.Fatalf("%+v", rep)
	}
	for _, k := range []string{"", "Upper", "a/b", "../x"} {
		if _, rep := e.cc("gmpp.cache.put", e.cacheReq(map[string]any{"kind": k, "payload": 1})); rep.OK || rep.Error.Code != diskbridge.CodeBadRequest {
			t.Errorf("kind %q: %+v", k, rep)
		}
	}
	if _, rep := e.cc("gmpp.cache.put", e.cacheReq(map[string]any{"key": strings.Repeat("k", 300), "payload": 1})); rep.OK {
		t.Error("long key taken")
	}
	// a package caller (roots mode) may not use it
	pb, _ := json.Marshal(e.cacheReq(map[string]any{"payload": 1}))
	rep := e.d.CallAs(diskbridge.Caller{ID: "pkg:x", Policy: diskbridge.RootsPolicy()}, "gmpp.cache.put", pb)
	if rep.OK || rep.Error.Code != diskbridge.CodePermission {
		t.Fatalf("%+v", rep)
	}
	// no cache dir: unsupported
	e.svc.SetCacheDir("")
	if _, rep := e.cc("gmpp.cache.get", e.cacheReq(nil)); rep.OK || rep.Error.Code != diskbridge.CodeUnsupported {
		t.Fatalf("%+v", rep)
	}
}

func TestCacheClearAndKeysPerProject(t *testing.T) {
	e, dir := cacheEnv(t)
	e.cc("gmpp.cache.put", e.cacheReq(map[string]any{"payload": 1}))
	e.cc("gmpp.cache.put", e.cacheReq(map[string]any{"key": "dev", "payload": 2}))
	e.cc("gmpp.cache.put", e.cacheReq(map[string]any{"kind": "other", "payload": 3}))
	if n := len(cacheFiles(t, dir)); n != 3 {
		t.Fatalf("%d files", n)
	}
	if r, _ := e.cc("gmpp.cache.clear", e.cacheReq(map[string]any{"kind": "check"})); r["removed"].(float64) != 2 {
		t.Fatalf("%v", r)
	}
	if g, _ := e.cc("gmpp.cache.get", e.cacheReq(map[string]any{"kind": "other"})); g["found"] != true {
		t.Fatal("another kind was cleared")
	}
	if r, _ := e.cc("gmpp.cache.clear", e.cacheReq(map[string]any{"kind": ""})); r["removed"].(float64) != 1 {
		t.Fatalf("%v", r)
	}
	if n := len(cacheFiles(t, dir)); n != 0 {
		t.Fatalf("%d files", n)
	}
}

func TestCacheFingerprintFollowsTheFiles(t *testing.T) {
	e, _ := cacheEnv(t)
	fp := func() string {
		r, rep := e.cc("gmpp.cache.fingerprint", e.cacheReq(nil))
		if !rep.OK {
			t.Fatalf("%+v", rep)
		}
		return r["fingerprint"].(string)
	}
	a := fp()
	if a == "" || a != fp() {
		t.Fatalf("not stable: %q", a)
	}
	e.call("gmpp.close", map[string]any{"root": e.root, "dir": ""})
	if err := os.WriteFile(filepath.Join(e.dir, "main.mush"), []byte(mainSrc+"&NEW #10=changed\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if b := fp(); b == a {
		t.Fatal("a changed file did not change the fingerprint")
	}
}
