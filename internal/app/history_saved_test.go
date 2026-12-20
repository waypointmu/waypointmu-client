// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"testing"

	"github.com/waypointmu/waypointmu/app/config"
)

// A relay-held world's commands are kept under the saved world at its address, so the History
// dialog of the relay tab and of a direct session of that world show one history.
func TestSavedWorldIDForHistory(t *testing.T) {
	cfg, err := config.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	trek, err := cfg.SaveWorld(config.World{Name: "trek", Host: "startrekkin.net", Port: 1701})
	if err != nil {
		t.Fatal(err)
	}
	a, _ := cfg.SaveWorld(config.World{Name: "a", Host: "shared.example", Port: 4000})
	_, _ = cfg.SaveWorld(config.World{Name: "b", Host: "shared.example", Port: 4000})
	f := savedWorldID(cfg)
	if got := f("trek @home", "StarTrekkin.net", 1701); got != trek.ID {
		t.Fatalf("by address: %q", got)
	}
	if got := f("a @home", "shared.example", 4000); got != a.ID {
		t.Fatalf("by name when the address is shared: %q", got)
	}
	if got := f("zzz", "shared.example", 4000); got != "" {
		t.Fatalf("ambiguous address must not guess: %q", got)
	}
	if got := f("x", "nowhere.example", 1); got != "" {
		t.Fatalf("unsaved: %q", got)
	}
}

func TestHistoryOfAnUnlistedRelaySessionSaysSo(t *testing.T) {
	a := &App{}
	if _, err := a.historyRef("@home/gone"); err == nil {
		t.Fatal("an unlisted relay session must be an error, not an empty history")
	}
}
