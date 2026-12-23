// SPDX-License-Identifier: GPL-3.0-or-later

package app

// winlist.go: one window list for all of the app's windows. Wails v2 has one window per process, so
// the help window, the popped-out Developer Tools and every popped-out panel are processes of their
// own (helpwin.go, devtoolswin.go, panelwin.go). macOS sees each process as an app of its own: its
// Cmd-` and Window menu would only know the process's one window. So the main process keeps the
// registry of every open window, and each child takes part over the channel the main window
// already has with it (the "win" member of helpMsg, dtWire and panelWire):
//
//	child -> main  {"win":{"op":"hello","pid":123,"kind":"help","title":"WaypointMU Help"}}
//	child -> main  {"win":{"op":"title","title":"..."}}          its title changed
//	child -> main  {"win":{"op":"raise","id":"panel:mygame/map"}} bring that window to the front
//	main -> child  {"win":{"op":"list","id":"help","list":[...]}} the list, and which one is this
//	main -> child  {"win":{"op":"raise"}}                         come to the front
//
// A window leaves the list when its channel closes (its process ended).
//
// Order: the list is in the order the windows opened, the main window first, and Cmd-` (next) and
// Cmd-Shift-` (previous) go round it in that order. macOS itself cycles an app's windows front to
// back, which with Cmd-` repeated reaches every window in turn; a most-recently-used order would
// instead bounce between the last two windows on each press (Cmd-Tab gets around that only by
// watching the held Cmd key, which a window process cannot see across processes). Opening order is
// stable, reaches every window, matches the Window menu, and needs no focus tracking between
// processes.

import (
	"github.com/waypointmu/waypointmu-client/internal/platform"
	"github.com/waypointmu/waypointmu/lang/js"
	"slices"
	"sort"
	"strconv"
	"sync"
)

// WindowEntry is one window in the list (frontend: api/types.ts WindowEntry).
type WindowEntry struct {
	ID    string `json:"id"`    // "main", "help", "devtools", "panel:<world>/<panel>"
	Kind  string `json:"kind"`  // main, help, devtools, panel
	Title string `json:"title"` // as the Window menu shows it
	PID   int    `json:"pid"`
}

// winMsg is the window-list part of a child's channel.
type winMsg struct {
	Op    string        `json:"op"`
	PID   int           `json:"pid,omitempty"`
	Kind  string        `json:"kind,omitempty"`
	Title string        `json:"title,omitempty"`
	ID    string        `json:"id,omitempty"`
	List  []WindowEntry `json:"list,omitempty"`
}

// winReg is a registered window: send reaches its process (nil for the main window's own).
type winReg struct {
	WindowEntry
	gen  int
	send func(winMsg) error
}

// winRegistry is the main process's list of windows, in opening order.
type winRegistry struct {
	mu       sync.Mutex
	gen      int
	wins     []winReg
	onChange func(list []WindowEntry) // after every change, outside the lock
}

// register adds a window, or updates the one of that id in place; it returns the registration's
// generation, which unregister needs (a window reopened under the same id is a new registration).
func (r *winRegistry) register(e WindowEntry, send func(winMsg) error) int {
	r.mu.Lock()
	r.gen++
	g := r.gen
	if i := r.index(e.ID); i >= 0 {
		r.wins[i] = winReg{WindowEntry: e, gen: g, send: send}
	} else {
		r.wins = append(r.wins, winReg{WindowEntry: e, gen: g, send: send})
	}
	r.mu.Unlock()
	r.changed()
	return g
}

// unregister removes a window if gen is still its registration.
func (r *winRegistry) unregister(id string, gen int) {
	r.mu.Lock()
	i := r.index(id)
	if i < 0 || r.wins[i].gen != gen {
		r.mu.Unlock()
		return
	}
	r.wins = slices.Delete(r.wins, i, i+1)
	r.mu.Unlock()
	r.changed()
}

// setTitle changes a window's title.
func (r *winRegistry) setTitle(id, title string) {
	r.mu.Lock()
	i := r.index(id)
	if i < 0 || r.wins[i].Title == title {
		r.mu.Unlock()
		return
	}
	r.wins[i].Title = title
	r.mu.Unlock()
	r.changed()
}

func (r *winRegistry) index(id string) int {
	return slices.IndexFunc(r.wins, func(w winReg) bool { return w.ID == id })
}

// list is the windows in opening order.
func (r *winRegistry) list() []WindowEntry {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.listLocked()
}

func (r *winRegistry) listLocked() []WindowEntry {
	out := make([]WindowEntry, len(r.wins))
	for i, w := range r.wins {
		out[i] = w.WindowEntry
	}
	return out
}

// get is one window and how to reach it.
func (r *winRegistry) get(id string) (winReg, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if i := r.index(id); i >= 0 {
		return r.wins[i], true
	}
	return winReg{}, false
}

