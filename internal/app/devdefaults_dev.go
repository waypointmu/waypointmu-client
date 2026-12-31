// SPDX-License-Identifier: GPL-3.0-or-later

//go:build devbuild

package app

import (
	"fmt"
	"os"
	"path/filepath"
)

// DevDefaults keeps a development build that was started without its test variables (from the Dock
// or by a wpmu:// link) away from the player's own things. main calls it before anything reads a
// folder, and the processes started from this one inherit what it sets.
//
// Without WPMU_HOME the test folder ~/wpmu-dev-test is both the data folder and the home folder.
// Without WPMU_ONLINE the stack file is dev-online.json in the data folder; with no such file
// nothing is talked to (online_dev.go).
func DevDefaults() {
	root := os.Getenv("WPMU_HOME")
	if root == "" {
		home, err := os.UserHomeDir()
		if err == nil {
			root = filepath.Join(home, "wpmu-dev-test")
			err = os.MkdirAll(root, 0o700)
		}
		if err != nil { // never carry on in the player's own folders
			fmt.Fprintln(os.Stderr, "WaypointMU development build: no test folder, not starting:", err)
			os.Exit(1)
		}
		for _, k := range []string{"WPMU_HOME", "HOME", "USERPROFILE"} {
			_ = os.Setenv(k, root)
		}
		for k, sub := range map[string]string{
			"APPDATA": "AppData/Roaming", "LOCALAPPDATA": "AppData/Local",
			"XDG_CONFIG_HOME": ".config", "XDG_DATA_HOME": ".local/share", "XDG_CACHE_HOME": ".cache",
		} {
			_ = os.Setenv(k, filepath.Join(root, filepath.FromSlash(sub)))
		}
	}
	if os.Getenv("WPMU_ONLINE") == "" {
		_ = os.Setenv("WPMU_ONLINE", filepath.Join(root, "dev-online.json"))
	}
}

// RegistersLinks: a development build does not take wpmu:// from the installed program on Windows
// and Linux unless WPMU_DEV_LINKS=1. (macOS registers from the bundle's Info.plist.)
func RegistersLinks() bool { return os.Getenv("WPMU_DEV_LINKS") == "1" }
