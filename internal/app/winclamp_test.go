// SPDX-License-Identifier: GPL-3.0-or-later

package app

import "testing"

func TestClampWindow(t *testing.T) {
	small := Screen{Rect: Rect{0, 28, 1200, 700}, Primary: true}
	big := Screen{Rect: Rect{0, 28, 2560, 1300}, Primary: true}
	cases := []struct {
		name    string
		saved   Rect
		max     bool
		screens []Screen
		want    ClampResult
	}{
		{"smaller screen (the reported bug)", Rect{5, 4, 1710, 1003}, true, []Screen{small}, ClampResult{Rect{0, 28, 1200, 700}, true}},
		{"fits unchanged", Rect{100, 100, 800, 500}, false, []Screen{big}, ClampResult{Rect{100, 100, 800, 500}, false}},
		{"negative coordinates pulled on", Rect{-300, -50, 800, 500}, false, []Screen{big}, ClampResult{Rect{0, 28, 800, 500}, false}},
		{"hangs off the right and bottom", Rect{2400, 1200, 800, 500}, false, []Screen{big}, ClampResult{Rect{1760, 828, 800, 500}, false}},
		{"unplugged screen falls to the current one", Rect{3000, 100, 900, 600}, false, []Screen{{Rect: Rect{0, 28, 1440, 800}, Current: true}}, ClampResult{Rect{540, 100, 900, 600}, false}},
		{"multi-monitor picks the screen with most overlap", Rect{2000, 100, 800, 500}, false,
			[]Screen{{Rect: Rect{0, 0, 1920, 1080}, Primary: true}, {Rect: Rect{1920, 0, 1920, 1080}}}, ClampResult{Rect{2000, 100, 800, 500}, false}},
		{"multi-monitor straddle stays on the larger part", Rect{1800, 100, 800, 500}, false,
			[]Screen{{Rect: Rect{0, 0, 1920, 1080}, Primary: true}, {Rect: Rect{1920, 0, 1920, 1080}}}, ClampResult{Rect{1920, 100, 800, 500}, false}},
		{"tiny screen beats the minimum size", Rect{0, 0, 900, 600}, false, []Screen{{Rect: Rect{0, 0, 640, 360}, Primary: true}}, ClampResult{Rect{0, 0, 640, 360}, false}},
		{"below minimum is raised", Rect{10, 40, 200, 100}, false, []Screen{big}, ClampResult{Rect{10, 40, 700, 420}, false}},
		{"no screens: unchanged", Rect{5, 4, 1710, 1003}, true, nil, ClampResult{Rect{5, 4, 1710, 1003}, true}},
	}
	for _, c := range cases {
		if got := ClampWindow(c.saved, c.max, c.screens, 700, 420); got != c.want {
			t.Errorf("%s: got %+v want %+v", c.name, got, c.want)
		}
	}
}

func TestResetWindowRequested(t *testing.T) {
	t.Setenv("WAYPOINTMU_RESET_WINDOW", "")
	if ResetWindowRequested([]string{"--x"}) || !ResetWindowRequested([]string{"--reset-window"}) {
		t.Fatal("flag")
	}
	t.Setenv("WAYPOINTMU_RESET_WINDOW", "1")
	if !ResetWindowRequested(nil) {
		t.Fatal("env")
	}
}
