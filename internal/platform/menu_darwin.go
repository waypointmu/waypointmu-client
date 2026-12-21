//go:build darwin

package platform

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa
#include <stdlib.h>
#include "menu_darwin.h"
*/
import "C"

import (
	"strings"
	"sync"
	"unsafe"
)

var (
	editMu   sync.Mutex
	editHook func(action string)
)

//export goEditAction
func goEditAction(action C.int) {
	editMu.Lock()
	h := editHook
	editMu.Unlock()
	if h == nil {
		return
	}
	name := ""
	switch action {
	case 0:
		name = "undo"
	case 1:
		name = "redo"
	case 2:
		name = "settings" // the application menu's Settings... item
	case 3:
		name = "about" // the application menu's About item
	case 4:
		name = "check-updates" // the application menu's Check for Updates... item
	default:
		return
	}
	// This runs on the main thread, inside AppKit's menu handling. Calling into Wails from here
	// (it runs JavaScript through a dispatch block) corrupted memory and crashed the app, so hand
	// over to another goroutine exactly as Wails does for its own menu callbacks.
	go h(name)
}

// FixEditMenu stops the native Edit menu from claiming Cmd+Z / Shift+Cmd+Z (WebKit's own undo
// does not know about the code editor's history, so the keys did nothing or undid something
// unrelated). The keys now reach the page; clicking the menu items routes through h.
func FixEditMenu(h func(action string)) {
	editMu.Lock()
	editHook = h
	editMu.Unlock()
	C.wpmuFixEditMenu()
}

// SetMenuTooltips gives the world menus' native items their hover text ("package X in world Y"):
// Wails does not set NSMenuItem tooltips on macOS.
func SetMenuTooltips(tips []MenuTip) {
	if len(tips) == 0 {
		return
	}
	var b strings.Builder
	for _, t := range tips {
		if t.Text == "" {
			continue
		}
		for _, p := range t.Path {
			b.WriteString(strings.NewReplacer("\x1f", " ", "\n", " ").Replace(p))
			b.WriteByte(0x1f)
		}
		b.WriteString(strings.ReplaceAll(t.Text, "\n", " "))
		b.WriteByte('\n')
	}
	cs := C.CString(b.String())
	defer C.free(unsafe.Pointer(cs))
	C.wpmuSetMenuTooltips(cs)
}
