package platform

import (
	"testing"

	"github.com/waypointmu/waypointmu/themes"
)

func TestEffectiveTitleBar(t *testing.T) {
	for _, tc := range []struct {
		setting, goos string
		build         int
		want          string
	}{
		{"", "darwin", 0, "integrated"},
		{"", "windows", 22631, "integrated"},
		{"", "windows", 19045, "integrated"},
		{"", "windows", 17134, "themed"}, // Windows 10 1803: too old for the frameless window
		{"integrated", "windows", 10240, "themed"},
		{"", "windows", 0, "integrated"}, // build unknown: the setting stands
		{"", "linux", 0, "system"},
		{"integrated", "linux", 0, "integrated"},
		{"THEMED", "darwin", 0, "themed"},
		{"system", "windows", 22631, "system"},
		{"bogus", "linux", 0, "system"},
		{"bogus", "darwin", 0, "integrated"},
	} {
		if got := EffectiveTitleBar(tc.setting, tc.goos, tc.build); got != tc.want {
			t.Errorf("EffectiveTitleBar(%q, %s, %d) = %q, want %q", tc.setting, tc.goos, tc.build, got, tc.want)
		}
	}
}

func TestColorRef(t *testing.T) {
	for in, want := range map[string]uint32{
		"#0f1630": 0x0030160f, // COLORREF is 0x00bbggrr
		"#FFB547": 0x0047b5ff,
		"#fff":    0x00ffffff,
		"000000":  0,
	} {
		if got, ok := colorRef(in); !ok || got != want {
			t.Errorf("colorRef(%q) = %#08x %v, want %#08x", in, got, ok, want)
		}
	}
	for _, bad := range []string{"", "#12", "#12345g", "red"} {
		if _, ok := colorRef(bad); ok {
			t.Errorf("colorRef(%q) accepted", bad)
		}
	}
	if r, g, b, ok := RGBOf("#2ee6d6"); !ok || r != 0x2e || g != 0xe6 || b != 0xd6 {
		t.Errorf("RGBOf = %d %d %d %v", r, g, b, ok)
	}
}

func TestStartTitleBarColours(t *testing.T) {
	if c := StartTitleBarColours("", "light"); c.Dark || c.Caption != "#f0efec" {
		t.Errorf("light: %+v", c)
	}
	if c := StartTitleBarColours(t.TempDir(), "someone-elses"); !c.Dark || c.Caption != "#0f1630" {
		t.Errorf("unknown theme should start as the default: %+v", c)
	}
	for _, th := range themes.Standard() {
		c := StartTitleBarColours("", th.ID)
		for _, h := range []string{c.Caption, c.Text, c.Border} {
			if _, ok := colorRef(h); !ok {
				t.Errorf("%s: bad colour %q", th.ID, h)
			}
		}
	}
}
