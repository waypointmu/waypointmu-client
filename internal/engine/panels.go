// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// panels.go: the player's layout of a world's window-manager panels in the WaypointMU Client
// (waypointmu docs/design/19-window-management.md): the GUI head's profile, loaded from
// panel-layouts/<world>.json (its "gui" lists; wpmu writes the "tui" ones) when the world's window
// manager is made, changed by the player's moves (dock, float, tab, hide, size) and saved at once.

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/itsnotyoutoday/waypointmu/hints"
	"github.com/itsnotyoutoday/waypointmu/ledger"
	"github.com/itsnotyoutoday/waypointmu/ui/wm"
)

// layoutsPath is a world's panel-layouts file in the shared data folder.
func (e *Engine) layoutsPath(world string) string { return wm.LayoutPath(e.data, world) }

// loadPanelProfile gives a new window manager the player's GUI layout for its world.
func (e *Engine) loadPanelProfile(world string, m *wm.WM) {
	m.SetProfile(guiHead, wm.LoadProfile(e.layoutsPath(world), wm.DefaultProfile, "gui"))
}

// savePanelProfile writes the GUI head's layout of a world.
func (e *Engine) savePanelProfile(world string, m *wm.WM) error {
	return wm.SaveProfile(e.layoutsPath(world), world, wm.DefaultProfile, "gui", m.Profile(guiHead), nil, time.Now())
}

// PanelPlace applies one of the player's layout moves to a window of a world: dock (arg left,
// right, top or bottom), float (arg "x,y,w,h" as fractions of the window, or "" for the centre),
// tab (arg the other window), untab, hide, show, reset, depth (arg cells), cycle (arg on or off).
// It pins the window and saves the layout.
func (e *Engine) PanelPlace(world, window, op, arg string) error {
	var err error
	derr := e.Do(func() {
		world := e.attKey(world) // an attached tab's own panels (attached.go)
		m := e.scr().wms[world]
		if m == nil {
			err = fmt.Errorf("no window manager for %s", world)
			return
		}
		var a any = arg
		switch op {
		case "depth":
			n, perr := strconv.ParseFloat(arg, 64)
			if perr != nil {
				err = fmt.Errorf("depth %q", arg)
				return
			}
			a = n
		case "cycle":
			a = arg == "on" || arg == "true"
		case "float":
			a = nil
			if r, ok := parseFrac(arg); ok {
				a = r
			}
		}
		if err = m.UserPlace(guiHead, window, op, a); err != nil {
			return
		}
		err = e.savePanelProfile(world, m)
		e.postLayout(world)
	})
	if derr != nil {
		return derr
	}
	return err
}

// parseFrac reads "x,y,w,h" (fractions of the window) into a float's box; the box is kept inside
// the window and at least 5% each way.
func parseFrac(s string) (wm.Rect, bool) {
	f := strings.Split(s, ",")
	if len(f) != 4 {
		return wm.Rect{}, false
	}
	var v [4]float64
	for i, x := range f {
		n, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		if err != nil {
			return wm.Rect{}, false
		}
		v[i] = n
	}
	w, h := min(max(v[2], 0.05), 1), min(max(v[3], 0.05), 1)
	x, y := min(max(v[0], 0), 1-w), min(max(v[1], 0), 1-h)
	return wm.Rect{X: x, Y: y, W: w, H: h}, true
}

// placePolicy is a world's ui_place for a game owner (waypointmu docs/design/19 §5.3): allow for
// a package the player chose "Always for this package" for, else the saved world's own setting,
// else the global one, else allow.
func (e *Engine) placePolicy(world, owner string) wm.Policy {
	v := e.mud.uiPlace
	if m, ok := e.mud.worldModes[world]; ok {
		if slices.Contains(m.UIPlaceAllow, owner) {
			return wm.PolicyAllow
		}
		if strings.TrimSpace(m.UIPlace) != "" {
			v = m.UIPlace
		}
	}
	return wm.ParsePolicy(strings.ToLower(strings.TrimSpace(v)))
}