// changed sends every child the new list (each with its own id) and tells onChange.
func (r *winRegistry) changed() {
	r.mu.Lock()
	list := r.listLocked()
	peers := slices.Clone(r.wins)
	f := r.onChange
	r.mu.Unlock()
	for _, p := range peers {
		if p.send != nil {
			_ = p.send(winMsg{Op: "list", ID: p.ID, List: list})
		}
	}
	if f != nil {
		f(list)
	}
}

// nextWindow is the window after from in list (dir > 0) or before it (dir < 0), going round; from
// not in the list starts at the first window. ok is false with fewer than two windows.
func nextWindow(list []WindowEntry, from string, dir int) (WindowEntry, bool) {
	if len(list) < 2 {
		return WindowEntry{}, false
	}
	i := slices.IndexFunc(list, func(w WindowEntry) bool { return w.ID == from })
	if i < 0 {
		return list[0], true
	}
	step := 1
	if dir < 0 {
		step = -1
	}
	return list[(i+step+len(list))%len(list)], true
}

// winMenuItem is one item of the Window menu's window list.
type winMenuItem = platform.WinMenuItem

// windowMenuModel is the part of the Window menu the list adds in the process whose window is self:
// Next Window and Previous Window, then every window, in opening order, its own checked. Titles
// that appear more than once get a number so each item is told apart.
func windowMenuModel(list []WindowEntry, self string) []winMenuItem {
	out := []winMenuItem{
		{Title: "Next Window", Shortcut: "Cmd+`", Action: "next"},
		{Title: "Previous Window", Shortcut: "Cmd+Shift+`", Action: "prev"},
	}
	seen := map[string]int{}
	count := map[string]int{}
	for _, w := range list {
		count[w.Title]++
	}
	for _, w := range list {
		t := displayWorldName(w.Title)
		if t == "" {
			t = appName
		}
		if count[w.Title] > 1 {
			seen[w.Title]++
			if seen[w.Title] > 1 {
				t = t + " " + strconv.Itoa(seen[w.Title])
			}
		}
		out = append(out, winMenuItem{Title: t, ID: w.ID, Checked: w.ID == self, Action: "raise"})
	}
	return out
}

// ---- in every process: the native Window menu and Cmd-` ----

// winHandler is what this process does with its Window menu and Cmd-` (the main window's App or
// a child's winChild).
type winHandler interface {
	cycleWindow(dir int)
	raiseWindow(id string)
}

var winNative struct {
	mu      sync.Mutex
	h       winHandler
	items   []winMenuItem // the last list given to the native menu
	applied bool
	// section runs the entry of a menu section an extension owns (the layouts group of the Window menu)
	section func(pkg, section, entry string)
}

// setWinHandler makes h this process's handler of Cmd-` and the Window menu, and takes Cmd-`
// over from the system's own cycling (macOS; see winlist_darwin.m).
func setWinHandler(h winHandler) {
	winNative.mu.Lock()
	winNative.h = h
	winNative.mu.Unlock()
	platform.InstallWindowCycle()
}

func currentWinHandler() winHandler {
	winNative.mu.Lock()
	defer winNative.mu.Unlock()
	return winNative.h
}

// showWindowMenu puts the window list in this process's native Window menu (macOS).
func showWindowMenu(items []winMenuItem) {
	winNative.mu.Lock()
	winNative.items = items
	winNative.applied = true
	winNative.mu.Unlock()
	platform.SetNativeWindowMenu(items)
}

