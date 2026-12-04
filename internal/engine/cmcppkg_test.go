// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/itsnotyoutoday/waypointmu/gmcp"
)

// newCmcpPkgEngine is newPrefsEngine whose data folder has had cmcp-0.2's migration already, so
// cmcp-0.2 is active only where the test activates it; installed puts a copy in $WPMU_SCRIPTLIBS.
func newCmcpPkgEngine(t *testing.T, installed bool) (*Engine, *recorder, string) {
	t.Helper()
	if installed {
		fakeLibs(t)
	} else {
		t.Setenv("WPMU_SCRIPTLIBS", t.TempDir())
	}
	t.Setenv("TFLIBDIR", "")
	data := t.TempDir()
	mark := filepath.Join(data, "packages", "cmcp-0.2.migrated")
	if err := os.MkdirAll(filepath.Dir(mark), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(mark, []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	r := &recorder{}
	e, err := New(Options{Emit: r, Version: "test", Home: t.TempDir(), DataDir: data, NoRC: true})
	if err != nil {
		t.Fatal(err)
	}
	e.Start()
	t.Cleanup(e.Close)
	g := newFakeGame(t)
	if _, err := e.Connect(WorldSpec{ID: "w1", Name: "game", Host: "127.0.0.1", Port: g.port()}); err != nil {
		t.Fatal(err)
	}
	eventually(t, r, "greeting", func() bool { return r.has("game|game|Welcome") })
	return e, r, data
}

// gate turns GMCP on for the session (as the game's WILL GMCP would) and reports whether
// Core.Supports carries "Cobra 2".
func gate(e *Engine, on bool) (declared bool) {
	_ = e.Do(func() {
		s := e.sessions["game"]
		if on && !e.gm.Enabled(s.id()) {
			e.gmcpOption(s, true)
		}
		declared = slices.Contains(e.gm.Supports(s.id()), gmcp.CobraGate)
	})
	return declared
}

// Installed but not active: the game sees a plain client. Activated while connected, the world
// declares CMCP at once; deactivated, it withdraws.
func TestCmcpGateFollowsThePackage(t *testing.T) {
	e, r, _ := newCmcpPkgEngine(t, true)
	if gate(e, true) {
		t.Fatal("Cobra 2 declared before cmcp-0.2 was activated")
	}
	e.Head().SendLine("game", "/package -e cmcp-0.2")
	eventually(t, r, "activated", func() bool { return r.has("cmcp-0.2 is active in game") })
	if !gate(e, false) {
		t.Fatal("activation did not declare CMCP")
	}
	e.Head().SendLine("game", "/package -d cmcp-0.2")
	eventually(t, r, "deactivated", func() bool { return r.has("cmcp-0.2 is off in game") })
	if gate(e, false) {
		t.Fatal("deactivation did not withdraw CMCP")
	}
}

// Not installed: no CMCP, no offer; a CobraMUSH world gets the hint once.
func TestCmcpHintOnce(t *testing.T) {
	e, r, data := newCmcpPkgEngine(t, false)
	got := withLibOffers(t, func(string) string { return "declined" })
	if gate(e, true) {
		t.Fatal("Cobra 2 declared without cmcp-0.2")
	}
	e.Head().SendLine("game", "/gametype cobramush")
	const hint = "game may support CMCP (graphical screens). /package install cmcp-0.2 enables it"
	eventually(t, r, "the hint", func() bool { return r.has(hint) })
	e.Head().SendLine("game", "/gametype auto")
	e.Head().SendLine("game", "/gametype cobramush")
	e.Head().SendLine("game", "/echo marker")
	eventually(t, r, "marker", func() bool { return r.has("marker") })
	n := 0
	r.mu.Lock()
	for _, l := range r.text {
		n += strings.Count(l, hint)
	}
	r.mu.Unlock()
	if n != 1 || got.list() != "" {
		t.Fatalf("hint %d times, offered %q", n, got.list())
	}
	if b, _ := os.ReadFile(filepath.Join(data, "packages", "hints.json")); !strings.Contains(string(b), `"game"`) {
		t.Errorf("hints.json: %s", b)
	}
}

// A user who had cmcp-0.2 installed keeps it: a fresh data folder with it installed gets its
// "all worlds" activation at the first start.
func TestCmcpMigrationKeepsInstalled(t *testing.T) {
	fakeLibs(t)
	e, _, data := newPrefsEngine(t)
	if !gate(e, true) {
		t.Fatal("an installed cmcp-0.2 stopped declaring CMCP")
	}
	if _, err := os.Stat(filepath.Join(data, "packages", "cmcp-0.2.migrated")); err != nil {
		t.Fatal(err)
	}
}