// PanelView is one of a world's panels as the window lists it besides its layout: its state
// (shown, hidden, pending, minimised) and its attention flag, which the layout does not carry.
type PanelView struct {
	Window        string `json:"window"`
	Key           string `json:"key"`
	Owner         string `json:"owner"`
	Title         string `json:"title"`
	State         string `json:"state"`
	HiddenByUser  bool   `json:"hiddenByUser,omitempty"`
	Pinned        bool   `json:"pinned,omitempty"`
	Attention     string `json:"attention,omitempty"` // activity | request | urgent
	AttentionText string `json:"attentionText,omitempty"`
	Count         int    `json:"count,omitempty"`
	Since         int64  `json:"since,omitempty"` // when it was flagged, Unix ms (^X a goes to the oldest)
}

// PanelsMsg is the window's "model.panels" event: a world's panels after each layout.
type PanelsMsg struct {
	Session string      `json:"session"`
	Panels  []PanelView `json:"panels"`
}

// panelsView lists a world's panels for the GUI head (the console left out).
func panelsView(world string, m *wm.WM) PanelsMsg {
	out := PanelsMsg{Session: world, Panels: []PanelView{}}
	for _, p := range m.Panels("engine", guiHead) {
		if p.ID == wm.ConsoleID {
			continue
		}
		v := PanelView{Window: p.ID, Key: p.Key, Owner: p.Owner, Title: p.Title, State: string(p.State),
			HiddenByUser: p.HiddenByUser, Pinned: p.Pinned, Attention: p.Attention}
		if s, ok := m.Attention().Get(p.Key); ok {
			v.AttentionText, v.Count, v.Since = s.Text, s.Count, s.Since.UnixMilli()
		}
		out.Panels = append(out.Panels, v)
	}
	return out
}

// AcceptPanels shows every pending panel of an owner in a world (the pending notice's "Always for
// this package"; the window saves the owner in the world's uiPlaceAllow).
func (e *Engine) AcceptPanels(world, owner string) error {
	var err error
	derr := e.Do(func() {
		world := e.attKey(world) // an attached tab's own panels (attached.go)
		m := e.scr().wms[world]
		if m == nil {
			err = fmt.Errorf("no window manager for %s", world)
			return
		}
		for _, p := range m.Panels("engine", guiHead) {
			if p.Owner == owner && p.State == wm.StatePending {
				if err = m.UserPlace(guiHead, p.ID, "show", nil); err != nil {
					return
				}
			}
		}
		err = e.savePanelProfile(world, m)
		e.postLayout(world)
	})
	if derr != nil {
		return derr
	}
	return err
}

// HintSettings are the hint strip's switches, kept in state.json's "gui" section (hints.mode,
// hints.categories) like wpmu's in "tui" (waypointmu docs/design/19 §8.5).
type HintSettings struct {
	Mode       string          `json:"mode"`
	Categories map[string]bool `json:"categories"` // false: the category is off
}

// HintSettings reads them (auto and every category on when nothing is saved).
func (e *Engine) HintSettings() HintSettings {
	hs := HintSettings{Mode: hints.ModeAuto, Categories: map[string]bool{}}
	if e.data == "" {
		return hs
	}
	led := ledger.Open(e.data)
	if v := led.String(ledger.GUI, "hints", "mode"); v == hints.ModeOn || v == hints.ModeOff || v == hints.ModeAuto {
		hs.Mode = v
	}
	if sec, ok := led.Get(ledger.GUI, "hints", "categories"); ok {
		if m, ok := sec.(map[string]any); ok {
			for k, v := range m {
				if b, ok := v.(bool); ok {
					hs.Categories[k] = b
				}
			}
		}
	}
	return hs
}

// SetHintSettings writes them, keeping the other hint state (dismissed one-time hints) as it is.
func (e *Engine) SetHintSettings(hs HintSettings) error {
	switch hs.Mode {
	case hints.ModeAuto, hints.ModeOn, hints.ModeOff:
	default:
		return fmt.Errorf("hints mode %q: auto, on or off", hs.Mode)
	}
	if e.data == "" {
		return nil // no data folder: nothing kept
	}
	led := ledger.Open(e.data)
	if err := led.Set(ledger.GUI, []string{"hints", "mode"}, hs.Mode); err != nil {
		return err
	}
	cats := map[string]any{}
	for k, v := range hs.Categories {
		cats[k] = v
	}
	return led.Set(ledger.GUI, []string{"hints", "categories"}, cats)
}
