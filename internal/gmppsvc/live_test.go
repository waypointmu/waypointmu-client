// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/waypointmu/gmpp/api"
	"github.com/waypointmu/gmpp/api/apitest"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// mushHost shims gmpp's fake MUSH as a SessionHost: the capture contract (the game prints between
// the host's markers) is the fake's own; the identity probe is answered here.
type mushHost struct {
	m     *apitest.MUSH
	mu    sync.Mutex
	state string
	slow  time.Duration
	hang  bool // a capture that never answers (until the context given to Capture ends: never)
	n     int
}

func (h *mushHost) Current() (SessionRef, error) { return h.Get("fake") }

// List holds the fake game and a second connection that is still connecting.
func (h *mushHost) List() ([]SessionRef, string, error) {
	cur, _ := h.Get("fake")
	return []SessionRef{cur, {ID: "other", Name: "Other", Host: "other.example", Port: 4202, State: "connecting"}}, "fake", nil
}
func (h *mushHost) Get(id string) (SessionRef, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if id != "fake" {
		return SessionRef{}, ErrNoSession
	}
	st := h.state
	if st == "" {
		st = "connected"
	}
	return SessionRef{ID: "fake", Name: "FakeMUSH", State: st}, nil
}
func (h *mushHost) Send(s, line string) error { return h.m.Send(context.Background(), []string{line}) }
func (h *mushHost) Capture(s string, req HostCapture, done func([]string, error)) {
	h.mu.Lock()
	h.n++
	slow, hang := h.slow, h.hang
	h.mu.Unlock()
	go func() {
		if len(req.Cmds) == 1 && strings.HasPrefix(req.Cmds[0], "think GMPPID:") {
			done([]string{"GMPPID:Wizard:#1:1:1:Fake 1.0"}, nil)
			return
		}
		if hang {
			time.Sleep(req.Timeout)
			done(nil, ErrHostTimeout)
			return
		}
		time.Sleep(slow)
		lines, err := h.m.Capture(context.Background(), req.Cmds, api.CaptureOpts{TimeoutMs: int(req.Timeout / time.Millisecond)})
		var out []string
		for _, l := range lines {
			out = append(out, string(l))
		}
		done(out, err)
	}()
}

type liveEnv struct {
	*env
	host   *mushHost
	events []Progress
	evmu   sync.Mutex
}

func newLiveEnv(t *testing.T) *liveEnv {
	t.Helper()
	e := newEnv(t)
	m := apitest.New()
	m.Next = 10
	for i := 0; i < 3; i++ {
		db := m.Add(fmt.Sprintf("Obj %d", 10+i), "THING", 1)
		m.Set(db, "SAME", "same [add(1,2)]")
		m.Set(db, "OLDNAME", "x")
	}
	m.Burst = 100000
	e.d.Default = diskbridge.Caller{ID: "filemanager", Policy: diskbridge.FileManagerPolicy()}
	le := &liveEnv{env: e, host: &mushHost{m: m}}
	e.svc.EnableLive(LiveOptions{Hub: NewHub(le.host), CancelGrace: 300 * time.Millisecond, Emit: func(ev string, p any) {
		if ev != EventProgress {
			t.Errorf("event %q", ev)
		}
		le.evmu.Lock()
		le.events = append(le.events, p.(Progress))
		le.evmu.Unlock()
	}})
	return le
}

func (le *liveEnv) proj(extra map[string]any) map[string]any {
	m := map[string]any{"root": le.root, "dir": ""}
	for k, v := range extra {
		m[k] = v
	}
	return m
}

func (le *liveEnv) evs(id string) []Progress {
	le.evmu.Lock()
	defer le.evmu.Unlock()
	var out []Progress
	for _, p := range le.events {
		if p.ID == id {
			out = append(out, p)
		}
	}
	return out
}

