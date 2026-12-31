// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"log/slog"
	"os"
	"strings"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// instanceRunning looks for the mutex Wails' single-instance lock makes (wails v2.10).
func instanceRunning(id string) bool {
	name, err := windows.UTF16PtrFromString("wails-app-" + id + "sim")
	if err != nil {
		return false
	}
	h, err := windows.OpenMutex(windows.SYNCHRONIZE, false, name)
	if err != nil {
		return false
	}
	_ = windows.CloseHandle(h)
	return true
}

const (
	schemeKey  = `Software\Classes\wpmu`
	commandKey = schemeKey + `\shell\open\command`
	// marks a registration the program made for itself, which it may move or take away
	selfValue = "WaypointMUSelf"
)

// registerScheme registers the scheme for this user when the program was not installed (the bare
// .exe). A setup's registration for the machine is left to rule, and somebody else's is not touched.
func registerScheme() {
	if version == "dev" {
		return // a build from a checkout does not take over the player's links
	}
	own := false
	if k, err := registry.OpenKey(registry.CURRENT_USER, schemeKey, registry.QUERY_VALUE); err == nil {
		_, _, verr := k.GetStringValue(selfValue)
		k.Close()
		if verr != nil {
			return
		}
		own = true
	}
	if k, err := registry.OpenKey(registry.LOCAL_MACHINE, commandKey, registry.QUERY_VALUE); err == nil {
		k.Close()
		if own { // the user's key would hide the setup's
			for _, p := range []string{commandKey, schemeKey + `\shell\open`, schemeKey + `\shell`, schemeKey} {
				_ = registry.DeleteKey(registry.CURRENT_USER, p)
			}
		}
		return
	}
	exe, err := os.Executable()
	if err != nil || strings.HasPrefix(strings.ToLower(exe), strings.ToLower(os.TempDir())) {
		return // a copy run out of an archive will not be there later
	}
	set := func(path string, values map[string]string) error {
		k, _, err := registry.CreateKey(registry.CURRENT_USER, path, registry.SET_VALUE)
		if err != nil {
			return err
		}
		defer k.Close()
		for name, v := range values {
			if err := k.SetStringValue(name, v); err != nil {
				return err
			}
		}
		return nil
	}
	err = set(schemeKey, map[string]string{"": "URL:WaypointMU link", "URL Protocol": "", selfValue: "1"})
	if err == nil {
		err = set(commandKey, map[string]string{"": `"` + exe + `" --link "%1"`})
	}
	if err != nil {
		slog.Warn("registering wpmu links", "err", err)
	}
}
