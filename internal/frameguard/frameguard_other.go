//go:build !(linux && desktop)

// SPDX-License-Identifier: GPL-3.0-or-later

package frameguard

// Ready is false: there is no guard here (a build without the desktop tag has no web view; macOS and Windows
// have their own: frameguard_darwin.m, frameguard_windows.go).
func Ready() bool { return false }
