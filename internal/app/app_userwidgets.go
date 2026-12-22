// SPDX-License-Identifier: GPL-3.0-or-later

package app

// app_userwidgets.go: the bindings of the Widget Manager and the header's + menu
// (internal/engine/userwidgets.go). Only the window calls them: they are the player's own clicks.

import (
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"github.com/waypointmu/waypointmu/app/engine"
	"github.com/waypointmu/waypointmu/widgetset"
)

// UserWidgets lists the player's widgets as a world sees them.
func (a *App) UserWidgets(world string) (engine.UserWidgets, error) {
	e, err := a.engine()
	if err != nil {
		return engine.UserWidgets{}, err
	}
	return e.UserWidgetList(world)
}

// UserWidgetSave writes a definition; replacing is its id before an edit, "" for a new one.
func (a *App) UserWidgetSave(d widgetset.Def, replacing string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.UserWidgetSave(d, replacing)
}

// UserWidgetDelete removes a definition and unloads its script.
func (a *App) UserWidgetDelete(id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.UserWidgetDelete(id)
}

// UserWidgetSwitch turns a widget on or off, in a world or (all) in every world.
func (a *App) UserWidgetSwitch(world, id string, on, all bool) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.UserWidgetSwitch(world, id, on, all)
}

// UserWidgetNewScript makes a starter script for a new widget; lang is "js" or "lua".
func (a *App) UserWidgetNewScript(id, lang string) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.UserWidgetNewScript(id, lang)
}

// UserWidgetScriptRead is a widget script's text.
func (a *App) UserWidgetScriptRead(path string) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.UserWidgetScriptRead(path)
}

// UserWidgetScriptSave writes a widget script and reloads it where it runs.
func (a *App) UserWidgetScriptSave(path, text string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.UserWidgetScriptSave(path, text)
}

// PickWidgetScript asks for a .js or .lua file; "" when cancelled.
func (a *App) PickWidgetScript() (string, error) {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return "", errNotReady
	}
	return wailsruntime.OpenFileDialog(ctx, wailsruntime.OpenDialogOptions{
		Title: "Choose a script for this widget",
		Filters: []wailsruntime.FileFilter{
			{DisplayName: "Scripts (*.js, *.lua)", Pattern: "*.js;*.lua"},
			{DisplayName: "All files", Pattern: "*"},
		},
	})
}

// UserWidgetApplyDefaults drops every override of a widget: the author's defaults again.
func (a *App) UserWidgetApplyDefaults(id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.UserWidgetApplyDefaults(id)
}

// UserWidgetKeepMine dismisses "the author's defaults changed"; the player's values stay.
func (a *App) UserWidgetKeepMine(id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.UserWidgetKeepMine(id)
}

// UserWidgetInstall installs the package of a widget from the package registry, the way "Install
// from URL or name" does: the player is asked first. Only the window's own click calls it.
func (a *App) UserWidgetInstall(world, id string) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.UserWidgetInstall(world, id)
}

// UserWidgetSetDefault switches a widget on or off in every world that made no choice of its own
// (it never changes a world's own choice).
func (a *App) UserWidgetSetDefault(id string, on bool) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.UserWidgetSetDefault(id, on)
}
