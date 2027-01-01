// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"log/slog"

	"github.com/waypointmu/waypointmu/ledger"
)

// recordRun notes which desktop client ran here last (the ledger's gui.lastRun), so that a change
// of version can be seen, and records this one.
func (a *App) recordRun(dir string) {
	used := ledger.UsedBefore(dir)
	l := ledger.Open(dir)
	previous := l.LastRun(ledger.GUI)
	if err := l.SetLastRun(ledger.GUI, version); err != nil {
		slog.Warn("recording the version that ran", "err", err)
	}
	a.mu.Lock()
	a.usedBefore, a.previousVersion = used, previous
	a.mu.Unlock()
}

// previousRun is the version of the desktop client that ran here before this start, and whether
// the data folder had been used at all.
func (a *App) previousRun() (version string, usedBefore bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.previousVersion, a.usedBefore
}
