// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"github.com/waypointmu/waypointmu/gplus"

	"github.com/waypointmu/waypointmu/app/engine"
)

// The window's GMCP+ calls (internal/engine gplus*.go; frontend/src/gplus). A relay's world is
// presented by this engine too (gplusrelay.go), so every tab is answered here.

func (a *App) gplusEngine(string) (*engine.Engine, error) { return a.engine() }

// GplusState is a world's screens, with every picture.
func (a *App) GplusState(id string) (engine.GplusView, error) {
	e, err := a.gplusEngine(id)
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

// GplusShown says whether the player sees the session's screen or widgets.
func (a *App) GplusShown(id string, shown bool) error {
	e, err := a.gplusEngine(id)
	if err != nil {
		return err
	}
	return e.GplusShown(id, shown)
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

// WidgetLayout is the player's arrangement of a world's widgets ("" when there is none). It is kept
// on this machine, also for a relay's world.
func (a *App) WidgetLayout(id string) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.WidgetLayout(id)
}

// SetWidgetLayout keeps it in the world's layout profile.
func (a *App) SetWidgetLayout(id, data string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetWidgetLayout(id, data)
}

// PackageTransfers is what is being downloaded from a game or has failed (the progress strip).
func (a *App) PackageTransfers() ([]engine.PackageTransfer, error) {
	e, err := a.engine()
	if err != nil {
		return []engine.PackageTransfer{}, err
	}
	return e.PackageTransfers(), nil
}

// PackageTransferOp is the strip's Cancel, Retry and Dismiss.
func (a *App) PackageTransferOp(session, op string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.PackageTransferOp(session, op)
}
