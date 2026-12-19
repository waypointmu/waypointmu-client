//go:build windows

package platform

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

// The Windows frame: integrated is a frameless window (Wails keeps WS_OVERLAPPEDWINDOW, the DWM
// shadow and rounded corners, so Aero Snap, Win+Arrow and the edges' resizing stay) under the
// page's own caption buttons; themed colours the native caption through DWM (Windows 11); both set
// the immersive dark mode for the frame and the system menu. The colours follow the theme at run
// time (SetTitleBarColours).

var (
	dwmapi                    = windows.NewLazySystemDLL("dwmapi.dll")
	procDwmSetWindowAttribute = dwmapi.NewProc("DwmSetWindowAttribute")
	procGetSystemMenu         = user32.NewProc("GetSystemMenu")
	procTrackPopupMenu        = user32.NewProc("TrackPopupMenu")
	procEnableMenuItem        = user32.NewProc("EnableMenuItem")
	procSetMenuDefaultItem    = user32.NewProc("SetMenuDefaultItem")
	procGetCursorPos          = user32.NewProc("GetCursorPos")
	procIsZoomed              = user32.NewProc("IsZoomed")
	procPostMessageW          = user32.NewProc("PostMessageW")
	procSetForegroundWindow   = user32.NewProc("SetForegroundWindow")
)

const (
	dwmaUseImmersiveDarkModeOld = 19 // Windows 10 1809 to 1909
	dwmaUseImmersiveDarkMode    = 20 // Windows 10 2004 and later
	dwmaBorderColor             = 34 // Windows 11
	dwmaCaptionColor            = 35
	dwmaTextColor               = 36

	wmSysCommand    = 0x0112
	tpmReturnCmd    = 0x0100
	tpmRightButton  = 0x0002
	mfByCommand     = 0x0000
	mfEnabled       = 0x0000
	mfGrayed        = 0x0001
	scSize          = 0xF000
	scMove          = 0xF010
	scMinimize      = 0xF020
	scMaximize      = 0xF030
	scClose         = 0xF060
	scRestore       = 0xF120
	firstWin11Build = 22000
)

var winBuild = func() int {
	v := windows.RtlGetVersion()
	return int(v.BuildNumber)
}()

func WindowsBuildNumber() int { return winBuild }

func dwmSet(h uintptr, attr uint32, v uint32) {
	procDwmSetWindowAttribute.Call(h, uintptr(attr), uintptr(unsafe.Pointer(&v)), 4)
}

func SetFrameColours(mode string, c TitleBarColours) {
	h := mainWindow()
	if h == 0 {
		return
	}
	dark := uint32(0)
	if c.Dark {
		dark = 1
	}
	if winBuild >= 19041 {
		dwmSet(h, dwmaUseImmersiveDarkMode, dark)
	} else if winBuild >= 17763 {
		dwmSet(h, dwmaUseImmersiveDarkModeOld, dark)
	}
	if winBuild < firstWin11Build {
		return // no caption colours before Windows 11: the dark or light frame is what there is
	}
	caption, ok1 := colorRef(c.Caption)
	text, ok2 := colorRef(c.Text)
	border, ok3 := colorRef(c.Border)
	if mode == TitleBarThemed && ok1 && ok2 {
		dwmSet(h, dwmaCaptionColor, caption)
		dwmSet(h, dwmaTextColor, text)
	}
	if ok3 {
		dwmSet(h, dwmaBorderColor, border) // the thin window border, in both modes
	}
}

// ShowSystemMenu opens the window's system menu (Restore, Move, Size, Minimise, Maximise, Close) at
// the pointer, as a right-click on a native title bar does, and runs the chosen command.
func ShowSystemMenu() {
	h := mainWindow()
	if h == 0 {
		return
	}
	menu, _, _ := procGetSystemMenu.Call(h, 0)
	if menu == 0 {
		return
	}
	zoomed, _, _ := procIsZoomed.Call(h)
	state := func(on bool) uintptr {
		if on {
			return mfByCommand | mfEnabled
		}
		return mfByCommand | mfGrayed
	}
	procEnableMenuItem.Call(menu, scRestore, state(zoomed != 0))
	procEnableMenuItem.Call(menu, scMove, state(zoomed == 0))
	procEnableMenuItem.Call(menu, scSize, state(zoomed == 0))
	procEnableMenuItem.Call(menu, scMinimize, state(true))
	procEnableMenuItem.Call(menu, scMaximize, state(zoomed == 0))
	procEnableMenuItem.Call(menu, scClose, state(true))
	procSetMenuDefaultItem.Call(menu, scClose, 0)
	var pt struct{ X, Y int32 }
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	procSetForegroundWindow.Call(h)
	cmd, _, _ := procTrackPopupMenu.Call(menu, tpmReturnCmd|tpmRightButton, uintptr(pt.X), uintptr(pt.Y), 0, h, 0)
	if cmd != 0 {
		procPostMessageW.Call(h, wmSysCommand, cmd, 0)
	}
}

func TitleBarInset() int              { return 0 }
func TitleBarDoubleClickNative() bool { return false }
func LinuxButtonSide() string         { return "right" }
func LinuxPreferDark(bool)            {}
