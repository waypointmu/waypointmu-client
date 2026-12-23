// SPDX-License-Identifier: GPL-3.0-or-later

package app

// app_scripting.go: the bindings of Preferences > Scripting (language switches, Lua dialect,
// where script errors show, the installed libraries) and Preferences > Extensions.

import (
	"github.com/waypointmu/waypointmu/app/engine"
)

// engineWorld is the engine's name for a saved world ("" stays "": every world).
func (a *App) engineWorld(worldID string) (string, error) {
	if worldID == "" {
		return "", nil
	}
	cfg, err := a.config()
	if err != nil {
		return "", err
	}
	w, err := cfg.World(worldID)
	if err != nil {
		return "", err
	}
	return engine.WorldName(engine.WorldSpec{Name: w.Name, Host: w.Host, Port: w.Port}), nil
}

// Libraries lists the libraries the client needs and what is installed of each.
func (a *App) Libraries() ([]engine.LibEntry, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.Libraries()), nil
}

// CheckLibraryUpdates is Libraries with the registry's newest release of each.
func (a *App) CheckLibraryUpdates() ([]engine.LibEntry, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	l, err := e.CheckLibraryUpdates()
	return nonNil(l), err
}

// RegistryPackages lists everything the signed WaypointMU registry offers this client, with what is
// installed and what has an update (the Package Manager's Browse view). The list is never nil; a
// registry that cannot be read is an error that says so.
func (a *App) RegistryPackages() (engine.RegistryListing, error) {
	e, err := a.engine()
	if err != nil {
		return engine.RegistryListing{Items: []engine.RegistryItem{}}, err
	}
	l, err := e.RegistryPackages()
	l.Items = nonNil(l.Items)
	return l, err
}

// RegistryItemDetail is one registry package with what only its archive tells (the permissions it
// asks for and its changelog); the Package Manager's detail pane asks for it when a row is opened.
func (a *App) RegistryItemDetail(id string) (engine.RegistryItem, error) {
	e, err := a.engine()
	if err != nil {
		return engine.RegistryItem{}, err
	}
	return e.RegistryItemDetail(id)
}

// UpdateLibraries installs the newer library releases and uses them.
func (a *App) UpdateLibraries() ([]string, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	done, err := e.UpdateLibraries()
	return nonNil(done), err
}

// LibFolder is the folder downloaded libraries live in.
func (a *App) LibFolder() (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.LibFolder(), nil
}

// ScriptLog returns the Script log (Lua and JavaScript errors), oldest first.
func (a *App) ScriptLog() ([]engine.ScriptLogEntry, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.ScriptLog()), nil
}

// ClearScriptLog empties the Script log.
func (a *App) ClearScriptLog() error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	e.ClearScriptLog()
	return nil
}

// Extensions lists the client extensions for a saved world ("" = all worlds).
func (a *App) Extensions(worldID string) ([]engine.ExtView, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	w, err := a.engineWorld(worldID)
	if err != nil {
		return nil, err
	}
	return nonNil(e.Extensions(w)), nil
}

// SetExtension switches an extension in a saved world ("" = every world): "on", "off" or "default".
func (a *App) SetExtension(worldID, id, state string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	w, err := a.engineWorld(worldID)
	if err != nil {
		return err
	}
	return e.SetExtension(w, id, state)
}

// ReloadExtension stops and starts an extension in a saved world ("" = every world).
func (a *App) ReloadExtension(worldID, id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	w, err := a.engineWorld(worldID)
	if err != nil {
		return err
	}
	return e.ReloadExtension(w, id)
}

// SetExtensionDev loads an extension from a development folder ("" = its installed copy).
func (a *App) SetExtensionDev(id, dir string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetExtensionDev(id, dir)
}
