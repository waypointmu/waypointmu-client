//go:build !windows && !darwin && !(linux && cgo)

package main

// requestAttention: no taskbar/dock hook on this platform (or on Linux built without cgo, which
// has no GTK window: only a cross-compile check builds that).
func requestAttention(bool) {}
