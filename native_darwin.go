//go:build darwin

package main

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa -framework UserNotifications
#include <stdlib.h>
#include "native_darwin.h"
*/
import "C"

import (
	"context"
	"os/exec"
	"unsafe"
)

func setBadge(n int) { C.wpmuSetBadge(C.int(n)) }

// helpProcessAccessory keeps the help window's process out of the Dock (an accessory app).
func helpProcessAccessory() { C.wpmuHelpAccessory() }

// activateProcess brings this process's window to the front.
func activateProcess() { C.wpmuActivate() }

// showQuietly puts this process's hidden window back without taking the keyboard from the app
// the player is in.
func showQuietly(context.Context) { C.wpmuShowQuietly() }

//export goNotifyClicked
func goNotifyClicked(session *C.char) { clickedNotification(C.GoString(session)) }

// notify posts a Notification Center banner. User notifications need an app bundle; a bare binary (go run, wails dev) falls back to
// a plain osascript notification, which cannot report clicks.
func notify(title, body, session string) {
	if C.wpmuHaveBundle() == 0 {
		script := `on run argv
display notification (item 2 of argv) with title (item 1 of argv)
end run`
		_ = exec.Command("osascript", "-e", script, title, body).Start()
		return
	}
	t, b, s := C.CString(title), C.CString(body), C.CString(session)
	defer C.free(unsafe.Pointer(t))
	defer C.free(unsafe.Pointer(b))
	defer C.free(unsafe.Pointer(s))
	C.wpmuNotify(t, b, s)
}

// startDesktop: nothing to start (the web view follows the system appearance itself).
func startDesktop(func(string, any)) {}
