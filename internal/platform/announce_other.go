//go:build !darwin

package platform

// No system announcement call is used outside macOS: the UI keeps speaking through its live region.
func announce(text string, priority int) bool { return false }

func announceAvailable() bool { return false }
