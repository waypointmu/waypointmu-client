// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"bufio"
	"encoding/json"
	"net"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/waypointmu/waypointmu/lang/js"
)

func ids(list []WindowEntry) []string {
	out := []string{}
	for _, w := range list {
		out = append(out, w.ID)
	}
	return out
}

// The registry keeps the opening order; a window registering again is updated in place; an old
// registration's end does not remove a window reopened under the same id; every change goes to
// every child (with its own id) and to onChange.
func TestWinRegistry(t *testing.T) {
	var r winRegistry
	var changes [][]string
	r.onChange = func(l []WindowEntry) { changes = append(changes, ids(l)) }
	got := map[string][]winMsg{}
	var mu sync.Mutex
	sender := func(id string) func(winMsg) error {
		return func(m winMsg) error {
			mu.Lock()
			got[id] = append(got[id], m)
			mu.Unlock()
			return nil
		}
	}
	r.register(WindowEntry{ID: "main", Kind: "main", Title: "WaypointMU", PID: 1}, nil)
	g := r.register(WindowEntry{ID: "help", Kind: "help", Title: "WaypointMU Help", PID: 2}, sender("help"))
	r.register(WindowEntry{ID: "panel:a/map", Kind: "panel", Title: "Map (a)", PID: 3}, sender("panel"))
	if want := []string{"main", "help", "panel:a/map"}; !reflect.DeepEqual(ids(r.list()), want) {
		t.Fatalf("order %v", ids(r.list()))
	}
	r.setTitle("help", "Help: /def")
	if w, _ := r.get("help"); w.Title != "Help: /def" {
		t.Fatalf("title %q", w.Title)
	}
	// the help window closes and opens again before the old channel's end is seen
	r.unregister("help", g)
	g2 := r.register(WindowEntry{ID: "help", Kind: "help", Title: "WaypointMU Help", PID: 4}, sender("help"))
	r.unregister("help", g) // the old channel ends: no effect
	if want := []string{"main", "panel:a/map", "help"}; !reflect.DeepEqual(ids(r.list()), want) {
		t.Fatalf("after reopen %v", ids(r.list()))
	}
	if w, _ := r.get("help"); w.PID != 4 {
		t.Fatalf("pid %d", w.PID)
	}
	r.unregister("help", g2)
	if want := []string{"main", "panel:a/map"}; !reflect.DeepEqual(ids(r.list()), want) {
		t.Fatalf("after close %v", ids(r.list()))
	}
	if len(changes) != 7 || !reflect.DeepEqual(changes[len(changes)-1], []string{"main", "panel:a/map"}) {
		t.Fatalf("changes %v", changes)
	}
	mu.Lock()
	defer mu.Unlock()
	last := got["panel"][len(got["panel"])-1]
	if last.Op != "list" || last.ID != "panel:a/map" || !reflect.DeepEqual(ids(last.List), []string{"main", "panel:a/map"}) {
		t.Fatalf("panel's last message %+v", last)
	}
	if m := got["help"][0]; m.Op != "list" || m.ID != "help" {
		t.Fatalf("help's first message %+v", m)
	}
}

// Cmd-` goes round the list in opening order; Cmd-Shift-` the other way.
func TestNextWindow(t *testing.T) {
	l := []WindowEntry{{ID: "main"}, {ID: "help"}, {ID: "devtools"}}
	for _, c := range []struct {
		from string
		dir  int
		want string
	}{
		{"main", 1, "help"}, {"help", 1, "devtools"}, {"devtools", 1, "main"},
		{"main", -1, "devtools"}, {"devtools", -1, "help"}, {"gone", 1, "main"},
	} {
		if w, ok := nextWindow(l, c.from, c.dir); !ok || w.ID != c.want {
			t.Errorf("from %s dir %d: %s %v, want %s", c.from, c.dir, w.ID, ok, c.want)
		}
	}
	if _, ok := nextWindow(l[:1], "main", 1); ok {
		t.Error("one window: nowhere to go")
	}
}

