// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"runtime"
	"slices"
	"testing"

	"github.com/itsnotyoutoday/waypointmu/ui/wm"
	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/menu/keys"
)

func TestNativeAccel(t *testing.T) {
	for _, c := range []struct {
		in   string
		want *keys.Accelerator
	}{
		{"Ctrl+Shift+M", &keys.Accelerator{Key: "m", Modifiers: []keys.Modifier{keys.CmdOrCtrlKey, keys.ShiftKey}}},
		{"Meta+K", &keys.Accelerator{Key: "k", Modifiers: []keys.Modifier{keys.ControlKey}}},
		{"F5", &keys.Accelerator{Key: "f5"}},
		{"Alt+PgDown", &keys.Accelerator{Key: "page down", Modifiers: []keys.Modifier{keys.OptionOrAltKey}}},
		{"Ctrl+K, Ctrl+S", nil}, // a sequence: the page handles it
		{"", nil},
	} {
		got := nativeAccel(c.in)
		if (got == nil) != (c.want == nil) || (got != nil && (got.Key != c.want.Key || !slices.Equal(got.Modifiers, c.want.Modifiers))) {
			t.Errorf("nativeAccel(%q) = %+v, want %+v", c.in, got, c.want)
		}
	}
}

func labels(m *menu.Menu) []string {
	var out []string
	for _, it := range m.Items {
		out = append(out, it.Label)
	}
	return out
}

// The native menu with world menus: Tools ends with the world's submenu (a package submenu with
// its items and Remove These Items...), the world's own menu comes before Window, an app-wide
// Speech menu is new and an app-wide item with no path goes in Tools.
func TestNativeWorldMenus(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("the native menu is macOS's")
	}
	show := wm.Command{ID: 3, Name: "Show map", Package: "generic-map", World: "Achaea", Menu: true, Enabled: true, Shortcut: "Ctrl+Shift+M"}
	tool := wm.Command{ID: 1, Name: "Notes", Package: "notes-ext", Menu: true, Enabled: true}
	voice := wm.Command{ID: 2, Name: "Voices", Package: "speech-ext", Menu: true, Enabled: true, Checked: true}
	top := wm.Command{ID: 4, Name: "Who", Package: "nexus-ui", World: "Achaea", Menu: true, Enabled: false}
	mm := &wm.MenuModel{Focus: "Achaea",
		App: []wm.MenuEntry{{Title: "Notes", Hover: "package notes-ext", Command: &tool}, {Title: "Speech", Children: []wm.MenuEntry{{Title: "Voices", Command: &voice}}}},
		Tools: &wm.MenuEntry{Title: "Achaea", Hover: "menus of the packages in world Achaea", Children: []wm.MenuEntry{
			{Title: "generic-map", Hover: "package generic-map in world Achaea", Children: []wm.MenuEntry{{Title: "Map", Children: []wm.MenuEntry{{Title: "Show map", Hover: "package generic-map in world Achaea", Command: &show}}}}},
		}},
		Top: []wm.MenuEntry{{Title: "Achaea tools", Hover: "package nexus-ui in world Achaea", Children: []wm.MenuEntry{{Title: "Who", Command: &top}}}},
	}
	var tips []menuTip
	m := buildMenuWith(&App{}, mm, &tips)
	tops := labels(m)
	iTools, iTop, iSpeech, iWin := slices.Index(tops, "Tools"), slices.Index(tops, "Achaea tools"), slices.Index(tops, "Speech"), slices.Index(tops, "Help")-1 // the Window role menu has no label
	if iTools < 0 || iSpeech < 0 || iWin < 0 || iTop <= iTools || iTop >= iWin || iSpeech >= iWin {
		t.Fatalf("top-level order %v", tops)
	}
	tools := findSubmenu(m, "Tools")
	tl := labels(tools)
	if !slices.Contains(tl, "Notes") || tl[len(tl)-1] != "Achaea" {
		t.Fatalf("Tools %v", tl)
	}
	pkg := findSubmenu(findSubmenu(tools, "Achaea"), "generic-map")
	if got := labels(pkg); !slices.Equal(got, []string{"Map", "", "Remove These Items…"}) {
		t.Fatalf("package submenu %q", got)
	}
	item := findSubmenu(pkg, "Map").Items[0]
	if item.Label != "Show map" || item.Accelerator == nil || item.Accelerator.Key != "m" {
		t.Fatalf("item %+v", item)
	}
	if who := findSubmenu(m, "Achaea tools").Items[0]; !who.Disabled {
		t.Fatal("a disabled item is enabled")
	}
	found := false
	for _, tp := range tips {
		if slices.Equal(tp.Path, []string{"Tools", "Achaea", "generic-map", "Map", "Show map"}) && tp.Text == "package generic-map in world Achaea" {
			found = true
		}
	}
	if !found {
		t.Fatalf("no hover text for Show map in %+v", tips)
	}
}