func TestEnvelopeAndErrorCodes(t *testing.T) {
	e := newEnv(t) // live not enabled
	if c := e.code("gmpp.fetch", map[string]any{"root": e.root, "dir": ""}); c != "unsupported" {
		t.Fatal(c)
	}
	le := newLiveEnv(t)
	// a package caller (roots mode) may not use the connection
	rep := le.d.CallAs(diskbridge.Caller{ID: "pkg:x", Policy: diskbridge.RootsPolicy()}, "gmpp.fetch", json.RawMessage(`{}`))
	if rep.OK || rep.Error.Code != diskbridge.CodePermission {
		t.Fatalf("%+v", rep)
	}
	if c := le.code("gmpp.fetch", "{not json"); c != "bad-request" {
		t.Fatal(c)
	}
	if c := le.code("gmpp.fetch", le.proj(map[string]any{"objects": []string{"banana"}})); c != "bad-request" {
		t.Fatal(c)
	}
	if c := le.code("gmpp.fetch", le.proj(map[string]any{"session": "nope"})); c != "no-session" {
		t.Fatal(c)
	}
	if c := le.code("gmpp.fetch", map[string]any{"root": "ghost", "dir": ""}); c != "not-granted" {
		t.Fatal(c)
	}
	if c := le.code("gmpp.upload.run", map[string]any{"planId": "nope"}); c != "not-found" {
		t.Fatal(c)
	}
	// a read-only caller cannot apply or save
	ro := diskbridge.FileManagerPolicy()
	ro.ReadOnly = true
	for m, extra := range map[string]map[string]any{"gmpp.sync": {"apply": true}, "gmpp.games.save": {"game": map[string]any{"id": "a", "role": "test"}}, "gmpp.init": {"game": "a"}} {
		rep := le.d.CallAs(diskbridge.Caller{ID: "ro", Policy: ro}, m, mustJSON(le.proj(extra)))
		if rep.OK || rep.Error.Code != diskbridge.CodeReadOnly {
			t.Fatalf("%s: %+v", m, rep)
		}
	}
	// a session that is gone: connection-lost
	le.host.mu.Lock()
	le.host.state = "ended"
	le.host.mu.Unlock()
	if c := le.code("gmpp.fetch", le.proj(nil)); c != "connection-lost" {
		t.Fatal(c)
	}
}

func mustJSON(v any) json.RawMessage { b, _ := json.Marshal(v); return b }

func TestFetchSummaryProgressOrder(t *testing.T) {
	le := newLiveEnv(t)
	d := le.ok("gmpp.fetch", le.proj(map[string]any{"id": "f1", "objects": []string{"#10", "#11", "#12"}})).(map[string]any)
	if d["status"] != "done" || d["id"] != "f1" {
		t.Fatalf("%v", d)
	}
	f := d["fetch"].(map[string]any)
	if f["complete"] != true || len(f["fetched"].([]any)) != 3 || f["dump"] != nil || f["dumpBytes"].(float64) < 50 {
		t.Fatalf("%v", f)
	}
	evs := le.evs("f1")
	if len(evs) < 4 || evs[0].Phase != "start" || evs[len(evs)-1].Phase != "done" || evs[len(evs)-1].Status != "done" {
		t.Fatalf("%+v", evs)
	}
	phase, last := "", -1
	for _, p := range evs[1 : len(evs)-1] {
		if p.Phase == phase && p.Done < last {
			t.Errorf("progress went back: %+v", evs)
		}
		phase, last = p.Phase, p.Done
	}
	if evs[1].Phase != "connect" {
		t.Errorf("%+v", evs)
	}
	// includeDump returns the text, the default project object is the tracked #10
	d = le.ok("gmpp.fetch", le.proj(map[string]any{"includeDump": true})).(map[string]any)
	if dump := d["fetch"].(map[string]any)["dump"].(string); !strings.Contains(dump, "#10") {
		t.Fatalf("%q", dump)
	}
}

func TestSessionCurrent(t *testing.T) {
	le := newLiveEnv(t)
	d := le.ok("gmpp.session.current", nil).(map[string]any)
	if d["session"].(map[string]any)["id"] != "fake" {
		t.Fatal(d)
	}
}