// The Window menu's list: Next and Previous Window first, then every window, this process's own
// checked; the same title twice gets a number.
func TestWindowMenuModel(t *testing.T) {
	l := []WindowEntry{
		{ID: "main", Title: "WaypointMU"},
		{ID: "panel:a/map", Title: "Map (a)"},
		{ID: "panel:a/map2", Title: "Map (a)"},
		{ID: "help", Title: ""},
	}
	got := windowMenuModel(l, "panel:a/map2")
	want := []winMenuItem{
		{Title: "Next Window", Shortcut: "Cmd+`", Action: "next"},
		{Title: "Previous Window", Shortcut: "Cmd+Shift+`", Action: "prev"},
		{Title: "WaypointMU", ID: "main", Action: "raise"},
		{Title: "Map (a)", ID: "panel:a/map", Action: "raise"},
		{Title: "Map (a) 2", ID: "panel:a/map2", Checked: true, Action: "raise"},
		{Title: "WaypointMU", ID: "help", Action: "raise"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

type fakeWinHandler struct {
	mu     sync.Mutex
	cycles []int
	raised []string
}

func (f *fakeWinHandler) cycleWindow(d int) {
	f.mu.Lock()
	f.cycles = append(f.cycles, d)
	f.mu.Unlock()
}
func (f *fakeWinHandler) raiseWindow(id string) {
	f.mu.Lock()
	f.raised = append(f.raised, id)
	f.mu.Unlock()
}

// A click on the native menu's item runs it by its place in the list last shown.
func TestChooseWindowItem(t *testing.T) {
	f := &fakeWinHandler{}
	winNative.mu.Lock()
	old := winNative.h
	winNative.h = f
	winNative.mu.Unlock()
	defer func() { winNative.mu.Lock(); winNative.h = old; winNative.mu.Unlock() }()
	showWindowMenu(windowMenuModel([]WindowEntry{{ID: "main"}, {ID: "help"}}, "main"))
	chooseWindowItem(0)
	chooseWindowItem(1)
	chooseWindowItem(3)
	chooseWindowItem(9) // out of range: nothing
	if !reflect.DeepEqual(f.cycles, []int{1, -1}) || !reflect.DeepEqual(f.raised, []string{"help"}) {
		t.Fatalf("cycles %v raised %v", f.cycles, f.raised)
	}
}

// A child keeps the list it is sent and asks the main window to raise the window Cmd-` goes to;
// it raises itself without asking when the target is its own window.
func TestWinChild(t *testing.T) {
	var sent []winMsg
	fronts := 0
	w := &winChild{kind: "help", title: "WaypointMU Help", pid: 42,
		send:  func(m winMsg) error { sent = append(sent, m); return nil },
		front: func() { fronts++ }}
	w.hello()
	w.setTitle("WaypointMU Help") // unchanged: not sent
	w.setTitle("Help: /def")      // sent
	w.handle(winMsg{Op: "list", ID: "help", List: []WindowEntry{{ID: "main", PID: 1}, {ID: "help", PID: 42}, {ID: "devtools", PID: 7}}})
	w.cycleWindow(1)
	w.cycleWindow(-1)
	w.raiseWindow("help")
	w.raiseWindow("nope")
	w.handle(winMsg{Op: "raise"})
	want := []winMsg{
		{Op: "hello", PID: 42, Kind: "help", Title: "WaypointMU Help"},
		{Op: "title", Title: "Help: /def"},
		{Op: "raise", ID: "devtools"},
		{Op: "raise", ID: "main"},
	}
	if !reflect.DeepEqual(sent, want) || fronts != 2 {
		t.Fatalf("sent %+v fronts %d", sent, fronts)
	}
}

// pipeReader collects what the main window writes to a child's end of a pipe.
func pipeReader(t *testing.T, c net.Conn, decode func([]byte) *winMsg) <-chan winMsg {
	t.Helper()
	ch := make(chan winMsg, 16)
	go func() {
		sc := bufio.NewScanner(c)
		for sc.Scan() {
			if m := decode(sc.Bytes()); m != nil {
				ch <- *m
			}
		}
		close(ch)
	}()
	return ch
}

func nextWin(t *testing.T, ch <-chan winMsg) winMsg {
	t.Helper()
	select {
	case m := <-ch:
		return m
	case <-time.After(5 * time.Second):
		t.Fatal("no window-list message")
	}
	return winMsg{}
}

// Over the help window's channel: its hello registers it after the main window, the list comes
// back to it with its id, the page is told ("windows"), a raise of another window is passed on,
// and the end of the channel takes it out of the list.
func TestWinListHelpChannel(t *testing.T) {
	a := NewApp()
	var mu sync.Mutex
	var events [][]string
	a.emitHook = func(name string, p any) {
		if name == "windows" {
			mu.Lock()
			events = append(events, ids(p.([]WindowEntry)))
			mu.Unlock()
		}
	}
	a.startWindowList()
	// a panel already out, to receive the help window's raise
	panelMsgs := make(chan winMsg, 16)
	a.wins.register(WindowEntry{ID: "panel:w/map", Kind: "panel", PID: 5},
		func(m winMsg) error { panelMsgs <- m; return nil })

	main, help := net.Pipe()
	done := make(chan struct{})
	go func() { a.readHelp(main); close(done) }()
	in := pipeReader(t, help, func(b []byte) *winMsg {
		var m helpMsg
		if json.Unmarshal(b, &m) != nil {
			return nil
		}
		return m.Win
	})
	write := func(m winMsg) {
		b, _ := json.Marshal(helpMsg{Win: &m})
		if _, err := help.Write(append(b, '\n')); err != nil {
			t.Fatal(err)
		}
	}
	write(winMsg{Op: "hello", PID: 99, Kind: "help", Title: "WaypointMU Help"})
	m := nextWin(t, in)
	if m.Op != "list" || m.ID != "help" || !reflect.DeepEqual(ids(m.List), []string{"main", "panel:w/map", "help"}) {
		t.Fatalf("list to help %+v", m)
	}
	write(winMsg{Op: "title", Title: "Help: /def"})
	if m := nextWin(t, in); m.List[2].Title != "Help: /def" {
		t.Fatalf("title %+v", m)
	}
	for len(panelMsgs) > 0 {
		<-panelMsgs
	}
	write(winMsg{Op: "raise", ID: "panel:w/map"})
	if m := nextWin(t, panelMsgs); m.Op != "raise" {
		t.Fatalf("panel got %+v", m)
	}
	help.Close()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("readHelp did not end")
	}
	if got := ids(a.WindowList()); !reflect.DeepEqual(got, []string{"main", "panel:w/map"}) {
		t.Fatalf("after close %v", got)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(events) == 0 || !reflect.DeepEqual(events[len(events)-1], []string{"main", "panel:w/map"}) {
		t.Fatalf("windows events %v", events)
	}
}

// Over a popped-out panel's channel: registered under its world and panel, out of the list when
// the window closes.
func TestWinListPanelChannel(t *testing.T) {
	a := NewApp()
	a.startWindowList()
	main, child := net.Pipe()
	p := &panelPop{info: PanelInfo{Session: "w", Window: "map", Title: "Map"}, conn: main, stream: make(chan panelWire, 4)}
	a.pops.pops = map[string]*panelPop{popKey("w", "map"): p}
	done := make(chan struct{})
	go func() { a.servePanelPop(p); close(done) }()
	in := pipeReader(t, child, func(b []byte) *winMsg {
		var m panelWire
		if json.Unmarshal(b, &m) != nil {
			return nil
		}
		return m.Win
	})
	b, _ := json.Marshal(panelWire{Win: &winMsg{Op: "hello", PID: 7, Kind: "panel", Title: "Map (w)"}})
	child.Write(append(b, '\n'))
	m := nextWin(t, in)
	if m.ID != "panel:w/map" || len(m.List) != 2 || m.List[1].Title != "Map (w)" || m.List[1].PID != 7 {
		t.Fatalf("list %+v", m)
	}
	child.Close()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("servePanelPop did not end")
	}
	if got := ids(a.WindowList()); !reflect.DeepEqual(got, []string{"main"}) {
		t.Fatalf("after close %v", got)
	}
}

// Cmd-` in the main window asks the next window's process to come forward.
func TestMainCycleWindow(t *testing.T) {
	a := NewApp()
	a.startWindowList()
	got := make(chan winMsg, 4)
	a.wins.register(WindowEntry{ID: "help", Kind: "help", PID: 0}, func(m winMsg) error { got <- m; return nil })
	for len(got) > 0 {
		<-got
	}
	a.CycleWindow(1)
	if m := nextWin(t, got); m.Op != "raise" {
		t.Fatalf("help got %+v", m)
	}
	a.RaiseWindow("nope") // unknown: nothing
	if len(got) != 0 {
		t.Fatal("an unknown window was raised")
	}
}

func TestPanelListTitle(t *testing.T) {
	if panelListTitle("Map", "Achaea") != "Map (Achaea)" || panelListTitle("Map", "") != "Map" {
		t.Fatal(panelListTitle("Map", "Achaea"))
	}
}

// The extensions' menu sections (the saved layouts) join the Window menu: a heading, the entries
// with a check on the one in effect, a separator, the fixed actions; empty sections add nothing.
func TestSectionMenuItems(t *testing.T) {
	secs := []js.MenuSection{
		{Package: "c/waypointmu/waypoint-favlayouts", ID: "recent", Title: "Layouts",
			Items:  []js.MenuSectionItem{{ID: "layout-0", Label: "Night", Checked: true}, {ID: "layout-1", Label: "Combat"}},
			Footer: []js.MenuSectionItem{{ID: "save", Label: "Save Layout..."}, {ID: "manage", Label: "Manage Layouts..."}}},
		{Package: "x/y", ID: "empty", Title: "Nothing"},
		{Package: "x/y", ID: "only-footer", Title: "Tools", Footer: []js.MenuSectionItem{{ID: "go", Label: "Go"}}},
	}
	f := "c/waypointmu/waypoint-favlayouts"
	want := []winMenuItem{
		{Action: "sep"}, {Title: "Layouts", Action: "head"},
		{Title: "Night", Checked: true, Action: "section", Pkg: f, Section: "recent", Entry: "layout-0"},
		{Title: "Combat", Action: "section", Pkg: f, Section: "recent", Entry: "layout-1"},
		{Action: "sep"},
		{Title: "Save Layout...", Action: "section", Pkg: f, Section: "recent", Entry: "save"},
		{Title: "Manage Layouts...", Action: "section", Pkg: f, Section: "recent", Entry: "manage"},
		{Action: "sep"}, {Title: "Tools", Action: "head"},
		{Title: "Go", Action: "section", Pkg: "x/y", Section: "only-footer", Entry: "go"},
	}
	if got := sectionMenuItems(secs, nil); !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
	if got := sectionMenuItems(nil, nil); len(got) != 0 {
		t.Fatalf("no sections: %+v", got)
	}
}

// Hidden launcher ids are left out of the native menu, a block with nothing left disappears, and the
// launcher items packages declare in their manifests are in it with their order and group.
func TestSectionMenuItemsHiddenAndManifest(t *testing.T) {
	secs := []js.MenuSection{
		{Package: "c/waypointmu/favlayouts", ID: "recent", Title: "Layouts", Order: 100,
			Items: []js.MenuSectionItem{{ID: "layout-0", Label: "Night"}, {ID: "layout-1", Label: "Combat"}}},
		{Package: "a/tools", ID: "manifest", Title: "Tools", Order: 50, Group: "g",
			Items: []js.MenuSectionItem{{ID: "map", Label: "Map", Command: "/map"}, {ID: "pm", Label: "Packages", Command: "packages"}}},
		{Package: "b/more", ID: "manifest", Title: "More", Order: 60, Group: "g",
			Items: []js.MenuSectionItem{{ID: "x", Label: "Extra", Command: "/x"}}},
		{Package: "c/only", ID: "manifest", Title: "Only", Order: 70, Items: []js.MenuSectionItem{{ID: "z", Label: "Zed", Command: "/z"}}},
	}
	got := sectionMenuItems(secs, []string{"a/tools/manifest/pm", "c/only/manifest/z", "c/waypointmu/favlayouts/recent/layout-0"})
	want := []winMenuItem{
		{Action: "sep"}, {Title: "Tools", Action: "head"}, // one block for the group "g", the first section's title
		{Title: "Map", Action: "section", Pkg: "a/tools", Section: "manifest", Entry: "map"},
		{Title: "Extra", Action: "section", Pkg: "b/more", Section: "manifest", Entry: "x"},
		{Action: "sep"}, {Title: "Layouts", Action: "head"}, // order 100 comes after the manifest blocks
		{Title: "Combat", Action: "section", Pkg: "c/waypointmu/favlayouts", Section: "recent", Entry: "layout-1"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
	if all := sectionMenuItems(secs, []string{"a/tools/manifest/map", "a/tools/manifest/pm", "b/more/manifest/x", "c/only/manifest/z",
		"c/waypointmu/favlayouts/recent/layout-0", "c/waypointmu/favlayouts/recent/layout-1"}); len(all) != 0 {
		t.Fatalf("everything hidden: %+v", all)
	}
}

// The command a manifest item names is found by package and item.
func TestManifestCommand(t *testing.T) {
	windowSections.mu.Lock()
	old := windowSections.list
	windowSections.list = []js.MenuSection{{Package: "a/tools", ID: "manifest", Items: []js.MenuSectionItem{{ID: "map", Command: "/map"}}, Footer: []js.MenuSectionItem{{ID: "pm", Command: "packages"}}}}
	windowSections.mu.Unlock()
	defer func() { windowSections.mu.Lock(); windowSections.list = old; windowSections.mu.Unlock() }()
	if c := manifestCommand("a/tools", "map"); c != "/map" {
		t.Fatalf("map %q", c)
	}
	if c := manifestCommand("a/tools", "pm"); c != "packages" {
		t.Fatalf("pm %q", c)
	}
	if c := manifestCommand("a/other", "map"); c != "" {
		t.Fatalf("other %q", c)
	}
}

// A click on a section's entry in the native menu runs that entry by its place in the list; the
// heading and separators do nothing.
func TestChooseSectionItem(t *testing.T) {
	f := &fakeWinHandler{}
	ran := make(chan [3]string, 4)
	winNative.mu.Lock()
	oldH, oldS := winNative.h, winNative.section
	winNative.h = f
	winNative.section = func(p, s, e string) { ran <- [3]string{p, s, e} }
	winNative.mu.Unlock()
	defer func() { winNative.mu.Lock(); winNative.h, winNative.section = oldH, oldS; winNative.mu.Unlock() }()
	items := append(windowMenuModel([]WindowEntry{{ID: "main"}}, "main"),
		sectionMenuItems([]js.MenuSection{{Package: "p", ID: "s", Title: "Layouts", Items: []js.MenuSectionItem{{ID: "a", Label: "A"}}}}, nil)...)
	showWindowMenu(items)
	for i := range items {
		chooseWindowItem(i)
	}
	select {
	case got := <-ran:
		if got != [3]string{"p", "s", "a"} {
			t.Fatalf("ran %v", got)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the entry did not run")
	}
	select {
	case got := <-ran:
		t.Fatalf("something else ran: %v", got)
	case <-time.After(100 * time.Millisecond):
	}
	if len(f.raised) != 1 || f.raised[0] != "main" {
		t.Fatalf("raised %v", f.raised)
	}
}
