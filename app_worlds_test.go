// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"bufio"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/itsnotyoutoday/waypointmu-client/internal/attach"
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

// cairnLibs makes the engines the test starts boot as the app does: cairn-tf's entry point (the
// pinned copy in testdata/libs) loads tf-lib (a stand-in stdlib.tf with tf-lib's /addworld macro),
// then cairn-worlds.tf, whose /addworld and /listworlds open the World manager when typed.
func cairnLibs(t *testing.T) {
	t.Helper()
	libs, err := filepath.Abs("testdata/libs")
	if err != nil {
		t.Fatal(err)
	}
	tflib := t.TempDir()
	if err := os.WriteFile(filepath.Join(tflib, "stdlib.tf"), []byte("/def -i addworld = /echo stdlib addworld\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("WPMU_SCRIPTLIBS", libs)
	t.Setenv("TFLIBDIR", tflib)
}

// In a tab attached from a relay, /addworld with no arguments and /listworlds (alone or -g) open
// this window's World manager (on a new world, and on the list): the line runs here as a typed
// line. Nothing goes to the relay. With arguments they are TinyFugue's commands, run here too
// (client-level commands).
func TestWorldCommandsInARelayWorld(t *testing.T) {
	cairnLibs(t)
	var d dialogEvents
	a, f, id := relayAppEmit(t, d.emit)
	e, _ := a.engine()
	waitUntil(t, "cairn-tf's /listworlds", func() bool {
		e.Exec("", `/set cw=$[ismacro("listworlds") > 0]`)
		return e.Var("cw") == "1"
	})
	if err := a.Input(id, "/addworld"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the add-world dialog", func() bool { return len(d.list()) == 1 })
	if err := a.Input(id, "/listworlds -g"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the world manager", func() bool { return len(d.list()) == 2 })
	if err := a.Input(id, "/listworlds"); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "the world manager (typed /listworlds)", func() bool { return len(d.list()) == 3 })
	if got := d.list(); got[0] != "worlds-add" || got[1] != "worlds" || got[2] != "worlds" {
		t.Fatalf("dialogs %q", got)
	}
	if err := a.Input(id, "/addworld -Ttiny mygame mud.example 4201"); err != nil {
		t.Fatal(err)
	}
	if err := a.Input(id, "/listworlds -s"); err != nil {
		t.Fatal(err)
	}
	if v := e.Var("nonexistent"); v != "" { // a round trip through the loop: the lines above ran
		t.Fatal(v)
	}
	if got := d.list(); len(got) != 3 {
		t.Fatalf("TF's forms opened a dialog: %q", got)
	}
	e.Exec("", `/set ok=$[world_info("mygame", "host")]`)
	if e.Var("ok") != "mud.example" {
		t.Fatalf("/addworld with arguments did not define mygame: %q", e.Var("ok"))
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

// Renaming a connected saved world in the World manager renames it live: the connection stays, the
// tab's session goes by the new name, the TF type is kept in worlds.tf; a name another world has
// is refused before anything changes.
func TestSaveWorldRenamesConnectedWorld(t *testing.T) {
	a, _, _ := relayApp(t)
	cfg, _ := a.config()
	e, _ := a.engine()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	got := make(chan string, 8)
	go func() {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		c.Write([]byte("hello\r\n"))
		sc := bufio.NewScanner(c)
		for sc.Scan() {
			got <- strings.TrimRight(sc.Text(), "\r")
		}
	}()
	port := ln.Addr().(*net.TCPAddr).Port
	w, err := cfg.SaveWorld(config.World{Name: "Old Game", Type: "tiny.mush", Host: "127.0.0.1", Port: port, TLSVerify: "strict", Encoding: "utf-8", Via: "direct"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := cfg.SaveWorld(config.World{Name: "Taken", Host: "127.0.0.1", Port: 1, TLSVerify: "strict", Encoding: "utf-8", Via: "direct"}); err != nil {
		t.Fatal(err)
	}
	info, err := a.Connect(ConnectTarget{WorldID: w.ID})
	if err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "connected", func() bool {
		ss, _ := e.Sessions()
		return len(ss) == 1 && ss[0].State == "connected"
	})
	w.Name = "Taken"
	if _, err := a.SaveWorld(w); err == nil {
		t.Fatal("a taken name was accepted")
	}
	w.Name = "New Game"
	saved, err := a.SaveWorld(w)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Type != "tiny.mush" {
		t.Fatalf("type %q", saved.Type)
	}
	ss, _ := e.Sessions()
	if len(ss) != 1 || ss[0].ID != "New_Game" || ss[0].ID == info.ID || ss[0].State != "connected" || ss[0].WorldID != w.ID {
		t.Fatalf("sessions after the rename %+v (was %s)", ss, info.ID)
	}
	if !e.Send("New_Game", "look") {
		t.Fatal("send after the rename")
	}
	select {
	case l := <-got:
		if l != "look" {
			t.Fatalf("game got %q", l)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the game got nothing after the rename")
	}
	if tw, err := cfg.TFWorld(w.ID); err != nil || tw.Name != "New_Game" || tw.Type != "tiny.mush" {
		t.Fatalf("worlds.tf record %+v %v", tw, err)
	}
}

// A local shortcut to a relay world follows the world's rename on the relay; other worlds stay.
func TestRelayShortcutFollowsRename(t *testing.T) {
	a, _, _ := relayApp(t)
	cfg, _ := a.config()
	sc, err := cfg.SaveWorld(config.World{Name: "Trek shortcut", Host: "trek.example", Port: 1701, Via: "sq1", RelayWorld: "trek"})
	if err != nil {
		t.Fatal(err)
	}
	other, err := cfg.SaveWorld(config.World{Name: "Trek elsewhere", Host: "trek.example", Port: 1701, Via: "sq2", RelayWorld: "trek"})
	if err != nil {
		t.Fatal(err)
	}
	a.relayWorldRenamed(attach.RelayWorldRenamed{Relay: "sq1", From: "Trek", To: "voyager"})
	if w, _ := cfg.World(sc.ID); w.RelayWorld != "voyager" || w.Name != "Trek shortcut" {
		t.Fatalf("shortcut %+v", w)
	}
	if w, _ := cfg.World(other.ID); w.RelayWorld != "trek" {
		t.Fatalf("another relay's shortcut changed: %+v", w)
	}
}
