// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"log/slog"
	"strings"

	"github.com/itsnotyoutoday/waypointmu/swp/wire"

	"github.com/itsnotyoutoday/waypointmu-client/internal/attach"
	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
)

// app_relayworlds.go: the World manager's relay groups (waypointmu docs/design/27). Each paired
// relay is a group showing the worlds defined on it, live (internal/attach worlds.go); an admin
// device edits them there, others only connect. A local group may hold a shortcut to a relay
// world: a local world whose Via is the relay and RelayWorld names the relay's world (Connect
// opens that world on the relay; a rename there renames the shortcut's target).

// RelayWorlds is a relay's worlds, groups and this device's role there.
func (a *App) RelayWorlds(relay string) (attach.RelayBook, error) {
	s, err := a.attachSvc()
	if err != nil {
		return attach.RelayBook{}, err
	}
	return s.RelayWorlds(relay)
}

// PutRelayWorld adds (baseRev 0) or changes a relay's world (admin devices only).
func (a *App) PutRelayWorld(relay string, req wire.WorldsPutReq) (wire.WorldsChange, error) {
	s, err := a.attachSvc()
	if err != nil {
		return wire.WorldsChange{}, err
	}
	return s.PutRelayWorld(relay, req)
}

// RenameRelayWorld renames a relay's world (admin devices only); a connected one stays connected.
func (a *App) RenameRelayWorld(relay string, req wire.WorldsRenameReq) (wire.WorldsChange, error) {
	s, err := a.attachSvc()
	if err != nil {
		return wire.WorldsChange{}, err
	}
	return s.RenameRelayWorld(relay, req)
}

// DeleteRelayWorld deletes a relay's world (admin devices only; not while it is connected there).
func (a *App) DeleteRelayWorld(relay string, req wire.WorldsDeleteReq) error {
	s, err := a.attachSvc()
	if err != nil {
		return err
	}
	return s.DeleteRelayWorld(relay, req)
}

// OpenRelayWorld opens a relay's world: its tab when the relay holds it connected, otherwise the
// relay connects it (/connect -r). The world comes to the front.
func (a *App) OpenRelayWorld(relay, name string) (engine.SessionInfo, error) {
	s, err := a.attachSvc()
	if err != nil {
		return engine.SessionInfo{}, err
	}
	in, err := s.OpenRelayWorld(relay, name)
	if err != nil {
		return in, err
	}
	if e, err := a.engine(); err == nil {
		_ = e.SetLastRelay(relay)
	}
	return in, nil
}

// relayWorldRenamed makes local shortcuts to a relay world follow its rename there.
func (a *App) relayWorldRenamed(r attach.RelayWorldRenamed) {
	cfg, err := a.config()
	if err != nil {
		return
	}
	changed := false
	for _, w := range cfg.Worlds() {
		if w.Via != r.Relay || !strings.EqualFold(w.RelayWorld, r.From) {
			continue
		}
		w.RelayWorld = r.To
		if _, err := cfg.SaveWorld(w); err != nil {
			slog.Warn("relay world shortcut", "world", w.Name, "err", err)
			continue
		}
		changed = true
	}
	if changed {
		a.emit("worlds", nil)
	}
}
