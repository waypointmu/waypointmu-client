// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"runtime"
	"sync/atomic"

	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/menu/keys"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"github.com/waypointmu/waypointmu/ui/wm"
)

// buildMenu returns the native application menu. Items emit a `menu` event {action} which the
// window handles (state/controller.ts handleMenuAction), so the native menu and the in-window one
// (components/menu/MenuBar.tsx) do the same thing. The layout follows each platform's conventions:
//
//	macOS:           WaypointMU (About, Settings..., Hide, Quit) | Session | Edit | View | Window |
//	                 Help (About is in the application menu, as on every Mac)
//	Windows, Linux:  none here: the in-window menu bar (File | Edit | View | Help, About under Help)
//
// "Settings..." is the application's global settings; "Connection Settings..." is about the
// connection in the foreground tab.
func buildMenu(a *App) *menu.Menu { return buildMenuWith(a, nil, nil) }

// buildMenuWith is the native menu with the world menus of mm (app_menus.go); tips collects the
// hover texts of their items.
func buildMenuWith(a *App, mm *wm.MenuModel, tips *[]menuTip) *menu.Menu {
	if runtime.GOOS != "darwin" {
		// No native menu: the page draws its own menu bar, styled for the platform, so it looks
		// the same everywhere and is testable.
		return nil
	}
	if accessibleShell.Load() {
		return buildAccessibleMenu(a)
	}
	act := func(name string) menu.Callback {
		return func(*menu.CallbackData) { a.emitMenu(name) }
	}
	m := menu.NewMenu()
	m.Append(menu.AppMenu()) // About, Hide, Quit (Cmd-Q); "Settings..." (Cmd-,) is added natively, see menu_darwin.m

	session := m.AddSubmenu("Session")
	session.AddText("New Connection...", keys.CmdOrCtrl("n"), act("quick-connect"))
	session.AddText("Worlds...", keys.CmdOrCtrl("o"), act("worlds"))
	session.AddText("Connection Settings...", keys.CmdOrCtrl("i"), act("session-settings"))
	session.AddSeparator()
	// The engines this window attaches to (app_attach.go): pairing and the list, then Suspend and
	// Resume. The page owns the actions (as File > Suspend does on Windows and Linux): it calls
	// App.Suspend / App.Resume, which detach and re-attach every link (remote.Link).
	session.AddText("Relays...", nil, act("squatters"))
	session.AddText("Suspend (detach from relays)", keys.Combo("d", keys.CmdOrCtrlKey, keys.ShiftKey), act("suspend"))
	session.AddText("Resume", keys.Combo("r", keys.CmdOrCtrlKey, keys.ShiftKey), act("resume"))
	// What a relay tab shows is kept on this computer (app_relayhistory.go); the page opens the window
	// (controller.ts "relay-history"): the settings, Clear history. Local only: nothing here reads the cloud.
	session.AddText("Relay History...", nil, act("relay-history"))
	session.AddSeparator()
	session.AddText("Close Session", keys.CmdOrCtrl("w"), func(*menu.CallbackData) { go a.closeSession() })

	m.Append(menu.EditMenu()) // Undo/Redo, Cut, Copy, Paste, Select All (menu_darwin.m re-wires Undo/Redo)
	view := m.AddSubmenu("View")
	view.AddText("Find...", nil, act("search"))
	view.AddText("Object Editor", nil, act("editor")) // Cmd-E is handled by the page
	// Lua and JavaScript errors (Preferences > Scripting > Errors)
	if a.scriptLogOffered() {
		view.AddText("Script Log...", nil, act("scriptlog"))
	}
	// panel focus (waypointmu docs/design/13-ui-api.md): the page also takes Ctrl-O and the Ctrl-X keys
	view.AddSeparator()
	view.AddText("Next Panel", nil, act("winnav-next"))
	view.AddText("Previous Panel", nil, act("winnav-prev"))
	view.AddText("Back to World", nil, act("winnav-world"))
	view.AddText("Close Panel", nil, act("winnav-close"))
	view.AddText("Arrange Panel", nil, act("winnav-mode"))
	tools := m.AddSubmenu("Tools")
	tools.AddText("Developer Tools", keys.Combo("i", keys.CmdOrCtrlKey, keys.OptionOrAltKey), act("devtools"))
	tools.AddSeparator()
	// packages and libraries: what runs in the worlds (View keeps what shows or hides)
	tools.AddText("Packages...", nil, act("packages"))             // the foreground world's Package Manager
	tools.AddText("Widget Manager...", nil, act("widget-manager")) // the player's widgets (WidgetManager.tsx)
	tools.AddText("Libraries...", nil, act("libraries"))           // the script libraries dialog (download, status)
	tools.AddSeparator()
	tools.AddText("Report a Bug...", nil, act("bugreport")) // BugReportDialog.tsx; bugreport.go
	if tips == nil {
		tips = &[]menuTip{}
	}
	addWorldMenus(a, m, tools, mm, tips) // Tools > <world>, the world's own menus (app_menus.go)
	m.Append(menu.WindowMenu())          // Minimize, Zoom, Full Screen, ...
	help := m.AddSubmenu("Help")
	help.AddText("WaypointMU Help", nil, act("help"))
	help.AddText("Diagnostics...", nil, act("diagnostics"))
	help.AddText("Restart in Safe Mode", nil, func(*menu.CallbackData) { go a.RestartSafe() }) // no libraries or startup files: for repairs
	if diagLogAvailable {                                                                      // as squatClient with the log compiled out: no menu entry
		help.AddText("Send Diagnostics Log...", nil, act("diaglog"))
	}
	return m
}

