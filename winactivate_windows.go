//go:build windows

package main

var procAllowSetForegroundWindow = user32.NewProc("AllowSetForegroundWindow")

// activatePID lets another WaypointMU process bring its window to the front: Windows only lets the
// foreground process do that, so it hands the right over first (the target then shows its window).
func activatePID(pid int) {
	if pid > 0 {
		procAllowSetForegroundWindow.Call(uintptr(pid))
	}
}
