//go:build darwin

package main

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

// installWindowCycle makes Cmd-` and Cmd-Shift-` go round the app's window list (winlist.go).
func installWindowCycle() { C.wpmuInstallWindowCycle() }

// setNativeWindowMenu puts the window list at the end of the native Window menu.
func setNativeWindowMenu(items []winMenuItem) {
	cs := C.CString(windowMenuSpec(items))
	defer C.free(unsafe.Pointer(cs))
	C.wpmuSetWindowList(cs)
}

// activatePID hands the activation to another WaypointMU process.
func activatePID(pid int) {
	if pid > 0 {
		C.wpmuActivatePID(C.int(pid))
	}
}

//export goWindowCycle
func goWindowCycle(dir C.int) {
	// on the main thread, inside AppKit's event handling: hand over (see goEditAction)
	if h := currentWinHandler(); h != nil {
		go h.cycleWindow(int(dir))
	}
}

//export goWindowChoose
func goWindowChoose(i C.int) { go chooseWindowItem(int(i)) }

// windowMenuSpec is the list for wpmuSetWindowList: one item per line, action, title and checked
// separated by 0x1f.
func windowMenuSpec(items []winMenuItem) string {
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
