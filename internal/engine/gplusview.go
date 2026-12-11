// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// gplusview.go: what the window is given for a world's GMCP+ screens (the engine's Model, with
// each drawing already composed) and the window's calls: the player's clicks and arrangement.

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"slices"
	"strings"

	"github.com/waypointmu/waypointmu/gmcp"
	"github.com/waypointmu/waypointmu/gplus"
	"github.com/waypointmu/waypointmu/pkg/mpkg"
	"github.com/waypointmu/waypointmu/ui/mudart"
)

// GplusView is one world's screens (frontend contract: GplusView).
type GplusView struct {
	Session string       `json:"session"`
	Model   *gplus.Model `json:"model,omitempty"` // nil: nothing is presented
	// Frames names each drawing's composed picture by its target; Art holds those the window does
	// not have yet.
	Frames   map[string]string      `json:"frames,omitempty"`
	Art      map[string]*GplusFrame `json:"art,omitempty"`
	Packages []string               `json:"packages,omitempty"`
	// Refused says why this connection's game screens were not installed.
	Refused *GplusRefused `json:"refused,omitempty"`
}

// GplusRefused is why a game's screens were not installed: "http" (plain http needs developer
// mode), "declined", "off" (the player switched the package off) or "other"; Text is the reason as
// the output gave it.
type GplusRefused struct {
	Why  string `json:"why"`
	Text string `json:"text"`
}

// GplusFrame is a composed drawing, its pictures and fonts as data URLs.
type GplusFrame struct {
	ViewBox []float64            `json:"viewBox"`
	Layers  []mudart.Layer       `json:"layers"`
	Hits    []mudart.Hit         `json:"hits"`
	Boxes   map[string][]float64 `json:"boxes"`
	Fonts   []GplusFont          `json:"fonts,omitempty"`
}

// GplusFont is a font of a drawing.
type GplusFont struct {
	Family string `json:"family"`
	Src    string `json:"src"`
}

const (
	maxViewArt = 16 << 20 // of one view's pictures
	maxFont    = 1 << 20
)

func dataURL(typ string, b []byte) string {
	return "data:" + typ + ";base64," + base64.StdEncoding.EncodeToString(b)
}

// compose makes a drawing's picture from the package's compiled file.
func (e *Engine) gplusCompose(w *gplus.World, d *gplus.Drawing) (*GplusFrame, error) {
	src, err := w.File(d.Package, d.Art)
	if err != nil {
		return nil, err
	}
	doc, err := mudart.ReadCached(src)
	if err != nil {
		return nil, err
	}
	state := d.State
	state.Draws, state.Animates, state.Cells = "full", !e.plus.reducedMotion, false
	state.Place = true // a part that only moves keeps its markup: the window moves it
	f, err := doc.Frame(state)
	if err != nil {
		return nil, err
	}
	out := &GplusFrame{ViewBox: f.ViewBox, Layers: f.Layers, Hits: f.Hits, Boxes: f.Boxes}
	for i := range out.Layers {
		l := &out.Layers[i]
		if l.PNG == "" {
			continue
		}
		b, err := w.File(d.Package, l.PNG)
		l.PNG = ""
		if err == nil && len(b) <= maxSoundFile && bytes.HasPrefix(b, []byte("\x89PNG")) {
			l.PNG = dataURL("image/png", b)
		}
	}
	for _, font := range doc.Fonts() {
		if f, ok := fontFile(w, d.Package, font.File, font.Family); ok {
			out.Fonts = append(out.Fonts, f)
		}
	}
	return out, nil
}

// fontFile is a packaged typeface as a data URL; ok is false for what is not a font or too large.
func fontFile(w *gplus.World, pkg, file, family string) (GplusFont, bool) {
	typ := strings.TrimPrefix(strings.ToLower(path.Ext(file)), ".")
	if !slices.Contains([]string{"woff2", "woff", "otf", "ttf"}, typ) {
		return GplusFont{}, false
	}
	b, err := w.File(pkg, file)
	if err != nil || len(b) > maxFont {
		return GplusFont{}, false
	}
	return GplusFont{Family: family, Src: dataURL("font/"+typ, b)}, true
}

// screenFonts are the typefaces the screens' widgets use, each once.
func screenFonts(m *gplus.Model, fn func(f gplus.Font)) {
	seen := map[string]bool{}
	var screen func(s *gplus.Screen)
	var node func(n *gplus.Node)
	node = func(n *gplus.Node) {
		screen(n.Slot)
		for _, c := range n.Children {
			node(c)
		}
	}
	screen = func(s *gplus.Screen) {
		if s == nil {
			return
		}
		for _, f := range s.Fonts {
			if k := f.Package + "/" + f.File; !seen[k] {
				seen[k] = true
				fn(f)
			}
		}
		for _, n := range s.Nodes {
			node(n)
		}
	}
	for _, s := range m.Screens {
		screen(s)
	}
}

