// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/waypointmu/waypointmu/front/gui"
	"github.com/waypointmu/waypointmu/front/remote"
	"github.com/waypointmu/waypointmu/head/control"
	"github.com/waypointmu/waypointmu/swp/wire"

	"github.com/waypointmu/waypointmu-client/internal/attach"
)

// The routing table says where /assume, /release, /listsockets, /listworlds, /fg and /connect go in
// a relay tab and in the console.
func TestCommandRouteTable(t *testing.T) {
	want := map[string][2]cmdDest{ // relay tab, console
		"connect":     {destHere, destHere},
		"listworlds":  {destHere, destHere},
		"listsockets": {destHere, destHere},
		"fg":          {destHere, destHere},
		"assume":      {destControl, destNoRelay},
		"release":     {destControl, destNoRelay},
	}
	for cmd, w := range want {
		if got := commandRoute(cmd, true); got != w[0] {
			t.Errorf("/%s in a relay tab: %v, want %v", cmd, got, w[0])
		}
		if got := commandRoute(cmd, false); got != w[1] {
			t.Errorf("/%s in the console: %v, want %v", cmd, got, w[1])
		}
	}
	if len(routeTable) != len(want) {
		t.Errorf("the table has %d rows, the test %d", len(routeTable), len(want))
	}
	// a command the table does not name follows the engine's own rule
	for _, c := range []string{"quit", "def", "send", "help"} {
		if got, rt := commandRoute(c, true), remote.RouteTyped("/"+c); (got == destHere) != (rt == remote.Here) {
			t.Errorf("/%s: %v against RouteTyped %v", c, got, rt)
		}
	}
	// the commands RouteTyped names as client-level agree with the table
	for _, c := range []string{"connect", "listworlds"} {
		if remote.RouteTyped("/"+c) != remote.Here {
			t.Errorf("/%s: waypointmu now sends it to the relay", c)
		}
	}
}

// What is typed in a relay tab lands where the table says: /assume and /release act on the tab's
// control (answered in the tab), a script's or a button's is refused, in the console they are a local
// error; /listsockets, /fg and /listworlds run on this computer; game input reaches the relay.
func TestRoutedInARelayTab(t *testing.T) {
	a, f, id := relayAppWith(t, func(string, any) {}, withControlLock)
	var mu sync.Mutex
	var shown []string
	a.emitHook = func(name string, p any) {
		if ls, ok := p.(gui.Lines); ok && name == "lines" {
			mu.Lock()
			for _, l := range ls {
				shown = append(shown, l.Text())
			}
			mu.Unlock()
		}
	}
	saw := func(want string) bool {
		mu.Lock()
		defer mu.Unlock()
		for _, l := range shown {
			if strings.Contains(l, want) {
				return true
			}
		}
		return false
	}
	// a line the player typed takes control, and says so in the tab; /release gives it back
	if err := a.InputTyped(id, "/assume"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "assume answered in the tab", func() bool { return saw("% You now control this session") })
	if v, err := a.ControlState(id); err != nil || v.Who != attach.WhoYou || v.Level != attach.LevelController {
		t.Fatalf("state %+v %v", v, err)
	}
	if err := a.InputTyped(id, "  /release"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "release answered in the tab", func() bool { return saw("% You released control") })
	if v, _ := a.ControlState(id); v.Who != attach.WhoRelay {
		t.Fatalf("state after release %+v", v)
	}
	// a release by one that holds nothing is the relay's refusal as a line, not an error
	if err := a.InputTyped(id, "/release"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "refusal in the tab", func() bool { return saw("% /release: ") })
	// not from a script or a button, and no name here
	for _, c := range []string{"/assume", "/release"} {
		if err := a.Input(id, c); err == nil || !strings.Contains(err.Error(), "only the player") {
			t.Fatalf("untyped %q: %v", c, err)
		}
	}
	if err := a.InputTyped(id, "/release Rock"); err == nil || !strings.Contains(err.Error(), "takes no name") {
		t.Fatalf("with a name: %v", err)
	}
	// /assume takes a session name: one nobody has is a line in the tab, not control taken
	if err := a.InputTyped(id, "/assume nobody-here"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "unknown name answered in the tab", func() bool { return saw("% /assume: no session on a relay is named") })
	// the console has no session: a local error, nothing sent
	for _, c := range []string{"/assume", "/release"} {
		if err := a.Input("", c); err == nil || !strings.Contains(err.Error(), "relay tab") {
			t.Fatalf("console %q: %v", c, err)
		}
	}
	for _, c := range []string{"/listsockets", "/fg", "/listworlds", "look"} {
		if err := a.InputTyped(id, c); err != nil {
			t.Fatal(err)
		}
	}
	waitUntil(t, "the relay got the game input", func() bool { sent, _ := f.got(); return len(sent) >= 1 })
	time.Sleep(200 * time.Millisecond)
	if sent, _ := f.got(); len(sent) != 1 || sent[0] != "look" {
		t.Fatalf("relay got %q", sent)
	}
}

// A relay that has no control lock answers /assume with a line in the tab and changes nothing.
func TestAssumeOnARelayWithoutControl(t *testing.T) {
	a, f, id := relayApp(t)
	var mu sync.Mutex
	var shown []string
	a.emitHook = func(name string, p any) {
		if ls, ok := p.(gui.Lines); ok && name == "lines" {
			mu.Lock()
			for _, l := range ls {
				shown = append(shown, l.Text())
			}
			mu.Unlock()
		}
	}
	if err := a.InputTyped(id, "/assume"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the refusal", func() bool {
		mu.Lock()
		defer mu.Unlock()
		for _, l := range shown {
			if strings.Contains(l, "older than control sharing") {
				return true
			}
		}
		return false
	})
	if sent, _ := f.got(); len(sent) != 0 {
		t.Fatalf("sent %q", sent)
	}
	if v, err := a.ControlState(id); err != nil || v.Supported {
		t.Fatalf("view %+v %v", v, err)
	}
	if _, err := a.ControlState(""); err == nil {
		t.Fatal("a local session has no relay control")
	}
}

// ctlBackend is the fake relay's side of control.
type ctlBackend struct{}

func (ctlBackend) Controller(string) string                           { return "" }
func (ctlBackend) Request(string, control.Head, control.Reason) error { return nil }
func (ctlBackend) Take(string, control.Head, control.Reason) error    { return nil }
func (ctlBackend) Release(string, control.Head, control.Reason) error { return nil }

// withControlLock makes the fake relay serve the control lock for its one session.
func withControlLock(f *fakeRelay, _ *wire.ServerConfig) {
	f.srv.Sessions = func() []string { return []string{"s1"} }
	f.srv.Locks = control.New(ctlBackend{})
}
