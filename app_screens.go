// SPDX-License-Identifier: GPL-3.0-or-later

package main

// app_screens.go: the bindings behind packages' screens (internal/engine/screens.go). They are
// reachable from the app's own page only: frameguard_darwin.m drops what a frame sends.

import "github.com/waypointmu/waypointmu-client/internal/engine"

// Screens lists the screens the worlds' packages offer.
func (a *App) Screens() ([]engine.ScreenInfo, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.Screens()), nil
}

// ScreenPage is the HTML of a screen, for the window to frame.
func (a *App) ScreenPage(session, pkg, id string) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.ScreenPage(session, pkg, id)
}

// OpenScreen is the player asking for a screen (Cmd-E, the menu): false when no package offers it.
func (a *App) OpenScreen(session, id, arg string) (bool, error) {
	e, err := a.engine()
	if err != nil {
		return false, err
	}
	return e.OpenScreen(session, id, arg)
}

// ScreenMessage passes JSON from a screen's frame to its package.
func (a *App) ScreenMessage(session, pkg, id, data string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.ScreenMessage(session, pkg, id, data)
}
