// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// The snap regions and the player's named layouts together, through the real engine and the real
// waypoint-favlayouts package: what the widget container keeps is saved, survives a restart, and
// comes back from the Recent menu and from a world's Use Layout. Skipped when the package's folder
// (waypointmu-libs beside this repository, or $FAVLAYOUTS_DIR) is not there.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/waypointmu/waypointmu/ui/wm"
)

// A game's widget and two packages' across the top, left and right, sized, two of them tabbed.
const arrangedBridge = `{"v":1,"mode":"snap","locked":false,"input":"text","floats":{},"closed":[],"collapsed":["win:chat"],
 "look":{"gp:ship/status":{"text":15}},"migrated":["gp:ship/status"],
 "root":{"kind":"split","dir":"row","sizes":[0.17,0.52,0.31],"kids":[
  {"kind":"region","id":"left","name":"Left","tabs":["win:chat"],"active":"win:chat"},
  {"kind":"split","dir":"col","sizes":[0.28,0.72],"kids":[
   {"kind":"region","id":"top","name":"Top","tabs":["win:map"],"active":"win:map"},{"kind":"text"}]},
  {"kind":"region","id":"right-top","name":"Right top","tabs":["gp:ship/status","win:vitals"],"active":"win:vitals"}]}}`

const arrangedOther = `{"v":1,"mode":"free","locked":true,"input":"full","floats":{"win:vitals":{"x":0.1,"y":0.1,"w":0.3,"h":0.3}},"closed":[],"collapsed":[],
 "root":{"kind":"text"}}`