// A dry run is the default: the project's files are untouched; apply:true is explicit.
func TestSyncDryRunThenApply(t *testing.T) {
	le := newLiveEnv(t)
	// the game changed an attribute the project tracks
	le.host.m.Set(10, "OLDNAME", "changed in game")
	read := func() string { b, _ := os.ReadFile(filepath.Join(le.dir, "main.mush")); return string(b) }
	before := read()
	d := le.ok("gmpp.sync", le.proj(map[string]any{"id": "s1"})).(map[string]any)
	if d["status"] != "done" || d["applied"] != false || d["report"] == nil {
		t.Fatalf("%v", d)
	}
	if read() != before {
		t.Fatal("a dry run changed the project")
	}
	if _, err := os.Stat(filepath.Join(le.dir, ".murcs")); err == nil {
		t.Fatal("a dry run created the store")
	}
	d = le.ok("gmpp.sync", le.proj(map[string]any{"apply": true})).(map[string]any)
	if d["applied"] != true {
		t.Fatalf("%v", d)
	}
}

func TestStandingAndGames(t *testing.T) {
	le := newLiveEnv(t)
	d := le.ok("gmpp.standing", le.proj(map[string]any{"noText": true})).(map[string]any)
	if d["report"] == nil || d["fetch"] == nil || d["status"] != "done" {
		t.Fatalf("%v", d)
	}
	// games: none, save, list, get, not-found
	g := le.ok("gmpp.games.list", le.proj(nil)).(map[string]any)["games"].([]any)
	if len(g) != 0 {
		t.Fatal(g)
	}
	if c := le.code("gmpp.games.save", le.proj(map[string]any{"game": map[string]any{"id": "bad id", "role": "test"}})); c != "bad-request" {
		t.Fatal(c)
	}
	le.ok("gmpp.games.save", le.proj(map[string]any{"game": map[string]any{"id": "alpha", "role": "test", "name": "Alpha"}}))
	g = le.ok("gmpp.games.list", le.proj(nil)).(map[string]any)["games"].([]any)
	if len(g) != 1 || g[0].(map[string]any)["id"] != "alpha" {
		t.Fatal(g)
	}
	got := le.ok("gmpp.games.get", le.proj(map[string]any{"id": "alpha"})).(map[string]any)["game"].(map[string]any)
	if got["name"] != "Alpha" || got["role"] != "test" {
		t.Fatal(got)
	}
	if c := le.code("gmpp.games.get", le.proj(map[string]any{"id": "zzz"})); c != "not-found" {
		t.Fatal(c)
	}
}

func TestUploadPlanRunVerify(t *testing.T) {
	le := newLiveEnv(t)
	src := "&NEWATTR #10=hello there\n&OTHER #11=second\n@set #10=NO_COMMAND\n"
	if err := os.WriteFile(filepath.Join(le.dir, "main.mush"), []byte(src), 0o644); err != nil {
		t.Fatal(err)
	}
	pl := le.ok("gmpp.upload.plan", le.proj(map[string]any{"game": "alpha"})).(map[string]any)
	id := pl["planId"].(string)
	if id == "" || pl["compiled"].(map[string]any)["commands"].(float64) < 3 {
		t.Fatalf("%v", pl)
	}
	run := le.ok("gmpp.upload.run", map[string]any{"planId": id, "id": "u1", "game": "alpha", "role": "test"}).(map[string]any)
	res := run["result"].(map[string]any)
	if run["status"] != "done" || res["done"] != true {
		t.Fatalf("%v", run)
	}
	if v, _ := le.host.m.Get(10, "NEWATTR"); v != "hello there" {
		t.Fatalf("game has %q", v)
	}
	if evs := le.evs("u1"); len(evs) < 3 || evs[len(evs)-1].Phase != "done" {
		t.Fatalf("%+v", evs)
	}
	ver := le.ok("gmpp.upload.verify", le.proj(map[string]any{"game": "alpha"})).(map[string]any)
	if ver["status"] != "done" || ver["report"].(map[string]any)["ok"] != true {
		t.Fatalf("%v", ver)
	}
	// the game drifts: verify says so
	le.host.m.Set(10, "NEWATTR", "someone else was here")
	ver = le.ok("gmpp.upload.verify", le.proj(map[string]any{"game": "alpha"})).(map[string]any)
	if ver["report"].(map[string]any)["ok"] != false {
		t.Fatalf("%v", ver)
	}
	// the profile of the game is in the store
	if g := le.ok("gmpp.games.list", le.proj(nil)).(map[string]any)["games"].([]any); len(g) != 1 {
		t.Fatal(g)
	}
}