// sectionMenuItems is the part of the Window menu the extensions' menu sections add (the saved
// layouts, say, and the launcher items packages declare in their manifests): the sections sort by
// order and those of one group share a block, as the launcher draws them. Each block is a
// separator, a disabled heading (the block's heading, else the first section's title), the
// entries (a check on the one in effect), a separator and the fixed actions. Items the player hid
// ("<package>/<section>/<item>" in hidden, the launcher's own list) are left out, and a block with
// nothing left adds nothing.
func sectionMenuItems(sections []js.MenuSection, hidden []string) []winMenuItem {
	hide := make(map[string]bool, len(hidden))
	for _, h := range hidden {
		hide[h] = true
	}
	live := make([]js.MenuSection, 0, len(sections))
	for _, s := range sections {
		shown := func(in []js.MenuSectionItem) []js.MenuSectionItem {
			var out []js.MenuSectionItem
			for _, it := range in {
				if !hide[s.Package+"/"+s.ID+"/"+it.ID] {
					out = append(out, it)
				}
			}
			return out
		}
		s.Items, s.Footer = shown(s.Items), shown(s.Footer)
		if len(s.Items)+len(s.Footer) > 0 {
			live = append(live, s)
		}
	}
	sort.SliceStable(live, func(i, j int) bool { return live[i].Order < live[j].Order })
	type block struct {
		head string
		secs []js.MenuSection
	}
	var blocks []*block
	byGroup := map[string]*block{}
	for _, s := range live {
		if s.Group != "" {
			if b := byGroup[s.Group]; b != nil {
				b.secs = append(b.secs, s)
				if b.head == "" {
					b.head = s.Heading
				}
				continue
			}
		}
		b := &block{head: s.Heading, secs: []js.MenuSection{s}}
		if b.head == "" && s.Group == "" {
			b.head = s.Title
		}
		blocks = append(blocks, b)
		if s.Group != "" {
			byGroup[s.Group] = b
		}
	}
	var out []winMenuItem
	for _, b := range blocks {
		head := b.head
		if head == "" {
			head = b.secs[0].Title
		}
		out = append(out, winMenuItem{Action: "sep"}, winMenuItem{Title: head, Action: "head"})
		for _, s := range b.secs {
			entry := func(it js.MenuSectionItem) winMenuItem {
				return winMenuItem{Title: it.Label, Checked: it.Checked, Action: "section", Pkg: s.Package, Section: s.ID, Entry: it.ID}
			}
			for _, it := range s.Items {
				out = append(out, entry(it))
			}
			if len(s.Items) > 0 && len(s.Footer) > 0 {
				out = append(out, winMenuItem{Action: "sep"})
			}
			for _, it := range s.Footer {
				out = append(out, entry(it))
			}
		}
	}
	return out
}

// reapplyWindowMenu puts the last list back after the native menu was rebuilt.
func reapplyWindowMenu() {
	winNative.mu.Lock()
	items, ok := winNative.items, winNative.applied
	winNative.mu.Unlock()
	if ok {
		platform.SetNativeWindowMenu(items)
	}
}

// chooseWindowItem runs item i of the last list shown (the native menu's click).
func chooseWindowItem(i int) {
	winNative.mu.Lock()
	h := winNative.h
	var it winMenuItem
	ok := i >= 0 && i < len(winNative.items)
	if ok {
		it = winNative.items[i]
	}
	winNative.mu.Unlock()
	if !ok || h == nil {
		return
	}
	switch it.Action {
	case "next":
		h.cycleWindow(1)
	case "prev":
		h.cycleWindow(-1)
	case "sep", "head":
		// not clickable
	case "section":
		winNative.mu.Lock()
		run := winNative.section
		winNative.mu.Unlock()
		if run != nil {
			go run(it.Pkg, it.Section, it.Entry)
		}
	default:
		h.raiseWindow(it.ID)
	}
}

// ---- the child's side ----

// winChild is a child process's part in the window list.
type winChild struct {
	mu    sync.Mutex
	kind  string
	title string
	self  string
	list  []WindowEntry
	send  func(winMsg) error // to the main window
	front func()             // brings this process's window to the front
	pid   int
}

// hello registers the window with the main window (the channel is up).
func (w *winChild) hello() {
	w.mu.Lock()
	m := winMsg{Op: "hello", PID: w.pid, Kind: w.kind, Title: w.title}
	send := w.send
	w.mu.Unlock()
	if send != nil {
		_ = send(m)
	}
}

// setTitle changes the window's title in the list.
func (w *winChild) setTitle(t string) {
	w.mu.Lock()
	if t == w.title {
		w.mu.Unlock()
		return
	}
	w.title = t
	send := w.send
	w.mu.Unlock()
	if send != nil {
		_ = send(winMsg{Op: "title", Title: t})
	}
}

// handle takes a window-list message from the main window.
func (w *winChild) handle(m winMsg) {
	switch m.Op {
	case "list":
		w.mu.Lock()
		w.self, w.list = m.ID, m.List
		w.mu.Unlock()
		showWindowMenu(windowMenuModel(m.List, m.ID))
	case "raise":
		if w.front != nil {
			w.front()
		}
	}
}

func (w *winChild) cycleWindow(dir int) {
	w.mu.Lock()
	t, ok := nextWindow(w.list, w.self, dir)
	w.mu.Unlock()
	if ok {
		w.raiseWindow(t.ID)
	}
}

// raiseWindow brings window id to the front: this process is the active one, so it hands the
// activation over to the target's process (macOS only lets the active app do that) and asks the
// main window to have the target show its window.
func (w *winChild) raiseWindow(id string) {
	w.mu.Lock()
	self, send := w.self, w.send
	var target *WindowEntry
	for i := range w.list {
		if w.list[i].ID == id {
			target = &w.list[i]
		}
	}
	w.mu.Unlock()
	if target == nil {
		return
	}
	if id == self {
		if w.front != nil {
			w.front()
		}
		return
	}
	platform.ActivatePID(target.PID)
	if send != nil {
		_ = send(winMsg{Op: "raise", ID: id})
	}
}
