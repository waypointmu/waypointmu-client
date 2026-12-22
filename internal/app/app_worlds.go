// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/app/engine"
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
//
// For a relay tab (no world id comes from the relay) it links the tab to a local world, localWorldId
// (app_relaylinks.go); worldID "" saves the session as a new local world, Via that relay.
func (a *App) SetSessionWorld(id, worldID string) error {
	if a.remote(id) != nil {
		return a.setRelaySessionWorld(id, worldID)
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
	return e.SetSessionWorld(id, w.ID, w.GameType, w.Name)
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

// WorldFileInfo is TinyFugue's world file, the one a bare /saveworld writes (frontend: WorldFileInfo).
type WorldFileInfo struct {
	Path string `json:"path"` // "" when WORLDFILE is not defined
	Name string `json:"name"` // its file name, for the "Save to" box
	// Shared: it is the world list's own file (worlds.tf in the data folder), which every save of
	// the World manager writes already, so there is nothing more to offer.
	Shared     bool `json:"shared"`
	Restricted bool `json:"restricted,omitempty"` // /restrict file forbids writing it
}

// WorldFile names TinyFugue's world file (WORLDFILE), for the World manager's "Save to" box.
func (a *App) WorldFile() (WorldFileInfo, error) {
	cfg, err := a.config()
	if err != nil {
		return WorldFileInfo{}, err
	}
	e, err := a.engine()
	if err != nil {
		return WorldFileInfo{}, err
	}
	path, restricted := e.WorldFile()
	return worldFileInfo(path, cfg.WorldFilePath(), restricted), nil
}

func worldFileInfo(path, shared string, restricted bool) WorldFileInfo {
	if path == "" {
		return WorldFileInfo{}
	}
	return WorldFileInfo{Path: path, Name: filepath.Base(path), Shared: sameFile(path, shared), Restricted: restricted}
}

// sameFile reports whether a and b name one file (the same path, or links to one file).
func sameFile(a, b string) bool {
	if filepath.Clean(a) == filepath.Clean(b) {
		return true
	}
	sa, errA := os.Stat(a)
	sb, errB := os.Stat(b)
	return errA == nil && errB == nil && os.SameFile(sa, sb)
}

// SaveWorldToWorldFile writes a saved world into TinyFugue's world file (WORLDFILE) in the format
// /saveworld writes, as wpmu's world form does: its line there is replaced (oldName: the world's
// name before a rename, whose line goes too) or appended, and the rest of the file stays. No
// password is written: the client keeps passwords in the OS keychain. It returns the file's path.
func (a *App) SaveWorldToWorldFile(worldID, oldName string) (string, error) {
	cfg, err := a.config()
	if err != nil {
		return "", err
	}
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	path, restricted := e.WorldFile()
	switch {
	case path == "":
		return "", errors.New("no world file: WORLDFILE is not defined")
	case restricted:
		return path, errors.New("file writes are restricted (/restrict)")
	}
	w, err := cfg.TFWorld(worldID)
	if err != nil {
		return path, err
	}
	var also []string
	if n := config.TFWorldName(oldName); n != "" && !strings.EqualFold(n, w.Name) {
		also = append(also, n)
	}
	return path, config.SaveWorldLine(path, w, also...)
}
