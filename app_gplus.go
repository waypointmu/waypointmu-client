// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"errors"

	"github.com/waypointmu/waypointmu/gplus"

	"github.com/waypointmu/waypointmu-client/internal/engine"
)

// The window's GMCP+ calls (internal/engine gplus*.go; frontend/src/gplus). A relay's world keeps
// its screens on the relay, so only this engine's sessions answer.

var errGplusRemote = errors.New("a relay's world has no GMCP+ screens here")

func (a *App) gplusEngine(id string) (*engine.Engine, error) {
	if a.remote(id) != nil {
		return nil, errGplusRemote
	}
	return a.engine()
}

// GplusState is a world's screens, with every picture.
func (a *App) GplusState(id string) (engine.GplusView, error) {
	e, err := a.gplusEngine(id)
	if errors.Is(err, errGplusRemote) {
		return engine.GplusView{Session: id}, nil
	}
	if err != nil {
		return engine.GplusView{Session: id}, err
	}
	return e.GplusState(id)
}

// GplusActivate is what the player did to a control.
func (a *App) GplusActivate(id string, ev gplus.Event) error {
	e, err := a.gplusEngine(id)
	if err != nil {
		return err
	}
	return e.GplusActivate(id, ev)
}

// GplusKey operates the control with a keyboard letter.
func (a *App) GplusKey(id, letter string) (bool, error) {
	e, err := a.gplusEngine(id)
	if err != nil {
		return false, err
	}
	return e.GplusKey(id, letter)
}

// GplusCatalogue lists the widgets offered where the player is.
func (a *App) GplusCatalogue(id string) ([]gplus.WidgetInfo, error) {
	e, err := a.gplusEngine(id)
	if err != nil {
		return []gplus.WidgetInfo{}, err
	}
	return e.GplusCatalogue(id)
}

// GplusArrange is one of the player's arrangement calls.
func (a *App) GplusArrange(id string, op engine.GplusOp) error {
	e, err := a.gplusEngine(id)
	if err != nil {
		return err
	}
	return e.GplusArrange(id, op)
}

// GplusWindow tells the presentation what the window is like.
func (a *App) GplusWindow(reducedMotion bool) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.GplusWindow(reducedMotion)
}

// DeveloperInfo is developer mode as the settings show it.
type DeveloperInfo struct {
	On      bool   `json:"on"`
	Warning string `json:"warning"`
}

// DeveloperMode reports it.
func (a *App) DeveloperMode() (DeveloperInfo, error) {
	e, err := a.engine()
	if err != nil {
		return DeveloperInfo{}, err
	}
	on, warning := e.DeveloperMode()
	return DeveloperInfo{On: on, Warning: warning}, nil
}

// SetDeveloperMode is the switch. Turning it on asks in the consent dialog.
func (a *App) SetDeveloperMode(world string, on bool) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetDeveloperMode(world, on)
}
