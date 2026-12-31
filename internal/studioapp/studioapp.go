// SPDX-License-Identifier: GPL-3.0-or-later

// Package studioapp finds an installed WaypointMU Studio and starts it on a folder. Studio is a
// separate program; this only looks in its usual places and at the path it records when it runs.
package studioapp

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

const (
	program = "waypointmu-studio"
	bundle  = "WaypointMU Studio.app"
)

// Find is the Studio program on this computer, "" when none is found.
func Find() string {
	for _, p := range append(usual(), recorded()) {
		if isFile(p) {
			return p
		}
	}
	return ""
}

func isFile(p string) bool {
	if !filepath.IsAbs(p) {
		return false
	}
	st, err := os.Stat(p)
	return err == nil && st.Mode().IsRegular()
}

// usual is where an installed Studio is.
func usual() []string {
	switch runtime.GOOS {
	case "darwin":
		dirs := []string{"/Applications"}
		if home, err := os.UserHomeDir(); err == nil {
			dirs = append(dirs, filepath.Join(home, "Applications"))
		}
		var out []string
		for _, d := range dirs {
			out = append(out, filepath.Join(d, bundle, "Contents", "MacOS", program))
		}
		return out
	case "windows":
		if d := os.Getenv("ProgramFiles"); d != "" {
			return []string{filepath.Join(d, "WaypointMU", "WaypointMU Studio", program+".exe")}
		}
		return nil
	}
	p, err := exec.LookPath(program)
	if err != nil {
		return nil
	}
	return []string{p}
}

// recorded is the program path Studio wrote beside its settings, which is how a Studio kept
// anywhere else (a download, an unpacked archive) is found.
func recorded() string {
	dir := strings.TrimSpace(os.Getenv("WAYPOINTMU_STUDIO_CONFIG_DIR")) // Studio's own override
	if dir == "" {
		d, err := os.UserConfigDir()
		if err != nil {
			return ""
		}
		dir = d
	}
	b, err := os.ReadFile(filepath.Join(dir, "WaypointMUStudio", "program.json"))
	if err != nil {
		return ""
	}
	var r struct {
		Path string `json:"path"`
	}
	if json.Unmarshal(b, &r) != nil {
		return ""
	}
	return r.Path
}

// command starts the Studio at path on the folder dir. A macOS application is started through the
// system, so that it comes forward as one the player opened.
func command(goos, path, dir string) *exec.Cmd {
	if app, _, ok := strings.Cut(path, ".app/Contents/MacOS/"); goos == "darwin" && ok {
		return exec.Command("/usr/bin/open", "-n", "-a", app+".app", "--args", "--open", dir)
	}
	return exec.Command(path, "--open", dir)
}

// Open starts the Studio at path on the folder dir.
func Open(path, dir string) error {
	cmd := command(runtime.GOOS, path, dir)
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