func favPackage(t *testing.T) string {
	t.Helper()
	src := os.Getenv("FAVLAYOUTS_DIR")
	if src == "" {
		src, _ = filepath.Abs("../../../waypointmu-libs/waypoint-favlayouts")
	}
	dir := t.TempDir()
	for _, f := range []string{"mudpackage.json", "main.js", "layouts.html"} {
		b, err := os.ReadFile(filepath.Join(src, f))
		if err != nil {
			t.Skipf("waypoint-favlayouts is not here: %v", err)
		}
		if err := os.WriteFile(filepath.Join(dir, f), b, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func TestSnapRegionsWithNamedLayouts(t *testing.T) {
	const id = "waypointmu/waypoint-favlayouts"
	pkg := favPackage(t)
	_, port := startLoginGame(t)
	home, data := t.TempDir(), t.TempDir()
	rec := &fakeRecords{ext: map[string]map[string]any{"mush": {}, "ship": {}}}

	var s screenTest
	answer := func() {
		for _, q := range s.e.PendingPermissions() {
			_ = s.e.AnswerPermission(q.ID, "once")
		}
	}
	wait := func(what string, cond func() bool) {
		t.Helper()
		eventually(t, s.r, what, func() bool { answer(); return cond() })
	}
	start := func() {
		t.Helper()
		s = newScreenEngineWith(t, true, func(o *Options) { o.Home, o.DataDir = home, data })
		s.e.SetWorldRecords(rec)
	}
	connect := func(world string, panels bool) {
		t.Helper()
		if _, err := s.e.Connect(WorldSpec{Name: world, Host: "127.0.0.1", Port: port}); err != nil {
			t.Fatal(err)
		}
		wait(world+" greets", func() bool { return s.r.has(world + "|game|Welcome to the test game") })
		if panels { // a world with package windows has a window manager; one with only a game's widgets has none
			if err := s.e.Do(func() { s.e.wmFor(world) }); err != nil {
				t.Fatal(err)
			}
		}
	}
	same := func(world, want string) bool {
		got, err := s.e.WidgetLayout(world)
		var a, b any
		return err == nil && json.Unmarshal([]byte(got), &a) == nil && json.Unmarshal([]byte(want), &b) == nil && reflect.DeepEqual(a, b)
	}
	arrange := func(world, layout string) {
		t.Helper()
		if err := s.e.SetWidgetLayout(world, layout); err != nil {
			t.Fatal(err)
		}
		if !same(world, layout) {
			t.Fatalf("%s: the arrangement was not kept", world)
		}
	}
	msg := func(world string, v map[string]any) {
		t.Helper()
		b, _ := json.Marshal(v)
		if err := s.e.ScreenMessage(world, id, "layouts", string(b)); err != nil {
			t.Fatal(err)
		}
	}
	names := func(world string) []string { return wm.LayoutNames(s.e.layoutsPath(world)) }
	told := func(world string) int {
		n := 0
		for _, ev := range s.r.named("widget-layout") {
			b, _ := json.Marshal(ev)
			if strings.Contains(string(b), `"`+world+`"`) {
				n++
			}
		}
		return n
	}
	ready := func() bool { return len(s.e.MenuSections()) == 1 && len(s.e.WorldFields()) == 2 }

	start()
	connect("mush", true)
	s.link("mush", pkg)
	s.e.PlayerSend("mush", "/package -g -e "+id)
	wait("the extension is on", ready)
	connect("ship", false)

	for _, world := range []string{"mush", "ship"} {
		arrange(world, arrangedBridge)
		msg(world, map[string]any{"op": "save", "name": "Bridge"})
		wait(world+": Bridge saved", func() bool { return slices.Contains(names(world), "Bridge") })
		arrange(world, arrangedOther)
	}

	// the app is closed and opened again
	s.e.Close()
	time.Sleep(200 * time.Millisecond)
	start()
	connect("mush", true)
	wait("the extension is on after a restart", ready)
	if !same("mush", arrangedOther) {
		t.Fatal("the last arrangement did not survive the restart")
	}
	connect("ship", false)

	for _, world := range []string{"mush", "ship"} {
		// Recent follows the world last worked in
		s.e.Foreground(world)
		s.e.PlayerSend(world, "/favlayouts load Nothing-by-this-name")
		var item string
		wait(world+": Bridge is in Recent, with the three footer entries", func() bool {
			sec := s.e.MenuSections()[0]
			if sec.Title != "Recent" || len(sec.Footer) != 3 || sec.Footer[0].Label != "Save Layout..." || sec.Footer[1].Label != "Load Layout..." || sec.Footer[2].Label != "Manage Layouts..." {
				return false
			}
			for _, it := range sec.Items {
				if it.Label == "Bridge" && it.Hint == world {
					item = it.ID
				}
			}
			return item != ""
		})
		before := told(world)
		if err := s.e.RunMenuSection(id, "recent", item); err != nil {
			t.Fatal(err)
		}
		wait(world+": everything is where it was", func() bool { return same(world, arrangedBridge) })
		wait(world+": the window is told to read it again", func() bool { return told(world) > before })

		msg(world, map[string]any{"op": "rename", "name": "Bridge", "to": "Ops"})
		wait(world+": renamed", func() bool { return slices.Equal(names(world), []string{"Ops"}) })
		arrange(world, arrangedOther)
		msg(world, map[string]any{"op": "load", "name": "Ops"})
		wait(world+": the renamed layout still holds the arrangement", func() bool { return same(world, arrangedBridge) })
		msg(world, map[string]any{"op": "save", "name": "Gone"})
		wait(world+": a second one", func() bool { return slices.Equal(names(world), []string{"Gone", "Ops"}) })
		msg(world, map[string]any{"op": "remove", "name": "Gone"})
		wait(world+": deleted", func() bool { return slices.Equal(names(world), []string{"Ops"}) })
	}

	// a world with Use Layout set opens with it, after another restart
	arrange("mush", arrangedOther)
	_ = rec.SetWorldExt("mush", id+".layout", "Ops")
	_ = rec.SetWorldExt("mush", id+".anyway", true)
	s.e.Close()
	time.Sleep(200 * time.Millisecond)
	start()
	// (Use Layout is the extension's doing, so it has to be running when the world connects)
	wait("the extension is on before the world opens", ready)
	connect("mush", false)
	wait("Use Layout is applied when the world opens", func() bool { return same("mush", arrangedBridge) })
}
