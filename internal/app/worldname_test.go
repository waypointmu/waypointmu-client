// SPDX-License-Identifier: GPL-3.0-or-later

package app

import "testing"

func TestDisplayWorldName(t *testing.T) {
	for in, want := range map[string]string{
		"Typhon_Accords":  "Typhon Accords",
		"__A__B_":         "A B",
		"  Two   Spaces ": "Two Spaces",
		"Plain":           "Plain",
		"Name#2":          "Name#2",
		"":                "",
	} {
		if got := displayWorldName(in); got != want {
			t.Errorf("displayWorldName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestWindowMenuShowsWorldNamesWithSpaces(t *testing.T) {
	m := windowMenuModel([]WindowEntry{{ID: "main", Title: "Typhon_Accords (connected) - WaypointMU"}}, "main")
	if got := m[len(m)-1].Title; got != "Typhon Accords (connected) - WaypointMU" {
		t.Errorf("title = %q", got)
	}
	if m[len(m)-1].ID != "main" {
		t.Errorf("id changed: %q", m[len(m)-1].ID)
	}
}
