//go:build !windows && !darwin && !linux

package platform

func SetBadge(int)                   {}
func Notify(title, body, _ string)   {}
func StartDesktop(func(string, any)) {}

// HelpProcessAccessory: only macOS gives every process a Dock icon.
func HelpProcessAccessory() {}

// ActivateProcess: the window system raises a shown window here.
func ActivateProcess() {}
