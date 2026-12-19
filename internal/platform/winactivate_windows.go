//go:build windows

package platform

var procAllowSetForegroundWindow = user32.NewProc("AllowSetForegroundWindow")

// ActivatePID lets another WaypointMU process bring its window to the front: Windows only lets the
// foreground process do that, so it hands the right over first (the target then shows its window).
func ActivatePID(pid int) {
	if pid > 0 {
		procAllowSetForegroundWindow.Call(uintptr(pid))
	}
}
