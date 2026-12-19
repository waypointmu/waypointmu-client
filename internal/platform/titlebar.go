// SPDX-License-Identifier: GPL-3.0-or-later

package platform

import (
	"strconv"
	"strings"

	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"

	"github.com/waypointmu/waypointmu/themes"
)

// The window's title bar (Preferences > Appearance > Title bar), chosen when the window is made:
//
//   - integrated: the tabs sit in the title bar, over the theme's glass. On macOS the traffic lights
//     stay native and the tab bar leaves room for them; on Windows and Linux the window is frameless
//     and the client draws its own minimise, maximise and close buttons (the default on macOS and
//     Windows);
//   - themed: the system's frame, coloured from the theme (macOS: a transparent title bar over the
//     theme's background; Windows 11: the DWM caption, text and border colours; Linux: the light or
//     dark variant of the GTK theme);
//   - system: the system's own title bar, untouched (the default on Linux).
const (
	TitleBarSystem     = "system"
	TitleBarThemed     = "themed"
	TitleBarIntegrated = "integrated"
)

// The first Windows 10 build where the frameless, integrated window is reliable with WebView2
// (1809, build 17763); older builds fall back to the themed frame.
const minIntegratedWindowsBuild = 17763

// ActiveTitleBar is the title bar this window was made with (main sets it before wails.Run).
var ActiveTitleBar = TitleBarSystem

// EffectiveTitleBar is the title bar a window gets: the setting, or the platform's default, with
// integrated falling back to themed on old Windows builds.
func EffectiveTitleBar(setting, goos string, windowsBuild int) string {
	mode := strings.ToLower(strings.TrimSpace(setting))
	switch mode {
	case TitleBarSystem, TitleBarThemed, TitleBarIntegrated:
	default:
		mode = TitleBarIntegrated
		if goos == "linux" {
			mode = TitleBarSystem
		}
	}
	if mode == TitleBarIntegrated && goos == "windows" && windowsBuild > 0 && windowsBuild < minIntegratedWindowsBuild {
		mode = TitleBarThemed
	}
	return mode
}

// colorRef turns "#rrggbb" (or "#rgb") into a Windows COLORREF (0x00bbggrr).
func colorRef(hex string) (uint32, bool) {
	h := strings.TrimPrefix(strings.TrimSpace(hex), "#")
	if len(h) == 3 {
		h = string([]byte{h[0], h[0], h[1], h[1], h[2], h[2]})
	}
	if len(h) != 6 {
		return 0, false
	}
	v, err := strconv.ParseUint(h, 16, 32)
	if err != nil {
		return 0, false
	}
	r, g, b := uint32(v>>16)&0xff, uint32(v>>8)&0xff, uint32(v)&0xff
	return b<<16 | g<<8 | r, true
}

// RGBOf is "#rrggbb" as bytes (ok false for anything else).
func RGBOf(hex string) (r, g, b uint8, ok bool) {
	c, ok := colorRef(hex)
	if !ok {
		return 0, 0, 0, false
	}
	return uint8(c), uint8(c >> 8), uint8(c >> 16), true
}

// TitleBarColours are the colours a themed frame takes from a theme: the caption (the chrome's
// panel), its text and the window border.
type TitleBarColours struct {
	Caption, Text, Border string
	Dark                  bool
}

// StartTitleBarColours are the frame's colours for the first frame, before the window's page has
// said which theme is in use: from the theme itself (standard, or a file in themesDir), or the
// default theme when the saved id names nothing.
func StartTitleBarColours(themesDir, theme string) TitleBarColours {
	set := themes.Load(themesDir)
	t, ok := set.Find(theme)
	if !ok {
		t, _ = set.Find(themes.DefaultID)
	}
	return TitleBarColours{Caption: t.Chrome.Panel, Text: t.Chrome.Text, Border: t.Chrome.Border, Dark: t.Kind == "dark"}
}

// MacTitleBar is the macOS title bar for a mode.
func MacTitleBar(mode string) *mac.TitleBar {
	switch mode {
	case TitleBarSystem:
		return mac.TitleBarDefault()
	case TitleBarThemed:
		// the system's title bar, transparent over the window's (theme) background, the title shown
		return &mac.TitleBar{TitlebarAppearsTransparent: true, HideTitle: false, FullSizeContent: false}
	default:
		// the page runs under the traffic lights; the tab bar leaves room for them
		return &mac.TitleBar{TitlebarAppearsTransparent: true, HideTitle: true, FullSizeContent: true, UseToolbar: false}
	}
}

// WindowsTheme is Windows' light or dark frame for the starting theme (system: the system's).
func WindowsTheme(mode string, c TitleBarColours) windows.Theme {
	if mode == TitleBarSystem {
		return windows.SystemDefault
	}
	if c.Dark {
		return windows.Dark
	}
	return windows.Light
}
