//go:build !darwin && !windows && !linux

// SPDX-License-Identifier: GPL-3.0-or-later

package main

// screenIsolation is false: package screens are off on a system with no guard written for it
// (waypointmu docs/adr/0006). (macOS, Windows and Linux have their own: frameguard_darwin.go,
// frameguard_windows.go, frameguard_linux.go.)
func screenIsolation() bool { return false }
