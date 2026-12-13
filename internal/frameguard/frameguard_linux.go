//go:build linux && desktop

// SPDX-License-Identifier: GPL-3.0-or-later

// Package frameguard keeps a frame inside the page away from the app's bound methods on Linux
// (frameguard_linux.c says how; waypointmu docs/adr/0006). Importing it is enough: the web view is
// guarded as Wails puts it in its window. A Wails or WebKitGTK upgrade must repeat the test in
// check/ (xvfb-run go test ./internal/frameguard/check, which needs a display).
package frameguard

/*
#cgo linux pkg-config: gtk+-3.0
#cgo !webkit2_41 pkg-config: webkit2gtk-4.0
#cgo webkit2_41 pkg-config: webkit2gtk-4.1
#include "frameguard_linux.h"
*/
import "C"

import "time"

func init() { C.wpmuFrameGuardHook() }

// Ready reports whether the web view is guarded. Wails puts the web view in its window at about the
// time the engine is made, so this waits (at most a few seconds) for that to have happened.
func Ready() bool {
	for i := 0; i < 1000; i++ {
		switch C.wpmuFrameGuardState() {
		case 1:
			return true
		case -1:
			return false
		}
		time.Sleep(5 * time.Millisecond)
	}
	return false
}