// drawings are every drawing of a model, in order.
func drawings(m *gplus.Model, fn func(d *gplus.Drawing)) {
	var node func(n *gplus.Node)
	var screen func(s *gplus.Screen)
	node = func(n *gplus.Node) {
		if n == nil {
			return
		}
		if n.Drawing != nil {
			fn(n.Drawing)
		}
		screen(n.Slot)
		for _, c := range n.Children {
			node(c)
		}
	}
	screen = func(s *gplus.Screen) {
		if s == nil {
			return
		}
		if s.Art != nil {
			fn(s.Art)
		}
		for _, n := range s.Nodes {
			node(n)
		}
	}
	for _, s := range m.Screens {
		screen(s)
	}
	for _, p := range m.Widgets {
		node(p.Content)
	}
}

// gplusTriggers notes the messages a screen's transitions and effects wait for.
func gplusTriggers(ss *gplusSession, m *gplus.Model) {
	var walk func(s *gplus.Screen)
	var node func(n *gplus.Node)
	node = func(n *gplus.Node) {
		walk(n.Slot)
		for _, c := range n.Children {
			node(c)
		}
	}
	walk = func(s *gplus.Screen) {
		if s == nil {
			return
		}
		on := []string{}
		for _, t := range s.Transitions {
			on = append(on, strings.Split(t.On, "|")...)
		}
		for _, f := range s.Effects {
			on = append(on, strings.Split(f.On, "|")...)
		}
		for _, o := range on {
			name, ok := strings.CutPrefix(strings.TrimSpace(o), "gmcp:")
			if ok && name != "" && len(ss.triggers) < 64 {
				ss.triggers[name] = true
			}
		}
		for _, n := range s.Nodes {
			node(n)
		}
	}
	for _, s := range m.Screens {
		walk(s)
	}
}

// gplusHeard tells the window of a message its screens wait for, once however many triggers ask.
func (e *Engine) gplusHeard(id, name string) {
	ss := e.plus.open[id]
	if ss == nil {
		return
	}
	for pattern := range ss.triggers {
		if gmcp.Matches(pattern, name) {
			e.emitOnce(ss.win, "gplus.event", map[string]any{"session": ss.win, "name": name})
			return
		}
	}
}

// gplusView draws a world's screens. full sends every picture again.
func (e *Engine) gplusView(id string, full bool) (GplusView, bool) {
	id = e.attKey(id)
	w, ss, err := e.gplusWorld(id)
	if err != nil {
		return GplusView{Session: e.attWin(id)}, false
	}
	m := w.Model()
	gplusTriggers(ss, m)
	v := GplusView{Session: e.attWin(id), Model: m, Packages: w.Packages(), Refused: ss.refused}
	if full {
		ss.sent = map[string]bool{}
	}
	held := map[string]bool{}
	size := 0
	// picture sends the window a frame under a name, once for as long as it holds it
	picture := func(name string, f *GplusFrame) {
		b, err := json.Marshal(f)
		if err != nil || size+len(b) > maxViewArt {
			return
		}
		sum := sha256.Sum256(b)
		h := hex.EncodeToString(sum[:12])
		if v.Frames == nil {
			v.Frames, v.Art = map[string]string{}, map[string]*GplusFrame{}
		}
		v.Frames[name] = h
		if !ss.sent[h] && !held[h] {
			v.Art[h] = f
			size += len(b)
		}
		held[h] = true
	}
	drawings(m, func(d *gplus.Drawing) {
		f, err := e.gplusCompose(w, d)
		if err != nil {
			w.LeftOut(d.Package, "ART_DROPPED", d.Art)
			return
		}
		picture(d.Target, f)
	})
	// a screen's own typeface travels as a frame with nothing but the font, so that a window
	// is sent it once
	screenFonts(m, func(f gplus.Font) {
		if font, ok := fontFile(w, f.Package, f.File, f.Family); ok {
			picture("font:"+f.Package+"/"+f.File, &GplusFrame{ViewBox: []float64{}, Layers: []mudart.Layer{},
				Hits: []mudart.Hit{}, Boxes: map[string][]float64{}, Fonts: []GplusFont{font}})
		}
	})
	// the window keeps only the pictures the last view named
	ss.sent = held
	return v, true
}

// ---- the window's calls (any goroutine) ----

// GplusState is a world's screens with every picture: for a window that loads or lost one.
func (e *Engine) GplusState(id string) (GplusView, error) {
	v := GplusView{Session: id}
	err := e.Do(func() { v, _ = e.gplusView(id, true) })
	return v, err
}

func (e *Engine) gplusDo(id string, fn func(w *gplus.World) error) error {
	var err error
	if derr := e.Do(func() {
		w, _, werr := e.gplusWorld(id)
		if werr != nil {
			err = werr
			return
		}
		err = fn(w)
	}); derr != nil {
		return derr
	}
	return err
}

// GplusActivate is what the player did to a control. What is no longer there is ignored.
func (e *Engine) GplusActivate(id string, ev gplus.Event) error {
	return e.gplusDo(id, func(w *gplus.World) error {
		err := w.Activate(ev)
		if errors.Is(err, gplus.ErrNoTarget) {
			return nil
		}
		return err
	})
}

