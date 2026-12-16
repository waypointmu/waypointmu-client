// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// userwidgets.go: the player's own widgets (waypointmu/widgetset) in this client: what /widget
// new|on|off|delete and the Widget Manager do, and how a script of theirs is loaded and unloaded.

import (
	"errors"
	"path/filepath"
	"strings"

	"github.com/waypointmu/waypointmu/gmcp"
	"github.com/waypointmu/waypointmu/lang/tf"
	"github.com/waypointmu/waypointmu/perm"
	"github.com/waypointmu/waypointmu/pkg/mpkg"
	"github.com/waypointmu/waypointmu/widgetset"
)

func (e *Engine) userWidgets() *widgetset.Set {
	if e.uw == nil {
		e.uw = widgetset.New(e.data, widgetHost{e})
	}
	return e.uw
}

type widgetHost struct{ e *Engine }

func isLua(path string) bool { return strings.EqualFold(filepath.Ext(path), ".lua") }

func (h widgetHost) LoadScript(world, path string) error {
	e := h.e
	if isLua(path) {
		rt := e.luaRuntime(world)
		if rt == nil {
			return errors.New(e.langOffNote("Lua", world))
		}
		if rt.Running() { // wpmu.use from a script of the same state: after that call
			e.loop.Post(srcEngine, func() {
				if rt := e.luaRuntime(world); rt != nil {
					_ = rt.LoadFile(path)
					e.afterTask()
				}
			})
			return nil
		}
		return rt.LoadFile(path) // the state reports the error too
	}
	if e.jsDisabled(world) {
		return errors.New(e.langOffNote("JS", world))
	}
	e.loadJS(world, path)
	return nil
}

func (h widgetHost) UnloadScript(world, path string) {
	e := h.e
	if isLua(path) {
		if !e.luaActive(world) {
			return
		}
		if rt, ok := e.sc.lua.Lookup(world); ok {
			rt.UnloadFile(path)
		}
		return
	}
	sc := e.sc
	if sc == nil {
		return
	}
	lk := world + "\x00" + path
	if _, ok := sc.loading[lk]; ok {
		sc.loading[lk] = false
	}
	if r := sc.files[world][path]; r != nil {
		delete(sc.files[world], path)
		r.Close()
	}
}

func (h widgetHost) ScriptLoaded(world, path string) bool {
	e := h.e
	if e.sc == nil {
		return false
	}
	if isLua(path) {
		if !e.luaActive(world) {
			return false
		}
		rt, ok := e.sc.lua.Lookup(world)
		return ok && rt.HasFile(path)
	}
	if e.sc.loading[world+"\x00"+path] {
		return true
	}
	return e.sc.files[world][path] != nil
}

func (h widgetHost) Packages() *mpkg.Manager { return h.e.pkgManager() }

func (h widgetHost) Worlds() []string {
	var out []string
	for name := range h.e.sessions {
		if name != "" && !isWindowID(name) {
			out = append(out, name)
		}
	}
	return out
}

func (e *Engine) syncUserWidgets(world string) {
	if world == "" || isWindowID(world) {
		return
	}
	for _, err := range e.userWidgets().Sync(world) {
		e.echo("% " + err.Error())
	}
}

func (e *Engine) userWidgetCommand(world, args string) (bool, int) {
	handled, n := e.userWidgets().Command(world, args, func() bool { return tf.PlayerTyped(e, args, "widget") }, e.echo)
	if handled {
		e.userWidgetsChanged()
	}
	return handled, n
}

func (e *Engine) userWidgetsChanged() { e.emitOnce("", "widgets-changed", map[string]any{}) }

func (e *Engine) userWidgetSaw(m gmcp.Message) {
	if len(e.userWidgets().Saw(m.Session, m.Package)) > 0 {
		e.userWidgetsChanged()
	}
}

func (e *Engine) jsUse(world string, p perm.Principal, id string) error {
	err := e.userWidgets().Use(world, id, p.Kind == perm.User)
	e.userWidgetsChanged()
	return err
}

func (e *Engine) luaUse(world, _ string, player bool, id string) error {
	err := e.userWidgets().Use(world, id, player)
	e.userWidgetsChanged()
	return err
}

// ---- the window's Widget Manager and + menu ----

// UserWidgets is every widget as world sees it, with the packages a new one could load.
type UserWidgets struct {
	World    string             `json:"world"`
	Widgets  []widgetset.Status `json:"widgets"`
	Packages []string           `json:"packages"`
}

// UserWidgetList lists the player's widgets for the window.
func (e *Engine) UserWidgetList(world string) (UserWidgets, error) {
	out := UserWidgets{World: world, Widgets: []widgetset.Status{}, Packages: []string{}}
	var err error
	if derr := e.Do(func() {
		var l []widgetset.Status
		if l, err = e.userWidgets().List(world); err == nil && l != nil {
			out.Widgets = l
		}
		for _, it := range e.pkgManager().LibraryItems() {
			if it.Kind == mpkg.KindWPK || it.Kind == mpkg.KindMudlet || mpkg.IsStdID(it.ID) {
				out.Packages = append(out.Packages, it.ID)
			}
		}
	}); derr != nil {
		return out, derr
	}
	return out, err
}

// UserWidgetSave writes a definition from the Widget Manager (the player's own click).
func (e *Engine) UserWidgetSave(d widgetset.Def, replacing string) error {
	var err error
	if derr := e.Do(func() {
		err = e.userWidgets().Define(d, replacing)
		e.userWidgetsChanged()
		e.afterTask()
	}); derr != nil {
		return derr
	}
	return err
}

// UserWidgetDelete removes a definition.
func (e *Engine) UserWidgetDelete(id string) error {
	var err error
	if derr := e.Do(func() {
		err = e.userWidgets().Delete(id)
		e.userWidgetsChanged()
		e.afterTask()
	}); derr != nil {
		return derr
	}
	return err
}

// UserWidgetSwitch turns a widget on or off in world, or with all in every world.
func (e *Engine) UserWidgetSwitch(world, id string, on, all bool) (string, error) {
	var msg string
	var err error
	if derr := e.Do(func() {
		if on {
			msg, err = e.userWidgets().On(world, id, all)
		} else {
			msg, err = e.userWidgets().Off(world, id, all)
		}
		e.userWidgetsChanged()
		e.afterTask()
	}); derr != nil {
		return "", derr
	}
	return msg, err
}

// UserWidgetNewScript makes a starter script file for a new widget and returns its path.
func (e *Engine) UserWidgetNewScript(id, lang string) (string, error) {
	return widgetset.NewScript(e.data, id, lang)
}
