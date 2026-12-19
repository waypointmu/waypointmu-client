//go:build !darwin && !windows

package platform

// ActivatePID: the window system raises a window its process shows.
func ActivatePID(int) {}
