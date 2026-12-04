// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"errors"

	"github.com/itsnotyoutoday/waypointmu-client/internal/config"
	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
)

// app_worlds.go: the world manager's bindings beyond list/save/delete (app.go): the game type of a
// connection, tying a quick connect to a saved world, and a world's pinned certificate.

// errAttached is what the per-connection calls say for a session of an attached engine: its
// settings are that engine's (/gametype there).
var errAttached = errors.New("this connection belongs to an attached engine: change it there")

// SetGameType chooses a connection's game type ("" or auto: detect again). This connection only;
// the world's own type is its gameType (SaveWorld).
func (a *App) SetGameType(id, gameType string) error {
	if a.remote(id) != nil {
		return errAttached
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetGameType(id, gameType)
}

// SetSessionWorld ties a quick connect to the world it was saved as.
func (a *App) SetSessionWorld(id, worldID string) error {
	if a.remote(id) != nil {
		return errAttached
	}
	cfg, err := a.config()
	if err != nil {
		return err
	}
	w, err := cfg.World(worldID)
	if err != nil {
		return err
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetSessionWorld(id, w.ID, w.GameType)
}

// WorldPinInfo is a world's pinned TLS certificate (frontend: WorldPin).
type WorldPinInfo struct {
	Fingerprint string `json:"fingerprint"`
	Host        string `json:"host,omitempty"`
	Port        string `json:"port,omitempty"`
	Added       int64  `json:"added,omitempty"` // ms since the epoch
}

// WorldPin returns the certificate pinned for a world (by its id), or nil when none is.
func (a *App) WorldPin(worldID string) (*WorldPinInfo, error) {
	w, e, err := a.worldAndEngine(worldID)
	if err != nil {
		return nil, err
	}
	p, ok := e.WorldPin(config.TFWorldName(w.Name))
	if !ok {
		return nil, nil
	}
	out := &WorldPinInfo{Fingerprint: p.Fingerprint, Host: p.Host, Port: p.Port}
	if !p.Added.IsZero() {
		out.Added = p.Added.UnixMilli()
	}
	return out, nil
}

// ForgetWorldPin drops a world's pinned certificate: the next connection pins again (pin mode).
func (a *App) ForgetWorldPin(worldID string) error {
	w, e, err := a.worldAndEngine(worldID)
	if err != nil {
		return err
	}
	return e.ForgetWorldPin(config.TFWorldName(w.Name))
}

func (a *App) worldAndEngine(worldID string) (config.World, *engine.Engine, error) {
	cfg, err := a.config()
	if err != nil {
		return config.World{}, nil, err
	}
	w, err := cfg.World(worldID)
	if err != nil {
		return config.World{}, nil, err
	}
	e, err := a.engine()
	if err != nil {
		return config.World{}, nil, err
	}
	return w, e, nil
}
