//go:build !windows && !darwin && (!linux || !cgo)

package platform

// No native title bar to reach (other systems, or a Linux build without cgo, which Wails cannot make
// a window with anyway): the page's own layout is all there is.

func SetFrameColours(string, TitleBarColours) {}
func ShowSystemMenu()                         {}
func TitleBarInset() int                      { return 0 }
func TitleBarDoubleClickNative() bool         { return false }
func LinuxButtonSide() string                 { return "right" }
func WindowsBuildNumber() int                 { return 0 }
func LinuxPreferDark(bool)                    {}
