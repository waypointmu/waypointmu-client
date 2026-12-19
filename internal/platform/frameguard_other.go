//go:build !darwin && !windows && !linux

// SPDX-License-Identifier: GPL-3.0-or-later

package platform

// ScreenIsolation is false: package screens are off on a system with no guard written for it
// (waypointmu docs/adr/0006). (macOS, Windows and Linux have their own: frameguard_darwin.go,
// frameguard_windows.go, frameguard_linux.go.)
func ScreenIsolation() bool { return false }
