// SPDX-License-Identifier: GPL-3.0-or-later

package app

// app_menus.go: world menus in the window (waypointmu docs/design/25 3.6, 5.4). The engine keeps
// the model (internal/engine/menus.go) and sends it as the "menus" event on every change and every
// change of the world in front. On macOS the native menu bar is rebuilt from it (menu.go
// buildMenuWith): Tools > <world> with a submenu per package, the world's own top-level menus
// between Tools and Window, app-wide items appended to the app's menus; every package submenu ends
// with "Remove These Items..." (a native menu has no right-click). On Windows and Linux the page's
// own menu bar (components/menu/MenuBar.tsx) draws the same model, with right-click > Remove.

import (
	"encoding/json"
	"fmt"
	"github.com/waypointmu/waypointmu-client/internal/platform"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/menu/keys"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"github.com/waypointmu/waypointmu/app/engine"
	"github.com/waypointmu/waypointmu/ui/wm"
)

// ---- bound methods (frontend: api/wails.ts) ----

// MenuModel is the world menus' model for the world in front.
func (a *App) MenuModel() (wm.MenuModel, error) {
	e, err := a.engine()
	if err != nil {
		return wm.MenuModel{}, err
	}
	return e.MenuModel(), nil
}

// RunMenuItem runs a menu item or toolbar button (world "" for an app-wide one).
func (a *App) RunMenuItem(world string, id int) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.RunMenuItem(world, id)
}

// RemoveMenuItem is right-click > Remove on one menu item or toolbar button.
func (a *App) RemoveMenuItem(world string, id int) (bool, error) {
	e, err := a.engine()
	if err != nil {
		return false, err
	}
	return e.RemoveMenuItem(world, id), nil
}

// RemovePackageMenuItems removes every menu item a package ("" your scripts) added in a world.
func (a *App) RemovePackageMenuItems(world, pkg string) (int, error) {
	e, err := a.engine()
	if err != nil {
		return 0, err
	}
	return e.RemovePackageMenuItems(world, pkg), nil
}

// PackageData is a package's data folder in a world and what it holds.
func (a *App) PackageData(world, id string) (engine.PkgData, error) {
	e, err := a.engine()
	if err != nil {
		return engine.PkgData{}, err
	}
	return e.PackageData(world, id)
}

// OpenPackageData shows a package's data folder in a world in the file manager.
func (a *App) OpenPackageData(world, id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.OpenPackageData(world, id)
}

// ResetPackageData is "Reset this world's data" (the page asked first).
func (a *App) ResetPackageData(world, id string) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	return e.ResetPackageData(world, id)
}

// ---- the native menu (macOS) ----

var nativeMenu struct {
	mu    sync.Mutex
	model *wm.MenuModel
	last  string
	timer *time.Timer
}

// menusEvent follows the engine's "menus" event: on macOS the native menu is rebuilt (at most
// every 100ms, and only when the model changed).
func (a *App) menusEvent(name string, data any) {
	if name != "menus" || runtime.GOOS != "darwin" {
		return
	}
	m, ok := data.(wm.MenuModel)
	if !ok {
		return
	}
	b, _ := json.Marshal(m)
	nativeMenu.mu.Lock()
	defer nativeMenu.mu.Unlock()
	if string(b) == nativeMenu.last {
		return
	}
	nativeMenu.last, nativeMenu.model = string(b), &m
	if nativeMenu.timer != nil {
		nativeMenu.timer.Stop()
	}
	nativeMenu.timer = time.AfterFunc(100*time.Millisecond, a.applyNativeMenu)
}

func (a *App) applyNativeMenu() {
	nativeMenu.mu.Lock()
	mm := nativeMenu.model
	nativeMenu.mu.Unlock()
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return
	}
	var tips []menuTip
	wailsruntime.MenuSetApplicationMenu(ctx, buildMenuWith(a, mm, &tips))
	platform.FixEditMenu(a.emitMenu) // the rebuilt menu needs About, Settings... and the Edit fix again
	platform.SetMenuTooltips(tips)
	reapplyWindowMenu() // the window list (winlist.go) is not part of the Wails menu
}

// menuTip is the hover text of a native item, found by its path of titles.
type menuTip = platform.MenuTip

// addWorldMenus adds the model to the native menu bar m (built up to Tools): app-wide items, Tools >
// <world> and the world's own top-level menus, which so come before Window and Help.
func addWorldMenus(a *App, m *menu.Menu, tools *menu.Menu, mm *wm.MenuModel, tips *[]menuTip) {
	if mm == nil {
		return
	}
	// app-wide items: those with no menu path go in Tools; a menu of an existing title gets them
	// appended after a separator, a new title becomes a menu before Window
	for _, e := range mm.App {
		if e.Command != nil || e.Separator {
			addEntries(a, tools, []wm.MenuEntry{e}, []string{"Tools"}, tips, "")
			continue
		}
		if sub := findSubmenu(m, e.Title); sub != nil {
			sub.AddSeparator()
			addEntries(a, sub, e.Children, []string{e.Title}, tips, "")
			continue
		}
		sub := m.AddSubmenu(e.Title)
		addEntries(a, sub, e.Children, []string{e.Title}, tips, "")
	}
	if mm.Tools != nil {
		tools.AddSeparator()
		w := tools.AddSubmenu(displayWorldName(mm.Tools.Title))
		*tips = append(*tips, menuTip{Path: []string{"Tools", mm.Tools.Title}, Text: mm.Tools.Hover})
		for _, p := range mm.Tools.Children {
			path := []string{"Tools", mm.Tools.Title, p.Title}
			sub := w.AddSubmenu(p.Title)
			*tips = append(*tips, menuTip{Path: path, Text: p.Hover})
			addEntries(a, sub, p.Children, path, tips, mm.Focus)
			addRemove(a, sub, mm.Focus, p)
		}
	}
	for _, t := range mm.Top {
		sub := m.AddSubmenu(t.Title)
		*tips = append(*tips, menuTip{Path: []string{t.Title}, Text: t.Hover})
		addEntries(a, sub, t.Children, []string{t.Title}, tips, mm.Focus)
		addRemove(a, sub, mm.Focus, t)
	}
}