func TestInitFromFetch(t *testing.T) {
	le := newLiveEnv(t)
	d := le.ok("gmpp.init", map[string]any{"root": le.root, "dir": "fresh", "fetch": true, "objects": []string{"#10", "#11"}, "game": "alpha"}).(map[string]any)
	if d["status"] != "done" {
		t.Fatalf("%v", d)
	}
	res := d["result"].(map[string]any)
	if res["verified"] != true || len(res["objects"].([]any)) != 2 {
		t.Fatalf("%v", res)
	}
	if _, err := os.Stat(filepath.Join(le.dir, "fresh", "gmpp-project.json")); err != nil {
		t.Fatal(err)
	}
	// and the new project opens and tracks them
	info := le.ok("gmpp.open", map[string]any{"root": le.root, "dir": "fresh"}).(map[string]any)
	if info == nil {
		t.Fatal("no info")
	}
	// exactly one source
	if c := le.code("gmpp.init", map[string]any{"root": le.root, "dir": "x", "fetch": true, "dump": "y", "objects": []string{"#10"}}); c != "bad-request" {
		t.Fatal(c)
	}
	// a second init into a folder that is not empty is refused with the library's reason
	_, rep := le.call("gmpp.init", map[string]any{"root": le.root, "dir": "fresh", "fetch": true, "objects": []string{"#10"}})
	if rep.OK || rep.Error.Code != diskbridge.CodeGmpp || !strings.Contains(rep.Error.Message, "not-empty") {
		t.Fatalf("%+v", rep)
	}
}

