// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"context"
	"fmt"
	"github.com/waypointmu/waypointmu-client/internal/platform"
	"os"
	"runtime"
	"strings"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

func goosName() string { return runtime.GOOS }

// ctxValue is the Wails context once the window has started (nil before).
func (a *App) ctxValue() context.Context {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.ctx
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
	// Desktop is XDG_CURRENT_DESKTOP on Linux ("KDE", "ubuntu:GNOME"): the page picks the menu bar or
	// the hamburger from it (Menu style: Auto).
	Desktop string `json:"desktop,omitempty"`
}

// TitleBar tells the page which title bar the window has.
func (a *App) TitleBar() TitleBarInfo {
	info := TitleBarInfo{Mode: platform.ActiveTitleBar, OS: goosName(), Buttons: "right"}
	switch info.OS {
	case "darwin":
		info.Buttons = "left"
		info.Inset = platform.TitleBarInset()
	case "linux":
		info.Buttons = platform.LinuxButtonSide()
		info.Desktop = os.Getenv("XDG_CURRENT_DESKTOP")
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
	applyTitleBarColours(ctx, platform.ActiveTitleBar, titleBarColours{Caption: caption, Text: text, Border: border, Dark: dark})
}

// TitleBarDoubleClick does what a double-click on the title bar does in this system (macOS: zoom,
// minimise or nothing, from System Settings; elsewhere: maximise or restore).
func (a *App) TitleBarDoubleClick() {
	ctx := a.ctxValue()
	if ctx == nil {
		return
	}
	if !platform.TitleBarDoubleClickNative() {
		wailsruntime.WindowToggleMaximise(ctx)
	}
}

// TitleBarMenu shows the window's system menu at the pointer (Windows: right-click on the
// integrated title bar).
func (a *App) TitleBarMenu() { platform.ShowSystemMenu() }

// applyTitleBarColours applies a theme's colours to the window frame for a mode.
func applyTitleBarColours(ctx context.Context, mode string, c titleBarColours) {
	if mode == platform.TitleBarSystem {
		return
	}
	if r, g, b, ok := platform.RGBOf(c.Caption); ok && mode == platform.TitleBarThemed && goosName() == "darwin" {
		wailsruntime.WindowSetBackgroundColour(ctx, r, g, b, 255)
	}
	platform.SetFrameColours(mode, c)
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
	png, err := platform.CaptureWindowPNG()
	if err == nil {
		err = os.WriteFile(path, png, 0o644)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "%s: capture: %v\n", screenshotAidEnv, err)
		return
	}
	fmt.Fprintf(os.Stderr, "%s: wrote %s (%d bytes)\n", screenshotAidEnv, path, len(png))
}