func findSubmenu(m *menu.Menu, title string) *menu.Menu {
	for _, it := range m.Items {
		if it.SubMenu != nil && strings.EqualFold(it.Label, title) {
			return it.SubMenu
		}
	}
	return nil
}

// addEntries adds model entries to a native menu.
func addEntries(a *App, to *menu.Menu, es []wm.MenuEntry, path []string, tips *[]menuTip, world string) {
	for _, e := range es {
		switch {
		case e.Separator:
			to.AddSeparator()
		case e.Command != nil:
			c := *e.Command
			run := func(*menu.CallbackData) {
				go func() {
					if err := a.RunMenuItem(c.World, c.ID); err != nil {
						a.emit("notice", map[string]any{"level": "warn", "text": err.Error()})
					}
				}()
			}
			acc := nativeAccel(c.Shortcut)
			var it *menu.MenuItem
			if c.Checked {
				it = to.AddCheckbox(c.Name, true, acc, run)
			} else {
				it = to.AddText(c.Name, acc, run)
			}
			it.Disabled = !c.Enabled
			*tips = append(*tips, menuTip{Path: append(append([]string{}, path...), c.Name), Text: e.Hover})
		default:
			p := append(append([]string{}, path...), e.Title)
			sub := to.AddSubmenu(e.Title)
			*tips = append(*tips, menuTip{Path: p, Text: e.Hover})
			addEntries(a, sub, e.Children, p, tips, world)
		}
	}
}

// addRemove ends a package's submenu with "Remove These Items...": a native menu has no
// right-click, so this is where the user hides a package's items (25 3.6).
func addRemove(a *App, to *menu.Menu, world string, e wm.MenuEntry) {
	pkg, ok := entryPackage(e)
	if !ok {
		return
	}
	who := "your scripts"
	if pkg != "" {
		who = "the package " + pkg
	}
	to.AddSeparator()
	to.AddText("Remove These Items…", nil, func(*menu.CallbackData) {
		go a.confirmRemoveMenus(world, pkg, who)
	})
}

// entryPackage is the package whose items an entry holds.
func entryPackage(e wm.MenuEntry) (string, bool) {
	if e.Command != nil {
		return e.Command.Package, true
	}
	for _, c := range e.Children {
		if p, ok := entryPackage(c); ok {
			return p, true
		}
	}
	return "", false
}

func (a *App) confirmRemoveMenus(world, pkg, who string) {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return
	}
	ans, err := wailsruntime.MessageDialog(ctx, wailsruntime.MessageDialogOptions{
		Type:          wailsruntime.QuestionDialog,
		Title:         "Remove menu items",
		Message:       fmt.Sprintf("Remove the menu items of %s in world %s? They come back when it adds them again (when it next loads).", who, world),
		Buttons:       []string{"Remove", "Cancel"},
		DefaultButton: "Cancel",
		CancelButton:  "Cancel",
	})
	if err != nil || ans != "Remove" {
		return
	}
	_, _ = a.RemovePackageMenuItems(world, pkg)
}

// nativeAccel is a one-step shortcut ("Ctrl+Shift+M", Qt's notation: Ctrl is Cmd on macOS, Meta
// the Control key) as a native accelerator; nil for none or a key sequence of several steps (the
// page handles those).
func nativeAccel(sc string) *keys.Accelerator {
	if sc == "" || strings.Contains(sc, ", ") {
		return nil
	}
	parts := strings.Split(sc, "+")
	key := parts[len(parts)-1]
	if key == "" {
		key = "plus"
	}
	var spec []string
	for _, m := range parts[:len(parts)-1] {
		switch m {
		case "Ctrl":
			spec = append(spec, "cmdorctrl")
		case "Alt":
			spec = append(spec, "optionoralt")
		case "Shift":
			spec = append(spec, "shift")
		case "Meta":
			spec = append(spec, "ctrl")
		}
	}
	switch strings.ToLower(key) {
	case "esc":
		key = "escape"
	case "del":
		key = "delete"
	case "pgup", "pageup":
		key = "page up"
	case "pgdown", "pagedown":
		key = "page down"
	}
	acc, err := keys.Parse(strings.Join(append(spec, key), "+"))
	if err != nil {
		return nil
	}
	return acc
}
