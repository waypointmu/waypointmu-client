// SPDX-License-Identifier: GPL-3.0-or-later

package app

// winclamp.go: saved window geometry is checked against the screens that exist now. A geometry saved
// on a bigger display (or another screen arrangement) is never applied verbatim: the size is clamped
// to the visible frame, the window is moved fully onto a screen with its title bar reachable, and a
// window that was maximised is maximised again on the current screen instead of restored at the old
// size. ClampWindow is pure; WindowFit adapts it to the Wails screen API.

import (
	"context"
	"os"
	"runtime"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"github.com/waypointmu/waypointmu/app/config"
)

// Rect is a window or screen rectangle in logical pixels.
type Rect struct{ X, Y, W, H int }

// Screen is one display's visible frame (already minus the menu bar, dock or taskbar).
type Screen struct {
	Rect
	Primary bool
	Current bool
}

// ClampResult is the geometry to apply and whether to maximise afterwards.
type ClampResult struct {
	Rect     Rect
	Maximise bool
}

func overlap(a, b Rect) int {
	x0, x1 := max(a.X, b.X), min(a.X+a.W, b.X+b.W)
	y0, y1 := max(a.Y, b.Y), min(a.Y+a.H, b.Y+b.H)
	if x1 <= x0 || y1 <= y0 {
		return 0
	}
	return (x1 - x0) * (y1 - y0)
}

// pickScreen is the screen holding most of r, else the current one, else the primary, else the first.
func pickScreen(r Rect, screens []Screen) (Screen, bool) {
	best, bestArea := -1, 0
	for i, s := range screens {
		if a := overlap(r, s.Rect); a > bestArea {
			best, bestArea = i, a
		}
	}
	if best >= 0 {
		return screens[best], true
	}
	for _, s := range screens {
		if s.Current {
			return s, true
		}
	}
	for _, s := range screens {
		if s.Primary {
			return s, true
		}
	}
	if len(screens) > 0 {
		return screens[0], true
	}
	return Screen{}, false
}

// ClampWindow fits the saved rect onto the screens. minW and minH are the window's minimum size
// (given up only when the screen itself is smaller). With no screens the rect is returned unchanged.
func ClampWindow(saved Rect, maximised bool, screens []Screen, minW, minH int) ClampResult {
	s, ok := pickScreen(saved, screens)
	if !ok || s.W <= 0 || s.H <= 0 {
		return ClampResult{Rect: saved, Maximise: maximised}
	}
	w, h := saved.W, saved.H
	if w < minW {
		w = minW
	}
	if h < minH {
		h = minH
	}
	w, h = min(w, s.W), min(h, s.H)
	x := min(max(saved.X, s.X), s.X+s.W-w)
	y := min(max(saved.Y, s.Y), s.Y+s.H-h) // y >= the visible frame's top: the title bar stays reachable
	return ClampResult{Rect: Rect{x, y, w, h}, Maximise: maximised}
}

// visibleMargins is what the platform keeps for itself inside a screen's frame: the menu bar and
// dock on macOS, the taskbar elsewhere (Wails reports whole-screen sizes, so these are estimates).
func visibleMargins() (top, bottom int) {
	if runtime.GOOS == "darwin" {
		return 28, 72
	}
	return 0, 48
}

// ResetWindowRequested reports --reset-window in args or WAYPOINTMU_RESET_WINDOW=1: saved geometry
// is ignored for this run.
func ResetWindowRequested(args []string) bool {
	if v := os.Getenv("WAYPOINTMU_RESET_WINDOW"); v != "" && v != "0" {
		return true
	}
	for _, a := range args {
		if a == "--reset-window" || a == "-reset-window" {
			return true
		}
	}
	return false
}

// currentScreens lists the visible frames Wails reports. Wails gives sizes without origins and its
// window positions are relative to the monitor the window is on, so only that monitor is offered.
func currentScreens(ctx context.Context) []Screen {
	all, err := wailsruntime.ScreenGetAll(ctx)
	if err != nil || len(all) == 0 {
		return nil
	}
	top, bottom := visibleMargins()
	pick := all[0]
	for _, s := range all {
		if s.IsCurrent {
			pick = s
			break
		}
		if s.IsPrimary {
			pick = s
		}
	}
	w, h := pick.Size.Width, pick.Size.Height
	if w == 0 || h == 0 {
		w, h = pick.Width, pick.Height
	}
	return []Screen{{Rect: Rect{0, top, w, h - top - bottom}, Primary: pick.IsPrimary, Current: true}}
}

// FitWindow clamps a saved geometry to the current screen.
func FitWindow(ctx context.Context, w config.Window, minW, minH int) ClampResult {
	return ClampWindow(Rect{w.X, w.Y, w.Width, w.Height}, w.Maximised, currentScreens(ctx), minW, minH)
}

// ApplyWindow sizes, places and (if it was maximised) maximises the window of ctx.
func ApplyWindow(ctx context.Context, w config.Window, minW, minH int) {
	r := FitWindow(ctx, w, minW, minH)
	wailsruntime.WindowSetSize(ctx, r.Rect.W, r.Rect.H)
	wailsruntime.WindowSetPosition(ctx, r.Rect.X, r.Rect.Y)
	if r.Maximise {
		wailsruntime.WindowMaximise(ctx)
	}
}

// SafeWindow is the geometry to save: never beyond the visible frame.
func SafeWindow(ctx context.Context, w config.Window, minW, minH int) config.Window {
	r := FitWindow(ctx, w, minW, minH)
	w.X, w.Y, w.Width, w.Height = r.Rect.X, r.Rect.Y, r.Rect.W, r.Rect.H
	return w
}
