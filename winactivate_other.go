//go:build !darwin && !windows

package main

// activatePID: the window system raises a window its process shows.
func activatePID(int) {}
