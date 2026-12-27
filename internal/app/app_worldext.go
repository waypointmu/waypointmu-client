// SPDX-License-Identifier: GPL-3.0-or-later

package app

// app_worldext.go: the fields client-level extensions add to the world dialog (waypointmu
// lang/js api_worlds.go, wpmu.worlds). The values live in the saved world's record (config.World.Ext);
// the dialog asks WorldFields for what to draw.

import (
	"errors"
	"strings"

	"github.com/waypointmu/waypointmu-client/internal/attach"
	"github.com/waypointmu/waypointmu/lang/js"

	"github.com/waypointmu/waypointmu/app/config"
)

// WorldFields lists the fields the extensions contribute to the world dialog (an "Extensions"
// group), with their options resolved now. A select field's stored value is the world's
// ext["<key>"].
func (a *App) WorldFields(world string) ([]js.WorldField, error) {
	if world != "" {
		world = config.TFWorldName(world)
	}
	e, err := a.engine()
	if err != nil {
		return []js.WorldField{}, nil // no engine yet: no extensions yet
	}
	return e.WorldFieldsFor(world), nil
}

// appWorlds is the engine's view of the saved worlds (engine.WorldRecords).
type appWorlds struct{ a *App }

func (w appWorlds) find(world string) (config.World, *config.Store, error) {
	cfg, err := w.a.config()
	if err != nil {
		return config.World{}, nil, err
	}
	for _, x := range cfg.Worlds() {
		if strings.EqualFold(config.TFWorldName(x.Name), world) {
			return x, cfg, nil
		}
	}
	return config.World{}, nil, errors.New("no saved world " + world)
}

func (w appWorlds) WorldRefs() []js.WorldRef {
	cfg, err := w.a.config()
	if err != nil {
		return nil
	}
	var out []js.WorldRef
	for _, x := range cfg.Worlds() {
		out = append(out, js.WorldRef{Name: config.TFWorldName(x.Name), ID: x.ID, Group: x.Group, Host: x.Host, Port: x.Port})
	}
	return out
}

// WorldGameType is the game type the player saved for the world at host and port ("" none): what a
// relay's world goes by when the relay does not say.
func (w appWorlds) WorldGameType(host string, port int) string {
	cfg, err := w.a.config()
	if err != nil {
		return ""
	}
	return attach.SavedGameType(cfg.Worlds(), "", host, port)
}

func (w appWorlds) WorldExt(world, key string) (any, error) {
	x, _, err := w.find(world)
	if err != nil {
		return nil, err
	}
	return x.Ext[key], nil
}

func (w appWorlds) SetWorldExt(world, key string, v any) error {
	x, cfg, err := w.find(world)
	if err != nil {
		return err
	}
	if err := config.ValidWorldExt(map[string]any{key: v}); err != nil && v != nil {
		return err
	}
	return cfg.SetWorldExt(x.ID, key, v)
}

// MenuSections lists the sections client-level extensions put in the brand menu (also sent as the
// "menu-sections" event on every change).
func (a *App) MenuSections() ([]js.MenuSection, error) {
	e, err := a.engine()
	if err != nil {
		return []js.MenuSection{}, nil
	}
	return e.MenuSections(), nil
}

// RunMenuSection runs one entry of such a section.
func (a *App) RunMenuSection(pkg, section, item string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.RunMenuSection(pkg, section, item)
}

// Slots are the entries of the shell's slots (wpmu.ui.slot, wpmu.ui.bar) of the world a window
// session shows: the initial state; the "slots" event carries every change after it. A click on
// one of their buttons comes back through Activate on the tree "wpmu-slot".
func (a *App) Slots(session string) ([]js.SlotEntry, error) {
	e, err := a.engine()
	if err != nil {
		return []js.SlotEntry{}, nil // no engine yet: nothing in any slot yet
	}
	return e.Slots(session), nil
}

// ChromeCommands lists the command sets client-level extensions registered (wpmu.ui.commands); the
// "chrome-commands" event carries every change.
func (a *App) ChromeCommands() ([]js.ChromeCommandSet, error) {
	e, err := a.engine()
	if err != nil {
		return []js.ChromeCommandSet{}, nil
	}
	return e.ChromeCommands(), nil
}

// RunChromeCommand runs one contributed command (the player clicked its toolbar button or menu entry).
func (a *App) RunChromeCommand(pkg, set, item string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.RunChromeCommand(pkg, set, item)
}

// SetChromeInfo is the page telling the engine how its chrome looks now (platform, title bar, menu
// style, width class); wpmu.ui.chrome.info answers with it.
func (a *App) SetChromeInfo(info js.ChromeInfo) {
	if e, err := a.engine(); err == nil {
		e.SetChromeInfo(info)
	}
}

// LauncherHidden lists the launcher items the player hid ("<package>/<section>/<item>"); the
// "launcher-hidden" event carries every change. The native Window menu leaves them out as well.
func (a *App) LauncherHidden() ([]string, error) {
	e, err := a.engine()
	if err != nil {
		return []string{}, nil
	}
	return e.LauncherHidden(), nil
}

// SetLauncherHidden replaces the hidden list.
func (a *App) SetLauncherHidden(ids []string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetLauncherHidden(ids)
}
