//go:build !windows && !darwin && !(linux && cgo)

package platform

// RequestAttention: no taskbar/dock hook on this platform (or on Linux built without cgo, which
// has no GTK window: only a cross-compile check builds that).
func RequestAttention(bool) {}
