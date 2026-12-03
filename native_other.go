//go:build !windows && !darwin && !linux

package main

func setBadge(int)                   {}
func notify(title, body, _ string)   {}
func startDesktop(func(string, any)) {}

// helpProcessAccessory: only macOS gives every process a Dock icon.
func helpProcessAccessory() {}

// activateProcess: the window system raises a shown window here.
func activateProcess() {}
