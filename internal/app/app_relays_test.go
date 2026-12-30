// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/tls"
	"net"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/waypointmu/waypointmu/core"
	"github.com/waypointmu/waypointmu/front/gui"
	"github.com/waypointmu/waypointmu/front/remote"
	"github.com/waypointmu/waypointmu/head"
	"github.com/waypointmu/waypointmu/swp/auth"
	"github.com/waypointmu/waypointmu/swp/proto"
	"github.com/waypointmu/waypointmu/swp/tlsutil"
	"github.com/waypointmu/waypointmu/swp/wire"

	"github.com/waypointmu/waypointmu-client/internal/secrets"
	"github.com/waypointmu/waypointmu/app/attach"
	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/app/engine"
)

// fakeRelay is a relay holding one live session, "s1": it records what is typed there and the
// connections it is asked to open.
type fakeRelay struct {
	srv  *remote.Server
	loop *core.Loop
	hub  *head.Hub

	mu       sync.Mutex
	sent     []string
	connects []proto.World
	// recID is the relay's record id of the world session s1 is (served to a display that agreed
	// feature ids); every connect it answers is a record too: the one asked for by refId, else a temp
	recID string
	n     int
	book  *appBook
	// where a second device pairs with it
	host string
	port int
	as   *auth.Store
}

func (f *fakeRelay) info() proto.SessionInfo {
	return proto.SessionInfo{ID: "s1", Name: "Hub", Host: "hub.example", Port: 4000, State: proto.StateConnected, WorldID: f.recID}
}
func (f *fakeRelay) PeerJoined(p wire.Peer) []proto.SessionInfo { return f.List(p) }
func (f *fakeRelay) PeerLeft(p wire.Peer)                       { f.srv.Left(p, "left") }
func (f *fakeRelay) List(wire.Peer) []proto.SessionInfo         { return []proto.SessionInfo{f.info()} }
func (f *fakeRelay) Connect(_ context.Context, _ wire.Peer, r wire.ConnectReq) (proto.SessionInfo, error) {
	f.mu.Lock()
	f.connects = append(f.connects, r.World)
	f.n++
	id := "s" + strconv.Itoa(f.n+1)
	f.mu.Unlock()
	in := proto.SessionInfo{ID: id, Name: "(unnamed1)", Host: r.World.Host, Port: r.World.Port, State: proto.StateConnecting}
	if r.World.RefID != "" {
		in.WorldID, in.Name = r.World.RefID, r.World.Name
	} else {
		in.WorldID, in.Temp = "r-temp-"+id, true
	}
	return in, nil
}
func (f *fakeRelay) Disconnect(wire.Peer, string) error { return nil }
func (f *fakeRelay) Dismiss(wire.Peer, string) error    { return nil }
func (f *fakeRelay) Attach(p wire.Peer, req wire.AttachReq) error {
	p.Send(wire.AttachedMsg{V: 1, T: wire.TAttached, Session: req.Session, ReplayFrom: 1})
	p.Send(wire.BacklogMsg{V: 1, T: wire.TBacklog, Session: req.Session, Done: true})
	return nil
}
func (f *fakeRelay) Detach(wire.Peer, string) error { return nil }
func (f *fakeRelay) Send(_ wire.Peer, _, text string) error {
	f.mu.Lock()
	f.sent = append(f.sent, text)
	f.mu.Unlock()
	return nil
}
func (f *fakeRelay) Ack(wire.Peer, string, uint64) error      { return nil }
func (f *fakeRelay) Resize(wire.Peer, string, int, int) error { return nil }
func (f *fakeRelay) CapsChanged(wire.Peer)                    {}
func (f *fakeRelay) WelcomeExt(p wire.Peer) (map[string]any, []string) {
	if w, ok := f.srv.Welcome(p); ok {
		return map[string]any{remote.Name: w}, nil
	}
	return nil, nil
}
func (f *fakeRelay) HandleExt(p wire.Peer, t, reqID string, raw []byte) (bool, error) {
	return f.srv.HandleReq(p, t, reqID, raw)
}

func (f *fakeRelay) got() ([]string, []proto.World) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.sent...), append([]proto.World(nil), f.connects...)
}

// relayMod adjusts a fake relay and its wire configuration before it starts.
type relayMod func(f *fakeRelay, c *wire.ServerConfig)

