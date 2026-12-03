// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"runtime"

	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/menu/keys"
)

// buildMenu returns the native application menu. Items emit a `menu` event {action} the window
// handles. macOS: WaypointMU (About, Settings..., Hide, Quit) | Session | Edit | View | Window |
// Help. Windows and Linux: none here; the window draws its own menu bar.
func buildMenu(a *App) *menu.Menu {
	if runtime.GOOS != "darwin" {
		return nil
	}
	act := func(name string) menu.Callback {
		return func(*menu.CallbackData) { a.emitMenu(name) }
	}
	m := menu.NewMenu()
	m.Append(menu.AppMenu()) // About, Hide, Quit; "Settings..." (Cmd-,) is added natively (menu_darwin.m)
	session := m.AddSubmenu("Session")
	session.AddText("New Connection...", keys.CmdOrCtrl("n"), act("quick-connect"))
	session.AddText("Worlds...", keys.CmdOrCtrl("o"), act("worlds"))
	session.AddText("Connection Settings...", keys.CmdOrCtrl("i"), act("session-settings"))
	session.AddSeparator()
	session.AddText("Close Session", keys.CmdOrCtrl("w"), func(*menu.CallbackData) { go a.closeSession() })
	m.Append(menu.EditMenu())
	view := m.AddSubmenu("View")
	view.AddText("Find...", nil, act("search"))
	m.Append(menu.WindowMenu())
	help := m.AddSubmenu("Help")
	help.AddText("WaypointMU Help", nil, act("help"))
	help.AddText("Diagnostics...", nil, act("diagnostics"))
	return m
}

// closeSession closes the foreground session's tab (disconnecting it first).
func (a *App) closeSession() {
	e, err := a.engine()
	if err != nil {
		return
	}
	if _, fg := e.Sessions(); fg != "" {
		_ = e.Dismiss(fg)
	}
}
