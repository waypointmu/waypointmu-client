// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"strconv"
	"strings"
	"testing"

	"github.com/waypointmu/waypointmu/app/config"

	"github.com/waypointmu/waypointmu-client/internal/attach"
)

// Save as world on a relay tab: a local world from the session's name, host, port and tls, routed
// through that relay, no relay world, and the tab linked to it (localWorldId).
func TestSaveRelayTabAsWorld(t *testing.T) {
	a, _, id := relayApp(t)
	relay, _, _ := attach.Split(id)
	if err := a.SetSessionWorld(id, ""); err != nil {
		t.Fatal(err)
	}
	ws, _ := a.ListWorlds()
	if len(ws) != 1 {
		t.Fatalf("worlds %+v", ws)
	}
	w := ws[0]
	if w.Name != "Hub" || w.Host != "hub.example" || w.Port != 4000 || w.Via != relay || w.RelayWorld != "" {
		t.Fatalf("saved %+v", w)
	}
	if got := a.RelaySessionWorlds()[id]; got != w.ID {
		t.Fatalf("link %q, want %q", got, w.ID)
	}
	// the window's own flow: it saves the world, then ties the tab
	cfg, _ := a.config()
	other, err := cfg.SaveWorld(config.World{Name: "Hub2", Host: "hub.example", Port: 4000, Via: "direct"})
	if err != nil {
		t.Fatal(err)
	}
	if err := a.SetSessionWorld(id, other.ID); err != nil {
		t.Fatal(err)
	}
	got, _ := cfg.World(other.ID)
	if got.Via != relay || a.RelaySessionWorlds()[id] != other.ID {
		t.Fatalf("tied %+v", got)
	}
	if err := a.SetSessionWorld(id, "nope"); err == nil {
		t.Fatal("an unknown world was tied")
	}
}

// Renaming a relay tab renames its linked local world; unlinked it needs the relay's world book.
func TestRenameRelayTab(t *testing.T) {
	a, _, id := relayApp(t)
	err := a.RenameSession(id, "Cave")
	if err == nil || !strings.Contains(err.Error(), "Save as world") {
		t.Fatalf("unlinked: %v", err)
	}
	if err := a.SetSessionWorld(id, ""); err != nil {
		t.Fatal(err)
	}
	if err := a.RenameSession(id, "Cave"); err != nil {
		t.Fatal(err)
	}
	ws, _ := a.ListWorlds()
	if len(ws) != 1 || ws[0].Name != "Cave" {
		t.Fatalf("worlds %+v", ws)
	}
	if err := a.RenameSession(id, "  "); err == nil {
		t.Fatal("an empty name was accepted")
	}
}

// Connecting a saved world that goes through a relay (auto-reconnect, start-up autoconnect) attaches
// to the session the relay holds of it; only a world with none live makes a new connection.
func TestConnectAttachesToAHeldSession(t *testing.T) {
	a, f, id := relayApp(t)
	relay, _, _ := attach.Split(id)
	cfg, _ := a.config()
	w, err := cfg.SaveWorld(config.World{Name: "Hub", Host: "hub.example", Port: 4000, Via: relay, AutoConnect: true})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ { // twice: still the one
		in, err := a.Connect(ConnectTarget{WorldID: w.ID, Background: true})
		if err != nil {
			t.Fatal(err)
		}
		if in.ID != id {
			t.Fatalf("attached to %q, want %q", in.ID, id)
		}
	}
	if _, c := f.got(); len(c) != 0 {
		t.Fatalf("a new connection was made: %+v", c)
	}
	if a.RelaySessionWorlds()[id] != w.ID {
		t.Fatalf("not linked: %v", a.RelaySessionWorlds())
	}
	// another address: none held, so the relay connects it, and the new tab is linked
	w2, err := cfg.SaveWorld(config.World{Name: "Elsewhere", Host: "else.example", Port: 23, Via: relay})
	if err != nil {
		t.Fatal(err)
	}
	in, err := a.Connect(ConnectTarget{WorldID: w2.ID})
	if err != nil {
		t.Fatal(err)
	}
	if _, c := f.got(); len(c) != 1 || c[0].Host != "else.example" {
		t.Fatalf("connects %+v", c)
	}
	if a.RelaySessionWorlds()[in.ID] != w2.ID {
		t.Fatalf("new tab not linked: %v", a.RelaySessionWorlds())
	}
}

// A typed /connect (/world ends in /@connect) of a saved world that goes through a relay does what picking it in the
// World manager does: attach to the session the relay holds, else open it on the relay, linked to
// the saved world; a direct world stays on this computer.
func TestTypedConnectFollowsTheWorldsRelay(t *testing.T) {
	a, f, id := relayApp(t)
	relay, _, _ := attach.Split(id)
	port, accepted := localGame(t)
	cfg, _ := a.config()
	held, err := cfg.SaveWorld(config.World{Name: "Hub", Host: "hub.example", Port: 4000, Via: relay})
	if err != nil {
		t.Fatal(err)
	}
	fresh, err := cfg.SaveWorld(config.World{Name: "Elsewhere", Host: "else.example", Port: 23, Via: relay})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := cfg.SaveWorld(config.World{Name: "Home", Host: "127.0.0.1", Port: port, Via: "direct"}); err != nil {
		t.Fatal(err)
	}
	if n, rw, ok := (appRelays{a}).RouteOf("hub"); !ok || n != "Nexus" || rw != "" {
		t.Fatalf("RouteOf %q %q %v", n, rw, ok)
	}
	if _, _, ok := (appRelays{a}).RouteOf("Home"); ok {
		t.Fatal("a direct world has a route")
	}
	for _, line := range []string{"/connect Hub", "/@connect Hub"} { // /world ends in /@connect; twice: still the one
		if err := a.Input(id, line); err != nil {
			t.Fatal(err)
		}
		waitUntil(t, line+" linked", func() bool { return a.RelaySessionWorlds()[id] == held.ID })
	}
	if _, c := f.got(); len(c) != 0 {
		t.Fatalf("a new connection was made: %+v", c)
	}
	// the typed line meets the world as the engine has it defined (the app defines saved worlds at start)
	for _, l := range []string{"/addworld Elsewhere else.example 23", "/@connect Elsewhere"} {
		if err := a.Input(id, l); err != nil {
			t.Fatal(err)
		}
	}
	waitUntil(t, "opened on the relay", func() bool { _, c := f.got(); return len(c) == 1 })
	if _, c := f.got(); c[0].Host != "else.example" || c[0].Port != 23 {
		t.Fatalf("connects %+v", c)
	}
	waitUntil(t, "linked to the saved world", func() bool {
		for _, w := range a.RelaySessionWorlds() {
			if w == fresh.ID {
				return true
			}
		}
		return false
	})
	for _, l := range []string{"/addworld Home 127.0.0.1 " + strconv.Itoa(port), "/connect Home"} {
		if err := a.Input(id, l); err != nil {
			t.Fatal(err)
		}
	}
	waitUntil(t, "Home opened here", func() bool { return accepted() == 1 })
	if _, c := f.got(); len(c) != 1 {
		t.Fatalf("the relay saw Home: %+v", c)
	}
}