func startRelay(t *testing.T, mods ...relayMod) (f *fakeRelay, host string, port int, as *auth.Store) {
	t.Helper()
	f = &fakeRelay{loop: core.NewLoop(core.LoopOptions{})}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { _ = f.loop.Run(ctx); close(done) }()
	t.Cleanup(func() { f.loop.Close(); cancel(); <-done })
	if err := f.loop.Do(context.Background(), func() { f.hub = head.NewHub(f.loop, 1, head.Options{}) }); err != nil {
		t.Fatal(err)
	}
	f.srv = &remote.Server{Post: func(fn func()) { f.loop.Post(1, fn) }, Hub: func() *head.Hub { return f.hub }, DetachAll: func(wire.Peer) {}}
	as, err := auth.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	wc := wire.ServerConfig{Backend: f, Auth: as, ServerName: "wpmu/test", Kind: proto.KindTFSquatterd, Path: remote.EnginePath}
	for _, m := range mods {
		m(f, &wc)
	}
	if f.book != nil {
		f.book.host = &remote.WorldsHost{Book: f.book, Hub: func() *head.Hub { return f.hub }}
		f.srv.Worlds = f.book.host
	}
	cert, err := tlsutil.LoadOrCreate(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	wc.TLSBinding = []byte(tlsutil.CertFingerprint(cert))
	ws := wire.NewServer(wc)
	ts := httptest.NewUnstartedServer(ws.Handler())
	ts.TLS = &tls.Config{Certificates: []tls.Certificate{cert}}
	ts.StartTLS()
	t.Cleanup(func() { ts.Close(); ws.Close() })
	h, p, _ := net.SplitHostPort(ts.Listener.Addr().String())
	port, _ = strconv.Atoi(p)
	f.host, f.port, f.as = h, port, as
	return f, h, port, as
}

// relayApp is an App with its engine and an attach service paired with a fake relay as "Nexus".
func relayApp(t *testing.T) (*App, *fakeRelay, string) {
	t.Helper()
	return relayAppEmit(t, func(string, any) {})
}

// relayAppEmit is relayApp with the engine's events going to emit.
func relayAppEmit(t *testing.T, emit func(string, any)) (*App, *fakeRelay, string) {
	t.Helper()
	return relayAppWith(t, emit)
}

// relayAppWith is relayAppEmit with the fake relay adjusted (a holder id, a world book).
func relayAppWith(t *testing.T, emit func(string, any), mods ...relayMod) (*App, *fakeRelay, string) {
	t.Helper()
	f, host, port, as := startRelay(t, mods...)
	a := &App{sec: secrets.NewMemory(), emitHook: func(string, any) {}}
	dir := t.TempDir()
	cfg, err := config.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	e, err := engine.New(engine.Options{Emit: gui.EmitFunc(emit), Version: "test", Home: t.TempDir(), DataDir: dir,
		NoRC: true, Relays: appRelays{a}})
	if err != nil {
		t.Fatal(err)
	}
	e.Start()
	t.Cleanup(e.Close)
	s := attach.New(attach.Options{Config: cfg, Secrets: a.sec, Missing: missingSecret, Emit: a.emit, Version: "test", Scripts: e,
		OnBook: a.convertShortcuts, OnRecordSession: a.offerUnique, LinksPath: filepath.Join(dir, attach.LinksFileName)})
	t.Cleanup(s.Close)
	e.SetAttachedShow(s.Show)
	a.mu.Lock()
	a.eng, a.cfg, a.att = e, cfg, s
	a.mu.Unlock()
	code, _, err := as.NewPairingRole(0, "admin")
	if err != nil {
		t.Fatal(err)
	}
	pr, err := s.Pair(host, port, "Nexus", code, "")
	if err != nil {
		t.Fatal(err)
	}
	id := attach.Join(pr.ID, "s1")
	waitUntil(t, "the relay's world", func() bool { return len(s.Sessions()) == 1 && s.Sessions()[0].Link == "attached" })
	waitUntil(t, "its scripts run here", func() bool { _, ok := e.AttachedWorld(id); return ok })
	return a, f, id
}

func waitUntil(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out: %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// localGame accepts connections on this computer and counts them.
func localGame(t *testing.T) (int, func() int) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	var mu sync.Mutex
	n := 0
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			mu.Lock()
			n++
			mu.Unlock()
			t.Cleanup(func() { c.Close() })
		}
	}()
	return ln.Addr().(*net.TCPAddr).Port, func() int { mu.Lock(); defer mu.Unlock(); return n }
}