// gmpp.cancel stops a running call: the reply comes at once (status or code), progress ends with done.
func TestCancelRunningCall(t *testing.T) {
	le := newLiveEnv(t)
	le.host.mu.Lock()
	le.host.slow = 2 * time.Second
	le.host.mu.Unlock()
	type out struct {
		rep diskbridge.Reply
		el  time.Duration
	}
	ch := make(chan out, 1)
	go func() {
		s := time.Now()
		ch <- out{le.d.Call("gmpp.fetch", mustJSON(le.proj(map[string]any{"id": "c1"}))), time.Since(s)}
	}()
	time.Sleep(150 * time.Millisecond)
	if d := le.ok("gmpp.cancel", map[string]any{"id": "c1"}).(map[string]any); d["cancelled"] != true {
		t.Fatal(d)
	}
	select {
	case o := <-ch:
		if o.el > time.Second {
			t.Fatalf("the call held its goroutine %v after cancel", o.el)
		}
		if o.rep.OK {
			if d := o.rep.Data.(map[string]any); d["status"] != "cancelled" {
				t.Fatalf("%v", d)
			}
		} else if o.rep.Error.Code != diskbridge.CodeCancelled {
			t.Fatalf("%+v", o.rep.Error)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the call did not return")
	}
	evs := le.evs("c1")
	if len(evs) == 0 || evs[len(evs)-1].Phase != "done" || evs[len(evs)-1].Status != "cancelled" {
		t.Fatalf("%+v", evs)
	}
	if d := le.ok("gmpp.cancel", map[string]any{"id": "c1"}).(map[string]any); d["cancelled"] != false {
		t.Fatal("cancelled twice")
	}
}

// No call holds the caller beyond its own context: timeoutMs bounds it even if the game never answers.
func TestCallBoundedByItsOwnTimeout(t *testing.T) {
	le := newLiveEnv(t)
	// after the identity, every capture hangs for its whole timeout
	le.host.mu.Lock()
	le.host.hang = true
	le.host.mu.Unlock()
	s := time.Now()
	_, rep := le.call("gmpp.fetch", le.proj(map[string]any{"timeoutMs": 200}))
	if el := time.Since(s); el > 2*time.Second {
		t.Fatalf("returned after %v", el)
	}
	if rep.OK {
		if st := rep.Data.(map[string]any)["status"]; st != "cancelled" && st != "error" {
			t.Fatalf("%v", rep.Data)
		}
	} else if rep.Error.Code != diskbridge.CodeCancelled {
		t.Fatalf("%+v", rep.Error)
	}
}

func TestDuplicateJobIDIsBusy(t *testing.T) {
	le := newLiveEnv(t)
	le.host.mu.Lock()
	le.host.slow = 400 * time.Millisecond
	le.host.mu.Unlock()
	go le.d.Call("gmpp.fetch", mustJSON(le.proj(map[string]any{"id": "dup"})))
	time.Sleep(100 * time.Millisecond)
	if c := le.code("gmpp.fetch", le.proj(map[string]any{"id": "dup"})); c != "busy" {
		t.Fatal(c)
	}
	time.Sleep(900 * time.Millisecond)
}

// A panic inside a live call is a typed error, not a crash.
func TestPanicGuard(t *testing.T) {
	le := newLiveEnv(t)
	le.host.m = nil // the shim will dereference nil in Capture's goroutine path...
	le.svc.lv.o.Hub.Host = panicHost{}
	_, rep := le.call("gmpp.fetch", le.proj(nil))
	if rep.OK || rep.Error.Code != diskbridge.CodePanic {
		t.Fatalf("%+v", rep)
	}
}

type panicHost struct{}

func (panicHost) Current() (SessionRef, error)                       { panic("boom") }
func (panicHost) Get(string) (SessionRef, error)                     { panic("boom") }
func (panicHost) Send(string, string) error                          { return nil }
func (panicHost) Capture(string, HostCapture, func([]string, error)) {}

func TestStoreBusyAcrossCalls(t *testing.T) {
	le := newLiveEnv(t)
	le.ok("gmpp.games.save", le.proj(map[string]any{"game": map[string]any{"id": "alpha", "role": "test"}})) // makes the store
	b := le.svc.viewOf(diskbridge.Caller{ID: "filemanager", Policy: diskbridge.FileManagerPolicy()})
	held, release := make(chan struct{}), make(chan struct{})
	go func() {
		_ = le.svc.withStore(b, le.root, ".murcs", true, false, func(*api.Store) error { close(held); <-release; return nil })
	}()
	<-held
	if c := le.code("gmpp.games.save", le.proj(map[string]any{"game": map[string]any{"id": "beta", "role": "test"}})); c != "busy" {
		t.Fatal(c)
	}
	close(release)
	time.Sleep(50 * time.Millisecond)
	le.ok("gmpp.games.save", le.proj(map[string]any{"game": map[string]any{"id": "beta", "role": "test"}}))
}

func TestDumpNotes(t *testing.T) {
	if n := dumpNotes([]byte("plain\nfine ü\n")); len(n) != 0 {
		t.Fatal(n)
	}
	n := dumpNotes([]byte("a\x1b[31mred\nbad \xff\xfe bytes\nok"))
	if len(n) != 2 || !strings.Contains(n[0], "ESC") || !strings.Contains(n[1], "UTF-8") {
		t.Fatal(n)
	}
	// the bytes are not touched: Fetch's dump passes through summarize unchanged
	fr := &api.FetchResult{Dump: []byte("x\x1b[0m\xff")}
	if s := summarize(fr, true); s.Dump != string(fr.Dump) || len(s.Notes) != 2 {
		t.Fatalf("%+v", s)
	}
}

func TestSessionList(t *testing.T) {
	le := newLiveEnv(t)
	// nothing is known about the account yet: the list does not probe
	d := le.ok("gmpp.session.list", nil).(map[string]any)
	ss := d["sessions"].([]any)
	if len(ss) != 2 || d["current"] != "fake" {
		t.Fatalf("list: %v", d)
	}
	first := ss[0].(map[string]any)
	if first["id"] != "fake" || first["state"] != "connected" || first["account"] != nil {
		t.Fatalf("first before identify: %v", first)
	}
	// identify:true probes the connected one only
	d = le.ok("gmpp.session.list", map[string]any{"identify": true}).(map[string]any)
	ss = d["sessions"].([]any)
	first, second := ss[0].(map[string]any), ss[1].(map[string]any)
	if first["account"] != "Wizard" || first["dbref"] != "#1" {
		t.Fatalf("first after identify: %v", first)
	}
	if second["id"] != "other" || second["state"] != "connecting" || second["host"] != "other.example" || second["port"] != float64(4202) || second["account"] != nil {
		t.Fatalf("second: %v", second)
	}
	// once known, the identity comes with a plain list too
	d = le.ok("gmpp.session.list", nil).(map[string]any)
	if d["sessions"].([]any)[0].(map[string]any)["account"] != "Wizard" {
		t.Fatalf("cached identity missing: %v", d)
	}
}