// closeSession is Cmd-W. With a session open the page closes it (in the object editor the active
// object tab; an ended session is dismissed, a live one disconnected). With none open, Cmd-W
// quits, as in squatClient.
func (a *App) closeSession() {
	if e, err := a.engine(); err == nil {
		if l, _ := e.Sessions(); len(l) > 0 {
			a.emitMenu("close-session")
			return
		}
	}
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx != nil {
		wailsruntime.Quit(ctx)
	}
}

// scriptLogOffered is whether View > Script Log is listed: only while script errors are collected
// (Preferences > Scripting > Errors: the Script log window, or both).
func (a *App) scriptLogOffered() bool {
	cfg, err := a.config()
	if err != nil || cfg == nil {
		return false
	}
	where := cfg.Settings().ScriptErrors
	return where == "log" || where == "both"
}

// accessibleShell is whether the window is showing the accessible shell (Accessibility mode, the wp-screenreader package of
// waypointmu-ui-common). The page tells us with SetAccessibleShell; the native menu is rebuilt when it changes.
var accessibleShell atomic.Bool

// SetAccessibleShell tells the application that the window switched to (true) or from (false) the accessible shell. On macOS the
// native menu is rebuilt: the accessible shell has no File Manager, Object Editor, widgets, layouts, developer tools or Package
// Manager, so the menu does not list them (not greyed out: they are not there). The state is not stored and never sent anywhere.
func (a *App) SetAccessibleShell(on bool) {
	if accessibleShell.Swap(on) == on {
		return
	}
	if runtime.GOOS == "darwin" {
		a.applyNativeMenu()
	}
}

// AccessibleShell reports the state SetAccessibleShell was given (tests, and the page after a reload).
func (a *App) AccessibleShell() bool { return accessibleShell.Load() }

// buildAccessibleMenu is the native menu of the accessible shell: the application menu, Session (worlds and connections), Edit, View
// (find), Accessibility (the commands of the toolbar, with the same names), Window and Help. Items emit the same `menu` actions
// as the standard menu; the Accessibility ones are "a11y-<command>" (state/controller.ts runs /accessibility <command>).
func buildAccessibleMenu(a *App) *menu.Menu {
	act := func(name string) menu.Callback {
		return func(*menu.CallbackData) { a.emitMenu(name) }
	}
	m := menu.NewMenu()
	m.Append(menu.AppMenu()) // About, Hide, Quit; "Settings..." (Cmd-,) is added natively, see menu_darwin.m

	session := m.AddSubmenu("Session")
	session.AddText("New Connection...", keys.CmdOrCtrl("n"), act("quick-connect"))
	session.AddText("Worlds...", keys.CmdOrCtrl("o"), act("worlds"))
	session.AddText("Connection Settings...", keys.CmdOrCtrl("i"), act("session-settings"))
	session.AddSeparator()
	session.AddText("Close Session", keys.CmdOrCtrl("w"), func(*menu.CallbackData) { go a.closeSession() })

	m.Append(menu.EditMenu())
	view := m.AddSubmenu("View")
	view.AddText("Find...", nil, act("search"))

	acc := m.AddSubmenu("Accessibility")
	acc.AddText("Switch World...", nil, act("a11y-worlds"))
	acc.AddText("Quick Access...", keys.CmdOrCtrl("k"), act("a11y-quick"))
	acc.AddSeparator()
	acc.AddText("Review Output", nil, act("a11y-review"))
	acc.AddText("Read Last Lines", nil, act("a11y-last"))
	acc.AddText("Status", nil, act("a11y-status"))
	acc.AddText("Stop Speech", nil, act("a11y-stop"))
	acc.AddSeparator()
	acc.AddText("Accessibility Manager...", nil, act("a11y-manager"))

	m.Append(menu.WindowMenu())
	help := m.AddSubmenu("Help")
	help.AddText("WaypointMU Help", nil, act("help"))
	help.AddText("Report a Bug...", nil, act("bugreport"))
	return m
}