// In a relay's world, /connect is about this computer: it opens a session here and sends nothing
// to the relay. The world's scripts run here too (waypointmu 25 5.3): /def defines a macro on this
// computer, and what is left to send goes to the relay.
func TestTypedInARelayWorld(t *testing.T) {
	a, f, id := relayApp(t)
	port, accepted := localGame(t)

	if err := a.Input(id, "/connect 127.0.0.1 "+strconv.Itoa(port)); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "a local connection", func() bool { return accepted() == 1 })
	e, _ := a.engine()
	ss, _ := e.Sessions()
	if len(ss) != 1 || ss[0].Port != port || ss[0].Via != "direct" {
		t.Fatalf("local sessions %+v", ss)
	}

	if err := a.Input(id, "/def hello = /send waves"); err != nil {
		t.Fatal(err)
	}
	if err := a.Input(id, "look"); err != nil {
		t.Fatal(err)
	}
	if err := a.Input(id, "/hello"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the relay got the world's input", func() bool { sent, _ := f.got(); return len(sent) == 2 })
	sent, connects := f.got()
	if sent[0] != "look" || sent[1] != "waves" || len(connects) != 0 {
		t.Fatalf("relay got %q, connects %+v", sent, connects)
	}

	// /connect -r opens it on the relay; nothing here
	if err := a.Input(id, "/connect -r Nexus mud.example 23"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the relay asked to connect", func() bool { _, c := f.got(); return len(c) == 1 })
	if _, c := f.got(); c[0].Host != "mud.example" || c[0].Port != 23 {
		t.Fatalf("relay connect %+v", c[0])
	}
	if accepted() != 1 {
		t.Fatal("-r connected here too")
	}
	if st := e.ConnectSettings(); st.LastRelay == "" {
		waitUntil(t, "the last relay recorded", func() bool { return e.ConnectSettings().LastRelay != "" })
	}
	if sent, _ := f.got(); len(sent) != 2 {
		t.Fatalf("the relay got typed lines for /connect: %q", sent)
	}
}

// Reconnect on a relay too old for ext.head's session feature says so.
func TestReconnectOnAnOldRelay(t *testing.T) {
	a, _, id := relayApp(t)
	_, err := a.Reconnect(id)
	if err == nil || !strings.Contains(err.Error(), "too old to reconnect") {
		t.Fatalf("err %v", err)
	}
}

// In a relay's world the player's own /package, /extensions and /scripts lines act on this
// computer (waypointmu 25 5.3) and nothing goes to the relay; the same lines from a pane, a link or
// a layout (Input) are refused.
func TestPackageCommandsInARelayWorld(t *testing.T) {
	a, f, id := relayApp(t)
	e, _ := a.engine()
	developer := func() bool { on, _ := e.DeveloperMode(); return on }
	send := func(f func(string, string) error, l string) {
		t.Helper()
		if err := f(id, l); err != nil {
			t.Fatal(err)
		}
		if err := e.Do(func() {}); err != nil {
			t.Fatal(err)
		}
	}
	for _, l := range []string{"/package developer on", "/pkg yes", "/package grant x fs:read:/profile/y",
		"/package install x", "/mudletrepo install x", "/@package developer on"} {
		send(a.Input, l)
	}
	if developer() || len(e.PendingPackageConsents()) != 0 {
		t.Fatal("a line that is not the player's got somewhere")
	}
	send(a.InputTyped, "/package developer on")
	waitUntil(t, "the question", func() bool { return len(e.PendingPackageConsents()) == 1 })
	// the window answers its questions with a dialog; a typed "yes" is let through to the commands too
	send(a.InputTyped, "/package yes")
	if !developer() {
		if err := e.AnswerPackageConsent(e.PendingPackageConsents()[0].ID, true); err != nil {
			t.Fatal(err)
		}
	}
	waitUntil(t, "developer mode here", developer)
	send(a.InputTyped, "/@package developer off")
	waitUntil(t, "developer mode off", func() bool { return !developer() })
	send(a.InputTyped, "/@package developer on")
	waitUntil(t, "asked again", func() bool { return len(e.PendingPackageConsents()) == 1 })
	if err := e.AnswerPackageConsent(e.PendingPackageConsents()[0].ID, false); err != nil {
		t.Fatal(err)
	}

	var zipped bytes.Buffer
	zw := zip.NewWriter(&zipped)
	for n, body := range map[string]string{"config.lua": "mpackage = 'mine'\nversion = '1'", "mine.xml": `<?xml version="1.0"?>
<!DOCTYPE MudletPackage><MudletPackage version="1.001"></MudletPackage>`} {
		w, _ := zw.Create(n)
		_, _ = w.Write([]byte(body))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(t.TempDir(), "mine.mpackage")
	if err := os.WriteFile(file, zipped.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	send(a.InputTyped, "/package install "+file)
	waitUntil(t, "the install question", func() bool { return len(e.PendingPackageConsents()) == 1 })
	if err := e.AnswerPackageConsent(e.PendingPackageConsents()[0].ID, true); err != nil {
		t.Fatal(err)
	}
	world := a.packageWorld(id)
	waitUntil(t, "installed on this computer", func() bool { return len(e.PackageList(world)) == 1 })
	if sent, _ := f.got(); len(sent) != 0 {
		t.Fatalf("the relay got %q", sent)
	}
}
