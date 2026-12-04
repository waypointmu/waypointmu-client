// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"context"
	"encoding/base64"
	"errors"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/itsnotyoutoday/waypointmu-client/internal/attach"
	"github.com/itsnotyoutoday/waypointmu-client/internal/config"
	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
)

// The window's calls for Mudlet mode and packages (internal/engine mudlet.go, packages.go). Each
// is a thin call on the engine.

// wailsClipboard is the system clipboard for Mudlet scripts.
type wailsClipboard struct{ ctx context.Context }

func (c wailsClipboard) ClipboardText() (string, bool) {
	s, err := wailsruntime.ClipboardGetText(c.ctx)
	return s, err == nil
}

func (c wailsClipboard) SetClipboardText(s string) error {
	return wailsruntime.ClipboardSetText(c.ctx, s)
}

// worldModes are the saved worlds' Mudlet choices for the engine, keyed by TF world name: what a
// package a game offers does (Preferences > Security). A world's lua_mode is its Lua dialect
// setting (Preferences > Scripting), else %lua_mode.
func worldModes(cfg *config.Store) (engine.WorldModes, map[string]engine.WorldModes) {
	global := engine.WorldModes{MudletPush: cfg.Settings().MudletPush, Commands: cfg.Settings().AddonCommands,
		UIPlace: cfg.Settings().UIPlace}
	if global.MudletPush == "" {
		global.MudletPush = "never"
	}
	by := map[string]engine.WorldModes{}
	for _, w := range cfg.Worlds() {
		if w.MudletPush != "" || len(w.AddonCommands) > 0 || w.UIPlace != "" || len(w.UIPlaceAllow) > 0 {
			by[config.TFWorldName(w.Name)] = engine.WorldModes{MudletPush: w.MudletPush, Commands: w.AddonCommands,
				UIPlace: w.UIPlace, UIPlaceAllow: w.UIPlaceAllow}
		}
	}
	return global, by
}

// AddonCommands lists a world's addon commands (the toolbar strip; waypointmu 16, 4.8).
func (a *App) AddonCommands(world string) ([]engine.AddonCommand, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.AddonCommands(world)), nil
}

// RunAddonCommand runs one (a click on its button).
func (a *App) RunAddonCommand(world string, id int) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.RunAddonCommand(world, id)
}

// RemoveAddonCommand removes one, whoever added it.
func (a *App) RemoveAddonCommand(world string, id int) (bool, error) {
	e, err := a.engine()
	if err != nil {
		return false, err
	}
	return e.RemoveAddonCommand(world, id), nil
}

// MudletLink is a click on a Mudlet link (echoLink, insertLink, a popup's entry).
func (a *App) MudletLink(id, href string, entry int) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.MudletLink(id, href, entry)
}

// MudletKey offers a key (Qt key code and modifiers) to the world's Mudlet key bindings.
func (a *App) MudletKey(id string, code, mods int) (bool, error) {
	e, err := a.engine()
	if err != nil {
		return false, err
	}
	return e.MudletKey(id, code, mods), nil
}

// MudletKeyBindings lists the keys ([Qt key code, modifiers]) the world's Mudlet key bindings take;
// the "mudletkeys" event brings changes.
func (a *App) MudletKeyBindings(id string) ([][2]int, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return e.MudletKeyBindings(id), nil
}

// MudletMetrics is the output pane's size in px and its character cell.
func (a *App) MudletMetrics(w, h int, charW, charH, fontPx float64) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	e.SetMudletMetrics(w, h, charW, charH, fontPx)
	return nil
}

// MudletFile returns a picture of the world's Mudlet home as a data URL.
func (a *App) MudletFile(id, path string) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.MudletFile(id, path)
}

// Packages of an attached world are its engine's (internal/attach packages.go): every binding
// below hands a "@<squatter>/<id>" world to the attach service, so the package installs and runs
// where the world's scripts run.

// Packages lists a world's packages.
func (a *App) Packages(world string) ([]engine.PkgInfo, error) {
	if r := a.remote(world); r != nil {
		l, err := r.PackageList(world)
		return nonNil(l), err
	}
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.PackageList(world)), nil
}

// PackageLeft is what a package that is not installed still has running in a world.
func (a *App) PackageLeft(world, name string) (map[string]int, error) {
	if r := a.remote(world); r != nil {
		return r.PackageLeft(world, name), nil
	}
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return e.PackageLeft(world, name), nil
}

// PackageAction enables, disables, reloads, uninstalls or updates a package.
func (a *App) PackageAction(world, action, name string) (string, error) {
	if r := a.remote(world); r != nil {
		return r.PackageAction(world, action, name)
	}
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.PackageAction(world, action, name)
}

