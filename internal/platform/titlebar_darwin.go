//go:build darwin

package platform

/*
#include "native_darwin.h"
*/
import "C"

// TitleBarInset measures the traffic lights (points = CSS px in the web view).
func TitleBarInset() int { return int(C.wpmuTitleBarInset()) }

// TitleBarDoubleClickNative follows System Settings (zoom, minimise or nothing).
func TitleBarDoubleClickNative() bool {
	C.wpmuTitleBarDoubleClick()
	return true
}

// SetFrameColours: the title bar is the page's own (integrated) or transparent over the window's
// background (themed, set by applyTitleBarColours); the native parts follow light or dark.
func SetFrameColours(_ string, c TitleBarColours) {
	d := 0
	if c.Dark {
		d = 1
	}
	C.wpmuSetAppearance(C.int(d))
}

func ShowSystemMenu()         {}
func LinuxButtonSide() string { return "right" }
func WindowsBuildNumber() int { return 0 }
func LinuxPreferDark(bool)    {}