// GplusKey operates the control with a keyboard letter, and says whether there was one.
func (e *Engine) GplusKey(id, letter string) (bool, error) {
	used := false
	err := e.gplusDo(id, func(w *gplus.World) error { used = w.Key(letter); return nil })
	return used, err
}

// GplusCatalogue lists the widgets offered where the player is.
func (e *Engine) GplusCatalogue(id string) ([]gplus.WidgetInfo, error) {
	out := []gplus.WidgetInfo{}
	err := e.gplusDo(id, func(w *gplus.World) error { out = append(out, w.Catalogue()...); return nil })
	return out, err
}

// GplusOp is one arrangement call (frontend contract: GplusOp).
type GplusOp struct {
	Op     string  `json:"op"`
	ID     string  `json:"id,omitempty"`
	Zone   string  `json:"zone,omitempty"`
	X      float64 `json:"x,omitempty"`
	Y      float64 `json:"y,omitempty"`
	W      float64 `json:"w,omitempty"`
	H      float64 `json:"h,omitempty"`
	Index  *int    `json:"index,omitempty"`
	Value  string  `json:"value,omitempty"` // style, view, package
	Region string  `json:"region,omitempty"`
	View   string  `json:"view,omitempty"`
	On     bool    `json:"on,omitempty"`

	Collapsed *bool    `json:"collapsed,omitempty"`
	TitleBar  *bool    `json:"titlebar,omitempty"`
	Locked    *bool    `json:"locked,omitempty"`
	Window    *bool    `json:"window,omitempty"`
	TextSize  *float64 `json:"textSize,omitempty"`
	Opacity   *float64 `json:"opacity,omitempty"`
	Tab       *string  `json:"tab,omitempty"`
}

func gplusApply(w *gplus.World, o GplusOp) error {
	switch o.Op {
	case "choose":
		return w.Choose(o.ID)
	case "remove":
		return w.Remove(o.ID)
	case "move":
		index := -1
		if o.Index != nil {
			index = *o.Index
		}
		return w.Move(o.ID, o.Zone, o.X, o.Y, index)
	case "resize":
		return w.Resize(o.ID, o.W, o.H)
	case "style":
		return w.SetStyle(o.ID, o.Value)
	case "options":
		return w.SetOptions(o.ID, gplus.WidgetOptions{Collapsed: o.Collapsed, TitleBar: o.TitleBar, Locked: o.Locked,
			Window: o.Window, TextSize: o.TextSize, Opacity: o.Opacity, Tab: o.Tab})
	case "pin":
		return w.Pin(o.ID, o.On)
	case "view":
		return w.SetView(o.Value)
	case "reset":
		return w.Reset()
	case "resetAll":
		return w.ResetAll()
	case "never":
		return w.NeverOffer(o.ID, o.On)
	case "dismiss":
		w.Dismiss(o.ID)
		return nil
	case "editKind":
		w.EditKind(o.On)
		return nil
	case "show":
		return w.ShowView(o.Value, o.Region, o.View)
	case "shrink":
		w.RaiseTextport(false) // the client's own control for text a screen raised
		return nil
	}
	return fmt.Errorf("unknown layout operation %q", o.Op)
}

// GplusArrange runs one of the player's arrangement calls.
func (e *Engine) GplusArrange(id string, o GplusOp) error {
	return e.gplusDo(id, func(w *gplus.World) error { return gplusApply(w, o) })
}

// GplusWindow is what the window tells the presentation about itself.
func (e *Engine) GplusWindow(reducedMotion bool) error {
	return e.Do(func() {
		if e.plus.reducedMotion == reducedMotion {
			return
		}
		e.plus.reducedMotion = reducedMotion
		if e.plus.c != nil {
			e.plus.c.SetCaps(e.gplusCaps())
		}
	})
}

// SetGplusLayoutMode is the default view of a place the player has not chosen for.
func (e *Engine) SetGplusLayoutMode(mode string) {
	_ = e.Do(func() {
		if mode == e.plus.mode {
			return
		}
		e.plus.mode = mode
		if e.plus.c == nil {
			return
		}
		e.plus.c.SetLayoutMode(mode)
	})
}

// DeveloperMode reports developer mode, and what is said before it goes on.
func (e *Engine) DeveloperMode() (on bool, warning string) {
	_ = e.Do(func() { on = e.pkgManager().Developer() })
	return on, mpkg.DeveloperWarning
}

// SetDeveloperMode is the player's switch. Turning it on asks first (the package manager's own
// question, in the consent dialog), so this returns before the answer.
func (e *Engine) SetDeveloperMode(world string, on bool) error {
	return e.Do(func() {
		if isWindowID(world) {
			world = ""
		}
		e.pkgManager().SetDeveloper(world, on, pkgAsker{e}, func(msg string, err error) {
			switch {
			case err != nil:
				e.pkgOutput(world, "% "+strings.TrimPrefix(err.Error(), "% "))
			case msg != "":
				e.pkgOutput(world, "% "+strings.TrimPrefix(msg, "% "))
			}
			e.emitEvent("", "developer", "gplus.developer", map[string]any{"on": e.pkgManager().Developer()})
		})
	})
}
