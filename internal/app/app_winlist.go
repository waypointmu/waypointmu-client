// SPDX-License-Identifier: GPL-3.0-or-later

package app

// app_winlist.go: the main process's side of the window list (winlist.go): it registers its own
// window first, takes the children's registrations over their channels, and raises windows for its
// Window menu, Cmd-`, and the children's requests.

import (
	"github.com/waypointmu/waypointmu-client/internal/platform"
	"github.com/waypointmu/waypointmu/lang/js"
	"os"
	"sync"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

const mainWindowID = "main"

// startWindowList registers the main window and makes this process's Window menu and Cmd-` the
// list's (startup).
func (a *App) startWindowList() {
	a.wins.mu.Lock()
	a.wins.onChange = func(list []WindowEntry) {
		a.emit("windows", list)
		a.showWindowMenuNow(list)
	}
	a.wins.mu.Unlock()
	winNative.mu.Lock()
	winNative.section = func(pkg, section, entry string) {
		if err := a.RunMenuSection(pkg, section, entry); err != nil {
			a.emit("notice", map[string]any{"level": "warn", "text": err.Error()})
		}
	}
	winNative.mu.Unlock()
	a.wins.register(WindowEntry{ID: mainWindowID, Kind: "main", Title: appName, PID: os.Getpid()}, nil)
	setWinHandler(a)
}

// windowSections are the menu sections extensions own, as the last "menu-sections" event gave them.
var windowSections struct {
	mu   sync.Mutex
	list []js.MenuSection
}

// showWindowMenuNow puts the window list and the extensions' menu sections (the layouts) in the
// native Window menu.
func (a *App) showWindowMenuNow(list []WindowEntry) {
	windowSections.mu.Lock()
	secs := windowSections.list
	windowSections.mu.Unlock()
	showWindowMenu(append(windowMenuModel(list, mainWindowID), sectionMenuItems(secs)...))
}

// sectionsEvent follows the engine's "menu-sections" event: the native Window menu is rebuilt with
// the new sections (the same data the WaypointMU dropdown draws).
func (a *App) sectionsEvent(name string, data any) {
	if name != "menu-sections" {
		return
	}
	secs, ok := data.([]js.MenuSection)
	if !ok {
		return
	}
	windowSections.mu.Lock()
	windowSections.list = secs
	windowSections.mu.Unlock()
	a.showWindowMenuNow(a.wins.list())
}

// WindowList is every open window of the app, in opening order (the page's Window menu on Windows
// and Linux; also the "windows" event).
func (a *App) WindowList() []WindowEntry { return a.wins.list() }

// RaiseWindow brings one of the app's windows to the front (the Window menu).
func (a *App) RaiseWindow(id string) { a.raiseWindow(id) }

// CycleWindow brings the next (dir > 0) or previous window of the list to the front (Ctrl-` in the
// page on Windows and Linux; Cmd-` natively on macOS).
func (a *App) CycleWindow(dir int) { a.cycleWindow(dir) }

func (a *App) cycleWindow(dir int) {
	if t, ok := nextWindow(a.wins.list(), mainWindowID, dir); ok {
		a.raiseWindow(t.ID)
	}
}

// raiseWindow is a request made in this (the active) process: it hands the activation over to the
// target's process and has that show its window.
func (a *App) raiseWindow(id string) {
	w, ok := a.wins.get(id)
	if !ok {
		return
	}
	if id == mainWindowID {
		a.frontMain()
		return
	}
	platform.ActivatePID(w.PID)
	if w.send != nil {
		_ = w.send(winMsg{Op: "raise"})
	}
}

// childRaise is a child's request: it has already handed the activation over (it was the active
// process); the target only has to show its window.
func (a *App) childRaise(id string) {
	w, ok := a.wins.get(id)
	if !ok {
		return
	}
	if id == mainWindowID {
		a.frontMain()
		return
	}
	if w.send != nil {
		_ = w.send(winMsg{Op: "raise"})
	}
}

// frontMain brings the main window to the front.
func (a *App) frontMain() {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return
	}
	wailsruntime.WindowUnminimise(ctx)
	wailsruntime.WindowShow(ctx)
	platform.ActivateProcess()
}

// winPeer is one child's channel, as the window list sees it: id is given by the channel (the help
// window's, DevTools', a panel's), send writes to it.
type winPeer struct {
	a    *App
	id   string
	send func(winMsg) error
	gen  int
}

func (a *App) winPeer(id string, send func(winMsg) error) *winPeer {
	return &winPeer{a: a, id: id, send: send}
}

// handle takes a window-list message from the child (on the channel's reading goroutine).
func (p *winPeer) handle(m winMsg) {
	switch m.Op {
	case "hello":
		p.gen = p.a.wins.register(WindowEntry{ID: p.id, Kind: m.Kind, Title: m.Title, PID: m.PID}, p.send)
	case "title":
		p.a.wins.setTitle(p.id, m.Title)
	case "raise":
		p.a.childRaise(m.ID)
	}
}

// closed takes the window out of the list (its channel ended).
func (p *winPeer) closed() {
	if p.gen > 0 {
		p.a.wins.unregister(p.id, p.gen)
	}
}

// panelWindowID is the list's id of a popped-out panel.
func panelWindowID(session, window string) string { return "panel:" + session + "/" + window }
