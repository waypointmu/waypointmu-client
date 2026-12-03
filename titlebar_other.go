//go:build !windows && !darwin && (!linux || !cgo)

package main

// No native title bar to reach (other systems, or a Linux build without cgo, which Wails cannot make
// a window with anyway): the page's own layout is all there is.

func setFrameColours(string, titleBarColours) {}
func showSystemMenu()                         {}
func titleBarInset() int                      { return 0 }
func titleBarDoubleClickNative() bool         { return false }
func linuxButtonSide() string                 { return "right" }
func windowsBuildNumber() int                 { return 0 }
func linuxPreferDark(bool)                    {}
