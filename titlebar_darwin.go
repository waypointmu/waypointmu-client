//go:build darwin

package main

/*
#include "native_darwin.h"
*/
import "C"

// titleBarInset measures the traffic lights (points = CSS px in the web view).
func titleBarInset() int { return int(C.wpmuTitleBarInset()) }

// titleBarDoubleClickNative follows System Settings (zoom, minimise or nothing).
func titleBarDoubleClickNative() bool {
	C.wpmuTitleBarDoubleClick()
	return true
}

// setFrameColours: the title bar is the page's own (integrated) or transparent over the window's
// background (themed, set by applyTitleBarColours); the native parts follow light or dark.
func setFrameColours(_ string, c titleBarColours) {
	d := 0
	if c.Dark {
		d = 1
	}
	C.wpmuSetAppearance(C.int(d))
}

func showSystemMenu()         {}
func linuxButtonSide() string { return "right" }
func windowsBuildNumber() int { return 0 }
func linuxPreferDark(bool)    {}
