// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/waypointmu/waypointmu-client/internal/attach"
	"github.com/waypointmu/waypointmu/app/config"
)

// The relay history spool (internal/attach/spool.go): what a relay tab shows is kept on this
// computer, in <data folder>/relay-history/relay-history.sqlite (0600) with its settings in
// <data folder>/relay-history.json.

// openRelaySpool opens the spool for the attach service. A file that was damaged is set aside
// and a new one made inside OpenSpool; if even that fails the service runs without a spool and
// the window is told once.
func (a *App) openRelaySpool(cfg *config.Store) *attach.Spool {
	sp, err := attach.OpenSpool(filepath.Join(cfg.Dir(), attach.SpoolDir), loadRelayHistorySettings(cfg.Dir()))
	if err != nil {
		a.emit("notice", map[string]string{"level": "warn", "text": "relay history could not be opened and is off: " + err.Error()})
	}
	for _, q := range sp.Quarantined() {
		a.emit("notice", map[string]string{"level": "warn", "text": "the saved relay history was damaged; it was set aside as " + q + " and a new one started"})
	}
	return sp
}

func loadRelayHistorySettings(dir string) attach.SpoolSettings {
	set := attach.DefaultSpoolSettings()
	if b, err := os.ReadFile(filepath.Join(dir, attach.SpoolSettingsFile)); err == nil {
		_ = json.Unmarshal(b, &set)
	}
	return set.Normalized()
}

// RelayHistorySettings are the relay history's settings (on by default; 5000 lines in memory,
// 10 MiB per tab, 100 MiB in all, 30 days).
func (a *App) RelayHistorySettings() attach.SpoolSettings {
	if cfg, err := a.config(); err == nil {
		return loadRelayHistorySettings(cfg.Dir())
	}
	return attach.DefaultSpoolSettings()
}

// SetRelayHistorySettings saves the settings and applies them to the open spool at once (turning
// it off stops new lines being kept; it does not delete what is kept: ClearRelayHistory does).
func (a *App) SetRelayHistorySettings(set attach.SpoolSettings) error {
	cfg, err := a.config()
	if err != nil {
		return err
	}
	set = set.Normalized()
	b, err := json.MarshalIndent(set, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(cfg.Dir(), attach.SpoolSettingsFile), b, 0o600); err != nil {
		return err
	}
	if at, err := a.attachSvc(); err == nil {
		at.SetSpoolSettings(set)
	}
	return nil
}

// ClearRelayHistory forgets the history kept for a local world (its id; also a relay record id,
// an address or a tab key), or all of it ("all"). It returns how many tabs it cleared.
func (a *App) ClearRelayHistory(world string) (int, error) {
	at, err := a.attachSvc()
	if err != nil {
		return 0, err
	}
	if world == "" {
		return 0, nil
	}
	if world == "all" {
		return at.ClearHistory(nil), nil
	}
	return at.ClearHistory(func(key string) bool { return attach.TabMatches(key, world) }), nil
}
