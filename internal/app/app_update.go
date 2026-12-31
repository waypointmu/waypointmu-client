// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

package app

import (
	"context"
	"fmt"
	"strings"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/waypointmu/waypointmu-client/internal/appupdate"
	"github.com/waypointmu/waypointmu/app/engine"
)

// The window's side of the program updating itself (Settings > General > Updates; /update and /restart are the
// same things typed). The engine holds the work (appupdate.Updater behind engine.AppUpdater); each of these may
// block on the network, which is fine on a binding.

// watchForUpdates looks shortly after the start, then whenever a day has passed, until the app ends.
func watchForUpdates(ctx context.Context, upd *appupdate.Updater, say func(string)) {
	wait := time.NewTimer(20 * time.Second)
	defer wait.Stop()
	for first := true; ; first = false {
		select {
		case <-ctx.Done():
			return
		case <-wait.C:
		}
		if first {
			upd.CheckAtStart(ctx, say)
		} else {
			upd.CheckDue(ctx, say)
		}
		wait.Reset(time.Hour)
	}
}

// OpenDownloadPage opens the download page in the browser.
func (a *App) OpenDownloadPage() {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	wailsruntime.BrowserOpenURL(ctx, appupdate.DownloadPage)
}

// UpdateInfo is where updates stand, with no network.
func (a *App) UpdateInfo() (engine.UpdateInfo, error) {
	e, err := a.engine()
	if err != nil {
		return engine.UpdateInfo{}, err
	}
	i, _ := pretendUpdate(e.UpdateInfo())
	return i, nil
}

// CheckForUpdate looks for a newer release.
func (a *App) CheckForUpdate() (engine.UpdateInfo, error) {
	e, err := a.engine()
	if err != nil {
		return engine.UpdateInfo{}, err
	}
	if i, pretending := pretendUpdate(e.UpdateInfo()); pretending {
		return i, nil // asks no server
	}
	return e.CheckForUpdate()
}

// InstallUpdate downloads the newest release, checks it and puts it in place; RestartApp then runs it.
func (a *App) InstallUpdate() (engine.UpdateInfo, error) {
	e, err := a.engine()
	if err != nil {
		return engine.UpdateInfo{}, err
	}
	return e.InstallUpdate()
}

// RestartPlan names the games a restart would end (the ones this program holds itself).
func (a *App) RestartPlan() ([]string, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.RestartPlan()), nil
}

// RestartApp starts the program again. Games it holds itself end, so without force it refuses while there are any.
func (a *App) RestartApp(force bool) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	if ends := e.RestartPlan(); len(ends) > 0 && !force {
		return fmt.Errorf("restarting would end %d game connection(s): %s", len(ends), strings.Join(ends, ", "))
	}
	return e.RestartApp()
}

// SetUpdateChannel picks "stable" or "prerelease".
func (a *App) SetUpdateChannel(channel string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetUpdateChannel(channel)
}

// SetUpdateAuto turns the daily look for an update on or off.
func (a *App) SetUpdateAuto(auto bool) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetUpdateAuto(auto)
}