// PackageInstall installs a package from a file, a URL or Mudlet's repository (asking first).
func (a *App) PackageInstall(world, arg, origin string) (string, error) {
	if r := a.remote(world); r != nil {
		return r.PackageInstall(world, arg, origin)
	}
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.PackageInstall(world, arg, origin)
}

// PackageInstallData installs a dropped package file given as base64.
func (a *App) PackageInstallData(world, name, b64 string) (string, error) {
	if r := a.remote(world); r != nil {
		b, err := base64.StdEncoding.DecodeString(b64)
		if err != nil {
			return "", errors.New("the dropped file could not be read")
		}
		return r.PackageInstallData(world, name, b)
	}
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.PackageInstallData(world, name, b64)
}

// PackageLink runs a folder or .xml in place as a package.
func (a *App) PackageLink(world, path string) (string, error) {
	if a.remote(world) != nil {
		return "", errors.New("a folder on this computer cannot be linked into an attached world: its scripts run on the engine it is attached from. Install the package there instead")
	}
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.PackageLink(world, path)
}

// PendingPackageConsents lists the install questions waiting for an answer.
func (a *App) PendingPackageConsents() ([]engine.PkgConsent, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	out := e.PendingPackageConsents()
	if s, err := a.attachSvc(); err == nil {
		out = append(out, s.PendingConsents()...)
	}
	return nonNil(out), nil
}

// AnswerPackageConsent answers an install question.
func (a *App) AnswerPackageConsent(id int, yes bool) error {
	if id >= attach.ConsentBase {
		s, err := a.attachSvc()
		if err != nil {
			return err
		}
		return s.AnswerConsent(id, yes)
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.AnswerPackageConsent(id, yes)
}

// MudletRepo is Mudlet's package repository (refresh downloads the index again).
func (a *App) MudletRepo(world string, refresh bool) (engine.RepoListing, error) {
	if r := a.remote(world); r != nil {
		return r.MudletRepo(world, refresh)
	}
	e, err := a.engine()
	if err != nil {
		return engine.RepoListing{}, err
	}
	return e.MudletRepo(world, refresh)
}

// MudletRepoIcon is a repository package's icon as a data URL.
func (a *App) MudletRepoIcon(world, name string) (string, error) {
	if r := a.remote(world); r != nil {
		return r.MudletRepoIcon(world, name)
	}
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.MudletRepoIcon(world, name)
}

// PackageWhere says where a world's packages install and run: on this computer, or on the engine
// an attached world runs on.
func (a *App) PackageWhere(world string) (attach.Where, error) {
	if r := a.remote(world); r != nil {
		return r.WhereFor(world), nil
	}
	return attach.Where{Text: "installs on this computer"}, nil
}

// MisplacedPackages are the packages installed on this computer for an attached world (older
// versions did that): they never run, since the world's scripts run on its engine.
func (a *App) MisplacedPackages(world string) ([]engine.PkgInfo, error) {
	r := a.remote(world)
	e, err := a.engine()
	if r == nil || err != nil {
		return []engine.PkgInfo{}, nil
	}
	return nonNil(r.Misplaced(e, world)), nil
}

// MisplacedPackageWorlds are the attached worlds with packages installed on this computer.
func (a *App) MisplacedPackageWorlds() ([]string, error) {
	s, err := a.attachSvc()
	e, eerr := a.engine()
	if err != nil || eerr != nil {
		return []string{}, nil
	}
	return nonNil(s.MisplacedWorlds(e.DataDir())), nil
}

// MovePackageToHost installs a misplaced package on the attached world's engine and removes the
// copy on this computer.
func (a *App) MovePackageToHost(world, name string) (string, error) {
	r := a.remote(world)
	if r == nil {
		return "", errors.New(world + " is not an attached world")
	}
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return r.MoveToHost(e, world, name)
}

// RemoveLocalPackage removes a misplaced package's copy on this computer without installing it
// anywhere.
func (a *App) RemoveLocalPackage(world, name string) (string, error) {
	if a.remote(world) == nil {
		return "", errors.New(world + " is not an attached world")
	}
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.PackageForget(world, name)
}

// PickPackageFile asks for a package file (.mpackage, .zip, .xml, .wpk); "" when cancelled.
func (a *App) PickPackageFile() (string, error) {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return "", errNotReady
	}
	return wailsruntime.OpenFileDialog(ctx, wailsruntime.OpenDialogOptions{
		Title: "Install a package",
		Filters: []wailsruntime.FileFilter{
			{DisplayName: "Packages (*.mpackage, *.zip, *.xml, *.wpk)", Pattern: "*.mpackage;*.zip;*.xml;*.wpk"},
			{DisplayName: "All files", Pattern: "*"},
		},
	})
}
