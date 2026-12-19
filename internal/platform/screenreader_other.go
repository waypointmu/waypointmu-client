//go:build !windows && !darwin && !linux

package platform

func screenReaderActive() bool { return false }
