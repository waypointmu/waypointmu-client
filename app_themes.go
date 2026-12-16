// SPDX-License-Identifier: GPL-3.0-or-later

package main

// Themes are JSON files in the themes folder (Preferences > Appearance), validated by the window.

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"github.com/waypointmu/waypointmu-client/internal/config"
	"github.com/waypointmu/waypointmu-client/internal/themes"
	engineThemes "github.com/waypointmu/waypointmu/themes"
)

func (a *App) themeMgr() (*themes.Manager, error) {
	cfg, err := a.config()
	if err != nil {
		return nil, err
	}
	if d := config.ExpandPath(cfg.Settings().ThemesDir); d != "" {
		return themes.New(d), nil
	}
	return themes.New(filepath.Join(cfg.Dir(), "themes")), nil
}

// ListThemes is every theme the player can choose: the standard ones and the valid files in the
// themes folder, with the files that were skipped and why.
func (a *App) ListThemes() (engineThemes.Set, error) {
	m, err := a.themeMgr()
	if err != nil {
		return engineThemes.Set{}, err
	}
	return m.Load(), nil
}

// ExportTheme asks where to save the theme as a file and writes it there. It returns the path, or
// "" when the player cancels.
func (a *App) ExportTheme(id string) (string, error) {
	m, err := a.themeMgr()
	if err != nil {
		return "", err
	}
	b, err := m.Export(id)
	if err != nil {
		return "", err
	}
	ctx := a.ctxValue()
	if ctx == nil {
		return "", errors.New("window is not ready")
	}
	p, err := wailsruntime.SaveFileDialog(ctx, wailsruntime.SaveDialogOptions{Title: "Export the theme", DefaultFilename: id + ".json",
		DefaultDirectory: downloadsDir(), Filters: []wailsruntime.FileFilter{{DisplayName: "Theme (*.json)", Pattern: "*.json"}}})
	if err != nil || p == "" {
		return "", err
	}
	return p, os.WriteFile(p, b, 0o644)
}

// ThemesDir is the folder the user's themes live in.
func (a *App) ThemesDir() (string, error) {
	m, err := a.themeMgr()
	if err != nil {
		return "", err
	}
	return m.Dir(), nil
}

// SaveTheme writes a theme (an import from Preferences) into the folder.
func (a *App) SaveTheme(id, json string) error {
	m, err := a.themeMgr()
	if err != nil {
		return err
	}
	if err := m.Save(id, json); err != nil {
		return err
	}
	a.emit("themes-changed", struct{}{})
	return nil
}

// DeleteTheme removes a theme from the folder.
func (a *App) DeleteTheme(id string) error {
	m, err := a.themeMgr()
	if err != nil {
		return err
	}
	if err := m.Delete(id); err != nil {
		return err
	}
	a.emit("themes-changed", struct{}{})
	return nil
}

// watchFolders tells the window when the themes folder changes, so an edit shows at once.
func (a *App) watchFolders(done <-chan struct{}) {
	go func() {
		t := time.NewTicker(time.Second)
		defer t.Stop()
		var lastT string
		started := false
		for {
			select {
			case <-done:
				return
			case <-t.C:
				var th string
				if m, err := a.themeMgr(); err == nil {
					th = dirSig(m.Dir())
				}
				if started && th != lastT {
					a.emit("themes-changed", struct{}{})
				}
				lastT, started = th, true
			}
		}
	}()
}

// dirSig is a cheap signature of a folder's files (names, sizes, times; one level of sub-folders).
func dirSig(dir string) string {
	var b strings.Builder
	ents, err := os.ReadDir(dir)
	if err != nil {
		return "!" + err.Error()
	}
	for _, e := range ents {
		if e.IsDir() {
			sub, err := os.ReadDir(filepath.Join(dir, e.Name()))
			if err != nil {
				continue
			}
			for _, f := range sub {
				if fi, err := f.Info(); err == nil && !f.IsDir() {
					fmt.Fprintf(&b, "%s/%s:%d:%d|", e.Name(), f.Name(), fi.Size(), fi.ModTime().UnixNano())
				}
			}
			continue
		}
		if fi, err := e.Info(); err == nil {
			fmt.Fprintf(&b, "%s:%d:%d|", e.Name(), fi.Size(), fi.ModTime().UnixNano())
		}
	}
	return b.String()
}
