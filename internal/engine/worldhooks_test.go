// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/waypointmu/waypointmu/lang/js"
	"github.com/waypointmu/waypointmu/ui/wm"
)

// fakeRecords are the saved worlds of an app.
type fakeRecords struct {
	mu  sync.Mutex
	ext map[string]map[string]any
}

func (f *fakeRecords) WorldRefs() []js.WorldRef {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []js.WorldRef
	for n := range f.ext {
		out = append(out, js.WorldRef{Name: n, ID: "id-" + n})
	}
	return out
}
func (f *fakeRecords) WorldExt(w, k string) (any, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.ext[w][k], nil
}
func (f *fakeRecords) SetWorldExt(w, k string, v any) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.ext[w][k] = v
	return nil
}

// The demo global extension (testdata/hooks-demo) uses the three hooks through the real engine: a
// world field in the dialog's list, world.opened / world.connected, and the layouts API; the saved
// field value decides which layout is applied when the world connects.
func TestLayoutWorldAndQuickHooksThroughTheEngine(t *testing.T) {
	game, port := startLoginGame(t)
	_ = game
	s := newScreenEngine(t, true)
	rec := &fakeRecords{ext: map[string]map[string]any{"mush": {}, "other": {"waypointmu/hooks-demo.layout": "night"}}}
	s.e.SetWorldRecords(rec)
	if _, err := s.e.Connect(WorldSpec{Name: "mush", Host: "127.0.0.1", Port: port}); err != nil {
		t.Fatal(err)
	}
	eventually(t, s.r, "greeting", func() bool { return s.r.has("mush|game|Welcome to the test game") })
	s.link("mush", "testdata/hooks-demo")
	s.e.PlayerSend("mush", "/package -g -e waypointmu/hooks-demo")
	// the extension asks for ui:worlds, ui:layout and ui:client, one after the other
	answerAll := func() {
		for _, q := range s.e.PendingPermissions() {
			_ = s.e.AnswerPermission(q.ID, "once")
		}
	}
	eventually(t, s.r, "the field", func() bool { answerAll(); return len(s.e.WorldFields()) == 1 })
	for i := 0; i < 10; i++ { // the third question (ui:client) follows the first two
		answerAll()
		time.Sleep(30 * time.Millisecond)
	}
	f := s.e.WorldFields()[0]
	if f.Key != "waypointmu/hooks-demo.layout" || f.Type != "select" || len(f.Options) < 1 {
		t.Fatalf("field %+v", f)
	}

	// a layout "night" with a dock on the left exists for world "other"
	p := &wm.Profile{}
	p.DockTo("pkg:x/map", "left", wm.Depth{})
	if err := wm.SaveProfile(s.e.layoutsPath("other"), "other", "night", "gui", p, nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var heard []string
	_ = s.e.Do(func() {
		s.e.sc.bus.Subscribe("", "layout.changed", func(a ...any) {
			mu.Lock()
			defer mu.Unlock()
			m := a[0].(map[string]any)
			heard = append(heard, m["world"].(string)+":"+m["name"].(string)+":"+m["op"].(string))
		})
	})
	if _, err := s.e.Connect(WorldSpec{Name: "other", Host: "127.0.0.1", Port: port}); err != nil {
		t.Fatal(err)
	}
	eventually(t, s.r, "layout applied on connect", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return strings.Contains(strings.Join(heard, ","), "other:night:load")
	})
	var left bool
	_ = s.e.Do(func() {
		m := s.e.sc.wms["other"]
		left = m != nil && m.Profile(guiHead).Edges["left"] != nil
	})
	if !left {
		t.Fatalf("night not applied to the open world; events %v", heard)
	}
	// a menu item per layout, which Quick access lists: "Apply auto" and "Apply night" (the first sync
	// came with the layouts' own events)
	find := func(name string) (int, bool) {
		for _, e := range s.e.MenuModel().App {
			for _, c := range e.Children {
				if c.Command != nil && c.Command.Name == name {
					return c.Command.ID, true
				}
			}
		}
		return 0, false
	}
	var clicked []string
	_ = s.e.Do(func() {
		s.e.sc.bus.Subscribe("", "demo.clicked", func(a ...any) { clicked = append(clicked, a[0].(string)) })
	})
	id, ok := find("Apply night")
	if !ok {
		t.Fatalf("no menu item for night: %+v\n%s", s.e.MenuModel().App, s.r.dump())
	}
	if err := s.e.RunMenuItem("", id); err != nil {
		t.Fatal(err)
	}
	eventually(t, s.r, "the item's callback", func() bool {
		var n int
		_ = s.e.Do(func() { n = len(clicked) })
		return n == 1
	})
	// the layout is deleted
	if err := s.e.Do(func() { _ = wm.DeleteProfile(s.e.layoutsPath("other"), "other", "night") }); err != nil {
		t.Fatal(err)
	}
	// opened saved "auto" for each world; mush has no field value, so nothing was loaded there
	if names := wm.LayoutNames(s.e.layoutsPath("other")); strings.Join(names, ",") != "auto" {
		t.Fatalf("layouts of other: %v", names)
	}
}
