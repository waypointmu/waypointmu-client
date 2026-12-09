//go:build !darwin && !windows

// SPDX-License-Identifier: GPL-3.0-or-later

package main

// screenIsolation is false: package screens are off here until it is shown that a frame inside the
// page cannot reach the app's bound methods (waypointmu docs/adr/0006). WebKitGTK gives script
// message handlers to every frame without saying which frame spoke. (Windows has its own file,
// frameguard_windows.go.)
func screenIsolation() bool { return false }
