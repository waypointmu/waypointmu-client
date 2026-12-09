//go:build darwin

// SPDX-License-Identifier: GPL-3.0-or-later

package main

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa -framework WebKit
#include "frameguard_darwin.h"
*/
import "C"

// screenIsolation reports that the web view takes nothing from a frame inside the page, so a
// package's screen may be shown (frameguard_darwin.m; waypointmu docs/adr/0006).
func screenIsolation() bool { return C.wpmuFrameGuardInstalled() != 0 }
