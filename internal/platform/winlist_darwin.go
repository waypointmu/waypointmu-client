//go:build darwin

package platform

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa
#include <stdlib.h>
#include "winlist_darwin.h"
*/
import "C"

import (
	"strings"
	"unsafe"
)

// InstallWindowCycle makes Cmd-` and Cmd-Shift-` go round the app's window list (winlist.go).
func InstallWindowCycle() { C.wpmuInstallWindowCycle() }

// SetNativeWindowMenu puts the window list at the end of the native Window menu.
func SetNativeWindowMenu(items []WinMenuItem) {
	cs := C.CString(windowMenuSpec(items))
	defer C.free(unsafe.Pointer(cs))
	C.wpmuSetWindowList(cs)
}

// ActivatePID hands the activation to another WaypointMU process.
func ActivatePID(pid int) {
	if pid > 0 {
		C.wpmuActivatePID(C.int(pid))
	}
}

//export goWindowCycle
func goWindowCycle(dir C.int) {
	// on the main thread, inside AppKit's event handling: hand over (see goEditAction)
	if OnWindowCycle != nil {
		go OnWindowCycle(int(dir))
	}
}

//export goWindowChoose
func goWindowChoose(i C.int) {
	if OnWindowChoose != nil {
		go OnWindowChoose(int(i))
	}
}

// windowMenuSpec is the list for wpmuSetWindowList: one item per line, action, title and checked
// separated by 0x1f.
func windowMenuSpec(items []WinMenuItem) string {
	clean := strings.NewReplacer("\x1f", " ", "\n", " ", "\r", " ")
	var b strings.Builder
	for _, it := range items {
		b.WriteString(it.Action)
		b.WriteByte(0x1f)
		b.WriteString(clean.Replace(it.Title))
		b.WriteByte(0x1f)
		if it.Checked {
			b.WriteByte('1')
		} else {
			b.WriteByte('0')
		}
		b.WriteByte('\n')
	}
	return b.String()
}
