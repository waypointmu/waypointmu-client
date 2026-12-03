// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"context"
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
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
	titleBarSystem     = "system"
	titleBarThemed     = "themed"
	titleBarIntegrated = "integrated"
)

// The first Windows 10 build where the frameless, integrated window is reliable with WebView2
// (1809, build 17763); older builds fall back to the themed frame.
const minIntegratedWindowsBuild = 17763

// activeTitleBar is the title bar this window was made with (main sets it before wails.Run).
var activeTitleBar = titleBarSystem

func goosName() string { return runtime.GOOS }

// ctxValue is the Wails context once the window has started (nil before).
func (a *App) ctxValue() context.Context {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.ctx
}

// effectiveTitleBar is the title bar a window gets: the setting, or the platform's default, with
// integrated falling back to themed on old Windows builds.
func effectiveTitleBar(setting, goos string, windowsBuild int) string {
	mode := strings.ToLower(strings.TrimSpace(setting))
	switch mode {
	case titleBarSystem, titleBarThemed, titleBarIntegrated:
	default:
		mode = titleBarIntegrated
		if goos == "linux" {
			mode = titleBarSystem
		}
	}
	if mode == titleBarIntegrated && goos == "windows" && windowsBuild > 0 && windowsBuild < minIntegratedWindowsBuild {
		mode = titleBarThemed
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

// rgbOf is "#rrggbb" as bytes (ok false for anything else).
func rgbOf(hex string) (r, g, b uint8, ok bool) {
	c, ok := colorRef(hex)
	if !ok {
		return 0, 0, 0, false
	}
	return uint8(c), uint8(c >> 8), uint8(c >> 16), true
}

// titleBarColours are the colours a themed frame takes from a theme: the caption (the chrome's
// panel), its text and the window border.
type titleBarColours struct {
	Caption, Text, Border string
	Dark                  bool
}

// builtinTitleBarColours are the built-in themes' (frontend/src/themes/builtin.ts), for the first
// frame before the window's page has said which theme is in use; a theme from the themes folder
// starts as the default and is coloured as soon as the page loads.
var builtinTitleBarColours = map[string]titleBarColours{
	"waypointmu":    {Caption: "#0f1630", Text: "#e3ecf8", Border: "#2a3a66", Dark: true},
	"dark":          {Caption: "#1b1e23", Text: "#d4d7dd", Border: "#2d3239", Dark: true},
	"light":         {Caption: "#f0efec", Text: "#24292f", Border: "#d4d2cc", Dark: false},
	"high-contrast": {Caption: "#000000", Text: "#ffffff", Border: "#ffffff", Dark: true},
}

func startTitleBarColours(theme string) titleBarColours {
	if c, ok := builtinTitleBarColours[theme]; ok {
		return c
	}
	return builtinTitleBarColours["waypointmu"]
}

// macTitleBar is the macOS title bar for a mode.
func macTitleBar(mode string) *mac.TitleBar {
	switch mode {
	case titleBarSystem:
		return mac.TitleBarDefault()
	case titleBarThemed:
		// the system's title bar, transparent over the window's (theme) background, the title shown
		return &mac.TitleBar{TitlebarAppearsTransparent: true, HideTitle: false, FullSizeContent: false}
	default:
		// the page runs under the traffic lights; the tab bar leaves room for them
		return &mac.TitleBar{TitlebarAppearsTransparent: true, HideTitle: true, FullSizeContent: true, UseToolbar: false}
	}
}

// windowsTheme is Windows' light or dark frame for the starting theme (system: the system's).
func windowsTheme(mode string, c titleBarColours) windows.Theme {
	if mode == titleBarSystem {
		return windows.SystemDefault
	}
	if c.Dark {
		return windows.Dark
	}
	return windows.Light
}

// TitleBarInfo is what the page needs to lay out the top of the window.
type TitleBarInfo struct {
	Mode string `json:"mode"` // system, themed or integrated (in effect, for this window)
	OS   string `json:"os"`   // darwin, windows or linux
	// Buttons is the side the window buttons are on: "left" or "right" (macOS: left, the native ones;
	// Linux: from gtk-decoration-layout when it can be read).
	Buttons string `json:"buttons"`
	// Inset is the room in px the native macOS traffic lights need at the left of the tab bar.
	Inset int `json:"inset"`
}

// TitleBar tells the page which title bar the window has.
func (a *App) TitleBar() TitleBarInfo {
	info := TitleBarInfo{Mode: activeTitleBar, OS: goosName(), Buttons: "right"}
	switch info.OS {
	case "darwin":
		info.Buttons = "left"
		info.Inset = titleBarInset()
	case "linux":
		info.Buttons = linuxButtonSide()
	}
	return info
}

// SetTitleBarColours colours a themed frame from the theme the page just applied (caption, text and
// border are "#rrggbb"; dark picks the dark frame). Integrated and system frames take only the
// light/dark hint.
func (a *App) SetTitleBarColours(caption, text, border string, dark bool) {
	ctx := a.ctxValue()
	if ctx == nil {
		return
	}
	applyTitleBarColours(ctx, activeTitleBar, titleBarColours{Caption: caption, Text: text, Border: border, Dark: dark})
}

// TitleBarDoubleClick does what a double-click on the title bar does in this system (macOS: zoom,
// minimise or nothing, from System Settings; elsewhere: maximise or restore).
func (a *App) TitleBarDoubleClick() {
	ctx := a.ctxValue()
	if ctx == nil {
		return
	}
	if !titleBarDoubleClickNative() {
		wailsruntime.WindowToggleMaximise(ctx)
	}
}

// TitleBarMenu shows the window's system menu at the pointer (Windows: right-click on the
// integrated title bar).
func (a *App) TitleBarMenu() { showSystemMenu() }

// applyTitleBarColours applies a theme's colours to the window frame for a mode.
func applyTitleBarColours(ctx context.Context, mode string, c titleBarColours) {
	if mode == titleBarSystem {
		return
	}
	if r, g, b, ok := rgbOf(c.Caption); ok && mode == titleBarThemed && goosName() == "darwin" {
		wailsruntime.WindowSetBackgroundColour(ctx, r, g, b, 255)
	}
	setFrameColours(mode, c)
}

// screenshotAidEnv is a developer aid for screenshots of the real window, where nothing can click
// (README.md, "Developer aids"); comma-separated parts:
//
//	fullscreen          start the window full screen
//	dialog=<id>         open a dialog once the page is up (settings, worlds, about, layouts,
//	                    libraries, diagnostics, bugreport, ...)
//	capture=<file.png>  once that is done, write a PNG of the window to the file with the capture
//	                    Tools > Report a Bug uses (bugreport.go; macOS and Windows)
const screenshotAidEnv = "WAYPOINTMU_SCREENSHOT"

func screenshotAidHas(key string) (string, bool) {
	for _, part := range strings.Split(os.Getenv(screenshotAidEnv), ",") {
		k, v, _ := strings.Cut(strings.TrimSpace(part), "=")
		if k == key {
			return v, true
		}
	}
	return "", false
}

func (a *App) screenshotAid(ctx context.Context) {
	if _, ok := screenshotAidHas("fullscreen"); ok {
		wailsruntime.WindowFullscreen(ctx)
	}
	d, hasDialog := screenshotAidHas("dialog")
	out, hasCapture := screenshotAidHas("capture")
	if (!hasDialog || d == "") && (!hasCapture || out == "") {
		return
	}
	go func() {
		time.Sleep(3 * time.Second) // the page subscribes to events once its controller is up
		if hasDialog && d != "" {
			a.emit("dialog", map[string]string{"name": d})
		}
		if hasCapture && out != "" {
			time.Sleep(time.Second) // the dialog's first paint (and the full-screen animation) settles
			a.screenshotAidCapture(out)
		}
	}()
}

// screenshotAidCapture writes the window's PNG to path and says where on stderr.
func (a *App) screenshotAidCapture(path string) {
	png, err := captureWindowPNG()
	if err == nil {
		err = os.WriteFile(path, png, 0o644)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "%s: capture: %v\n", screenshotAidEnv, err)
		return
	}
	fmt.Fprintf(os.Stderr, "%s: wrote %s (%d bytes)\n", screenshotAidEnv, path, len(png))
}
