// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"encoding/json"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
	"github.com/itsnotyoutoday/waypointmu/devtools"
	"github.com/itsnotyoutoday/waypointmu/front/gui"
)

// dtGame is a game that offers GMCP, sends a GMCP message once the client agrees, then text.
func dtGame(t *testing.T) int {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	go func() {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		const iac, will, do, sb, se, gmcp = 255, 251, 253, 250, 240, 201
		_, _ = c.Write([]byte{iac, will, gmcp})
		buf := make([]byte, 512)
		var got []byte
		_ = c.SetReadDeadline(time.Now().Add(5 * time.Second))
		for !strings.Contains(string(got), string([]byte{iac, do, gmcp})) {
			n, err := c.Read(buf)
			if err != nil {
				return
			}
			got = append(got, buf[:n]...)
		}
		_ = c.SetReadDeadline(time.Time{})
		msg := append([]byte{iac, sb, gmcp}, []byte(`Room.Info {"num":1701,"name":"Bridge"}`)...)
		_, _ = c.Write(append(msg, iac, se))
		_, _ = c.Write([]byte("Welcome to the DevTools test game.\r\n"))
		for {
			if _, err := c.Read(buf); err != nil {
				return
			}
		}
	}()
	return ln.Addr().(*net.TCPAddr).Port
}

// The App's DevTools methods, as the window calls them, on a real engine with a real connection:
// the snapshot and the "devtools" event batches carry the telnet frames (negotiation, GMCP, text),
// the Console's evaluations in TF, Lua and JS, and the events, and all of it survives the JSON
// Wails sends the window. This is the path the GUI's panel reads; an earlier check only used a mock.
func TestAppDevToolsRealSession(t *testing.T) {
	var mu sync.Mutex
	var batches [][]devtools.Msg
	a := &App{emitHook: func(name string, payload any) {
		if name != "devtools" {
			return
		}
		// what the window gets: Wails sends the payload as JSON
		b, err := json.Marshal(payload)
		if err != nil {
			t.Errorf("the devtools event does not marshal: %v", err)
			return
		}
		var batch []devtools.Msg
		if err := json.Unmarshal(b, &batch); err != nil {
			t.Errorf("the devtools event is not a batch: %v (%s)", err, b)
			return
		}
		mu.Lock()
		batches = append(batches, batch)
		mu.Unlock()
	}}

	// before the engine starts, attach fails with an error (the panel shows it)
	if _, err := a.DevToolsAttach(); err == nil {
		t.Fatal("attach without an engine: no error")
	}

	e, err := engine.New(engine.Options{Emit: gui.EmitFunc(func(string, any) {}), Version: "test", Home: t.TempDir(), DataDir: t.TempDir(), NoRC: true})
	if err != nil {
		t.Fatal(err)
	}
	e.Start()
	t.Cleanup(e.Close)
	a.mu.Lock()
	a.eng = e
	a.mu.Unlock()

	snap, err := a.DevToolsAttach()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := json.Marshal(snap); err != nil {
		t.Fatalf("the snapshot does not marshal: %v", err)
	}
	if snap.Recording {
		t.Error(`the snapshot says "Record always" is on; it was never turned on`)
	}
	if strings.Join(snap.Langs, ",") == "" {
		t.Error("the snapshot lists no Console languages")
	}
	t.Cleanup(a.DevToolsDetach)

	info, err := e.Connect(engine.WorldSpec{Name: "dtgame", Host: "127.0.0.1", Port: dtGame(t)})
	if err != nil {
		t.Fatal(err)
	}
	world := info.ID

	all := func() []devtools.Msg {
		mu.Lock()
		defer mu.Unlock()
		var out []devtools.Msg
		for _, b := range batches {
			out = append(out, b...)
		}
		return out
	}
	waitFor := func(what string, ok func(devtools.Msg) bool) {
		t.Helper()
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			for _, m := range all() {
				if ok(m) {
					return
				}
			}
			time.Sleep(20 * time.Millisecond)
		}
		for _, m := range all() {
			b, _ := json.Marshal(m)
			t.Logf("%s", b)
		}
		t.Fatalf("no %s in the devtools batches; got %d messages", what, len(all()))
	}
	waitFor("text frame", func(m devtools.Msg) bool {
		return m.Net != nil && m.Net.Session == world && m.Net.Dir == "in" && strings.Contains(m.Net.Text, "DevTools test game")
	})
	waitFor("GMCP frame", func(m devtools.Msg) bool {
		return m.Net != nil && m.Net.Kind == "sb" && m.Net.Proto == "gmcp" && m.Net.Name == "Room.Info"
	})
	waitFor("IAC negotiation", func(m devtools.Msg) bool { return m.Net != nil && m.Net.Kind == "neg" })
	waitFor("event", func(m devtools.Msg) bool { return m.Event != nil && m.Event.Session == world })

	if ws := a.DevToolsWorlds(); len(ws) == 0 || ws[0] != world {
		t.Errorf("worlds %q, want %q first", ws, world)
	}
	for _, c := range []struct{ lang, code, want string }{
		{"tf", "=6*7", "42"},
		{"lua", "return 1+1", "2"},
		{"js", "1+1", "2"},
	} {
		r := a.DevToolsEval(c.lang, world, c.code)
		if c.lang == "js" && r.Error != nil && strings.Contains(r.Error.Message, "unknown language") {
			continue // a build without JavaScript
		}
		if r.Error != nil || len(r.Values) == 0 || r.Values[0].Text != c.want {
			t.Errorf("%s %q: %+v", c.lang, c.code, r)
			continue
		}
		if _, err := json.Marshal(r); err != nil {
			t.Errorf("the %s result does not marshal: %v", c.lang, err)
		}
		waitFor(c.lang+" evaluation in the Console", func(m devtools.Msg) bool {
			return m.Log != nil && m.Log.Result != nil && m.Log.Result.Lang == c.lang && m.Log.Result.Code == c.code
		})
	}

	// a second view (the panel re-opened) sees it all in the snapshot
	a.DevToolsDetach()
	snap, err = a.DevToolsAttach()
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Net) == 0 || len(snap.Logs) < 2 || len(snap.Events) == 0 {
		t.Errorf("snapshot: %d frames, %d logs, %d events", len(snap.Net), len(snap.Logs), len(snap.Events))
	}
	b, err := json.Marshal(snap)
	if err != nil {
		t.Fatal(err)
	}
	var back devtools.Snapshot
	if err := json.Unmarshal(b, &back); err != nil || len(back.Net) != len(snap.Net) {
		t.Errorf("the snapshot does not survive JSON: %v", err)
	}

	// "Record always" is reported as set, not as "a view is attached"
	a.DevToolsSetRecording(true)
	waitFor("state message", func(m devtools.Msg) bool { return m.T == "state" && m.Recording != nil && *m.Recording })
	a.DevToolsSetRecording(false)
	waitFor("state message off", func(m devtools.Msg) bool { return m.T == "state" && m.Recording != nil && !*m.Recording })
}
