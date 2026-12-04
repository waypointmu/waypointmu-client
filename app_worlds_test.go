// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/itsnotyoutoday/waypointmu-client/internal/config"
)

// dialogEvents records the "dialog" events the engine emits.
type dialogEvents struct {
	mu    sync.Mutex
	names []string
}

func (d *dialogEvents) emit(name string, data any) {
	if name != "dialog" {
		return
	}
	b, _ := json.Marshal(data)
	var v struct{ Name string }
	_ = json.Unmarshal(b, &v)
	d.mu.Lock()
	d.names = append(d.names, v.Name)
	d.mu.Unlock()
}

func (d *dialogEvents) list() []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]string(nil), d.names...)
}

// In a tab attached from a relay, /addworld with no arguments and /listworlds -g open this window's
// World manager (on a new world, and on the list); nothing goes to the relay. With arguments they
// are TinyFugue's commands, run here too (client-level commands).
func TestWorldCommandsInARelayWorld(t *testing.T) {
	var d dialogEvents
	a, f, id := relayAppEmit(t, d.emit)
	if err := a.Input(id, "/addworld"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the add-world dialog", func() bool { return len(d.list()) == 1 })
	if err := a.Input(id, "/listworlds -g"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the world manager", func() bool { return len(d.list()) == 2 })
	if got := d.list(); got[0] != "worlds-add" || got[1] != "worlds" {
		t.Fatalf("dialogs %q", got)
	}
	if err := a.Input(id, "/addworld -Ttiny mygame mud.example 4201"); err != nil {
		t.Fatal(err)
	}
	if err := a.Input(id, "/listworlds"); err != nil {
		t.Fatal(err)
	}
	e, _ := a.engine()
	if v := e.Var("nonexistent"); v != "" { // a round trip through the loop: the lines above ran
		t.Fatal(v)
	}
	if got := d.list(); len(got) != 2 {
		t.Fatalf("TF's forms opened a dialog: %q", got)
	}
	if sent, connects := f.got(); len(sent) != 0 || len(connects) != 0 {
		t.Fatalf("the relay got %q %+v", sent, connects)
	}
}

// The World manager's "Save to <world file>": offered only when WORLDFILE is not the world list's
// own worlds.tf; it writes the world's /saveworld line and keeps the rest of the file.
func TestSaveWorldToWorldFile(t *testing.T) {
	a, _, _ := relayApp(t)
	e, _ := a.engine()
	cfg, _ := a.config()

	e.Exec("", "/def -i WORLDFILE="+filepath.ToSlash(cfg.WorldFilePath()))
	if info, err := a.WorldFile(); err != nil || !info.Shared || info.Name != "worlds.tf" {
		t.Fatalf("shared world file %+v %v", info, err)
	}

	tiny := filepath.Join(t.TempDir(), "tiny.world")
	before := ";;; my worlds\n/test addworld(\"other\", \"\", \"other.example\", \"23\")\n/addworld -Ttiny old old.example 4000\n/set x=1\n"
	if err := os.WriteFile(tiny, []byte(before), 0o600); err != nil {
		t.Fatal(err)
	}
	e.Exec("", "/def -i WORLDFILE="+filepath.ToSlash(tiny))
	info, err := a.WorldFile()
	if err != nil || info.Shared || info.Path != tiny || info.Name != "tiny.world" {
		t.Fatalf("world file %+v %v", info, err)
	}

	w, err := cfg.SaveWorld(config.World{Name: "New Game", Host: "new.example", Port: 4201, TLS: true,
		Login: &config.Login{Template: "connect {name} {password}", CharName: "alice"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := a.SetWorldPassword(w.ID, "secret"); err != nil {
		t.Fatal(err)
	}
	// a rename from "old": its line is replaced, everything else stays
	path, err := a.SaveWorldToWorldFile(w.ID, "old")
	if err != nil || path != tiny {
		t.Fatalf("save %q %v", path, err)
	}
	b, _ := os.ReadFile(tiny)
	want := ";;; my worlds\n/test addworld(\"other\", \"\", \"other.example\", \"23\")\n" +
		"/test addworld(\"New_Game\", \"\", \"new.example\", \"4201\", \"alice\", \"\", \"\", \"x\")\n/set x=1\n"
	if string(b) != want {
		t.Fatalf("world file:\n%s\nwant:\n%s", b, want)
	}
	if strings.Contains(string(b), "secret") {
		t.Fatal("the password was written")
	}

	// saved again: the same line is replaced, not added
	if _, err := a.SaveWorldToWorldFile(w.ID, ""); err != nil {
		t.Fatal(err)
	}
	if b2, _ := os.ReadFile(tiny); string(b2) != want {
		t.Fatalf("second save:\n%s", b2)
	}

	e.Exec("", "/restrict file")
	if _, err := a.SaveWorldToWorldFile(w.ID, ""); err == nil || !strings.Contains(err.Error(), "restricted") {
		t.Fatalf("restricted save: %v", err)
	}
}
