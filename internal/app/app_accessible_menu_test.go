// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"runtime"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v2/pkg/menu"
)

func allLabels(m *menu.Menu, into *[]string) {
	for _, it := range m.Items {
		*into = append(*into, it.Label)
		if it.SubMenu != nil {
			allLabels(it.SubMenu, into)
		}
	}
}

// The state binding: the page tells the application which shell is showing.
func TestSetAccessibleShell(t *testing.T) {
	t.Cleanup(func() { accessibleShell.Store(false) })
	a := &App{}
	if a.AccessibleShell() {
		t.Fatal("starts in the standard shell")
	}
	a.SetAccessibleShell(true)
	if !a.AccessibleShell() {
		t.Fatal("not set")
	}
	a.SetAccessibleShell(true) // again: nothing changes
	a.SetAccessibleShell(false)
	if a.AccessibleShell() {
		t.Fatal("not cleared")
	}
}

// The native menu of the accessible shell has only what the shell has: no File Manager, Object Editor, widgets, layouts, developer tools,
// packages, relays or script log, no "not available" labels; and the Accessibility menu has the toolbar's names. The standard menu is
// unchanged while the other shell shows.
func TestAccessibleNativeMenu(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("the native menu is macOS's")
	}
	t.Cleanup(func() { accessibleShell.Store(false) })
	a := &App{}
	accessibleShell.Store(true)
	var got []string
	allLabels(buildMenuWith(a, nil, nil), &got)
	joined := "\n" + strings.Join(got, "\n") + "\n"
	for _, gone := range []string{"Tools", "Developer Tools", "Widget Manager...", "Packages...", "Libraries...", "Object Editor", "Relays...", "Suspend", "Script Log", "Next Panel", "File Manager"} {
		if strings.Contains(joined, "\n"+gone) {
			t.Errorf("the accessible menu lists %q", gone)
		}
	}
	if strings.Contains(strings.ToLower(joined), "not available") {
		t.Error("a label says something is not available")
	}
	for _, want := range []string{"Session", "Worlds...", "Accessibility", "Switch World...", "Quick Access...", "Review Output", "Read Last Lines", "Status", "Stop Speech", "Accessibility Manager...", "Help", "WaypointMU Help"} {
		if !strings.Contains(joined, "\n"+want+"\n") {
			t.Errorf("the accessible menu lacks %q", want)
		}
	}
	accessibleShell.Store(false)
	got = nil
	allLabels(buildMenuWith(a, nil, nil), &got)
	joined = "\n" + strings.Join(got, "\n") + "\n"
	for _, want := range []string{"Tools", "Developer Tools", "Widget Manager...", "Object Editor", "Relay History..."} {
		if !strings.Contains(joined, "\n"+want+"\n") {
			t.Errorf("the standard menu lost %q", want)
		}
	}
}
