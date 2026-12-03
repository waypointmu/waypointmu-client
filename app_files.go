// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/itsnotyoutoday/waypointmu-client/internal/config"
)

// The file manager and the folder picker, per OS (from squatClient's app_files.go).

// shellCommand returns the command that shows path in the system file manager on goos. With
// selectFile the file itself is selected in its folder where the platform can do that (Finder,
// Explorer); elsewhere its folder is opened.
func shellCommand(goos, path string, selectFile bool) (string, []string) {
	switch goos {
	case "darwin":
		if selectFile {
			return "open", []string{"-R", path}
		}
		return "open", []string{path}
	case "windows":
		if selectFile {
			return "explorer", []string{"/select," + path}
		}
		return "explorer", []string{path}
	default: // Linux and the BSDs: freedesktop's xdg-open (no portable "select this file")
		if selectFile {
			return "xdg-open", []string{filepath.Dir(path)}
		}
		return "xdg-open", []string{path}
	}
}

// startShell runs the file manager without waiting for it (it is reaped in the background).
func startShell(path string, selectFile bool) error {
	name, args := shellCommand(runtime.GOOS, path, selectFile)
	cmd := exec.Command(name, args...)
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }() // explorer exits 1 even when it worked: the result is not an error
	return nil
}

// OpenFolder shows a folder in the system file manager (Finder, Explorer, the freedesktop file
// manager). Only a folder that exists is opened; "~" means the home folder.
func (a *App) OpenFolder(path string) error {
	p := config.ExpandPath(path)
	if st, err := os.Stat(p); err != nil || !st.IsDir() {
		return fmt.Errorf("%s is not a folder", path)
	}
	return startShell(p, false)
}

// PickFolder opens the native folder dialog and returns the chosen folder, or "" when cancelled.
func (a *App) PickFolder(title, start string) (string, error) {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return "", errors.New("window is not ready")
	}
	return wailsruntime.OpenDirectoryDialog(ctx, wailsruntime.OpenDialogOptions{
		Title: title, DefaultDirectory: config.ExpandPath(start), CanCreateDirectories: true,
	})
}
