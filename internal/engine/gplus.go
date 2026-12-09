// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// gplus.go: GMCP+ packages in the window (gmcp-plus SPEC.3; waypointmu gplus). The engine's
// presentation layer says what to draw; the window draws it (gplusview.go builds what it is
// given) and reports what the player does. The player's arrangement is the engine's choices file;
// no package can write it. Everything here runs on the loop unless it says otherwise.

import (
	"encoding/json"
	"encoding/xml"
	"errors"
	"io/fs"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/waypointmu/gmcpkg"
	"github.com/waypointmu/gmcpkg/gmcpplus"
	"github.com/waypointmu/waypointmu/diaglog"
	"github.com/waypointmu/waypointmu/gmcp/gnext"
	"github.com/waypointmu/waypointmu/gplus"
	"github.com/waypointmu/waypointmu/lang/lua"
	"github.com/waypointmu/waypointmu/pkg/mpkg"
)

// gplusWidgets are the optional widgets the window draws (packages/model-view/src/gplus).
var gplusWidgets = []string{"joystick", "radar", "lights", "viewscreen"}

type gplusState struct {
	gn   *gnext.Client
	c    *gplus.Client
	open map[string]*gplusSession
	// what the window asked for
	mode          string // the default view of a place the player has not chosen for
	reducedMotion bool
}

type gplusSession struct {
	win      string            // the window's session: the world, or a relayed world's tab
	sent     map[string]bool   // frames the window holds, by hash
	last     map[string]string // package id -> folder, as presented from the library
	pending  bool              // a draw is queued
	offSound []func()
	triggers map[string]bool // the message names screens' gmcp: triggers wait for
	soundAt  time.Time
	sounds   int
	// the game's packages that were not installed: the output's last reason, and what the window
	// is told
	reason  string
	refused *GplusRefused
}

func (e *Engine) gplusCaps() gplus.Caps {
	return gplus.Caps{Client: WireName, Surface: gplus.Desktop, Classes: []string{"graphical"}, Colour: "truecolor",
		Cols: e.caps.Cols, Features: append([]string{"animation"}, gplus.BaseFeatures...),
		Widgets: slices.Clone(gplusWidgets), ReducedMotion: e.plus.reducedMotion}
}

// gplusClient returns the presentation layer, creating it on first use.
func (e *Engine) gplusClient() *gplus.Client {
	g := &e.plus
	if g.c != nil {
		return g.c
	}
	caps := e.gplusCaps()
	g.open = map[string]*gplusSession{}
	o := gnextOptions()
	g.gn = gnext.New(e.gm, gplus.GNextOptions(caps, gnext.Options{
		Clock:     e.loop.Clock(),
		Integrity: o.Integrity,
		Sound:     o.Sound,
		MaxBody:   o.MaxBody,
		Show:      func(session, notice string) { e.gplusSay(session, "% "+gplusPlain(notice)) },
		OnError: func(session string, err error) {
			if l := e.o.Diag; l.Keeps(diaglog.Warn) {
				l.Warnf("gmcp", session, "%v", err)
			}
		},
	}))
	pm := e.pkgManager()
	pm.OfferFetch = e.gplusOfferFetch
	g.c = gplus.NewClient(gplus.ClientOptions{
		Engine:   gplus.Options{Caps: caps, DataDir: e.data, LayoutMode: g.mode, Look: "auto", Grid: 8},
		GNext:    g.gn,
		GMCP:     e.gm,
		Packages: pm,
		Asker:    pkgAsker{e},
		Show: func(session, text string) {
			if ss := g.open[session]; ss != nil &&
				(strings.Contains(text, " "+mpkg.OfferRefused+": ") || strings.Contains(text, " "+mpkg.OfferFailed+": ")) {
				ss.reason = strings.TrimPrefix(text, "% ")
			}
			e.gplusSay(session, text)
		},
		PlayerSend: e.gplusPlayerSend,
		SendLine:   func(session, text string) { e.Send(session, text) },
		Relayed:    func(session string) bool { return e.attached(session) != nil },
		Sound:      func(session string, ref gplus.SoundRef) { e.gplusCue(session, ref) },
		Changed:    func(session string) { e.gplusChanged(session) },
	})
	e.loop.Every(250*time.Millisecond, g.gn.Tick)
	return g.c
}

// gnextBinding is what the Lua states' gnext object reaches.
func (e *Engine) gnextBinding() *lua.GNextBinding {
	c := e.gplusClient()
	return &lua.GNextBinding{Client: e.plus.gn, Session: c.SessionOf}
}

// gplusOpen presents a world's connection. It runs when GMCP comes on, before it is enabled, so
// that the first Core.Supports.Set carries the GNext features.
func (e *Engine) gplusOpen(s *session) {
	if e.safeMode() {
		return
	}
	// the origin is the address the player connected to, never anything the game says
	e.gplusPresent(s.id(), s.world.Host, s.port(), func(text string) { e.echoTo(s, "", text) })
}

// gplusPresent starts presenting a world's GNext session; host and port are the game's origin.
func (e *Engine) gplusPresent(id, host string, port int, say func(string)) {
	c := e.gplusClient()
	e.gplusClose(id)
	if _, err := c.Attach(id, id, host, port); err != nil {
		say("% GMCP+: " + err.Error())
		return
	}
	if err := e.plus.gn.Attach(id); err != nil {
		c.Detach(id)
		say("% GMCP+: " + err.Error())
		return
	}
	ss := &gplusSession{win: e.attWin(id), sent: map[string]bool{}, last: map[string]string{}, triggers: map[string]bool{}}
	e.gplusListen(id, ss)
	e.plus.open[id] = ss
}

func (e *Engine) gplusListen(id string, ss *gplusSession) {
	ss.offSound = []func(){
		e.plus.gn.OnMessage(id, "GNext.Sound.Play", func(raw json.RawMessage) { e.gplusSoundPlay(id, raw) }),
		e.plus.gn.OnMessage(id, "GNext.Sound.Stop", func(raw json.RawMessage) { e.gplusSoundStop(id, raw) }),
		e.plus.gn.OnGMCP(id, "*", func(name string, _ json.RawMessage) { e.gplusHeard(id, name) }),
	}
}

func (ss *gplusSession) forget() {
	for _, f := range ss.offSound {
		f()
	}
	ss.offSound = nil
}

// gplusRename follows a world renamed while it is open: its screens and the choices file.
func (e *Engine) gplusRename(old, name string) error {
	if e.safeMode() || e.data == "" {
		return nil
	}
	c := e.gplusClient()
	ss := e.plus.open[old]
	if ss != nil {
		ss.forget() // they remember the old id
	}
	err := c.Rename(old, name)
	if ss != nil {
		delete(e.plus.open, old)
		e.plus.open[name] = ss
		ss.win, ss.pending, ss.sent = e.attWin(name), false, map[string]bool{}
		e.gplusListen(name, ss)
		e.emitEvent(old, "gplus:"+old, "gplus.model", GplusView{Session: old})
		e.gplusChanged(name)
	}
	return err
}

// gplusClose ends a world's presentation (the connection ended, or GMCP went off).
func (e *Engine) gplusClose(id string) {
	ss := e.plus.open[id]
	if ss == nil {
		return
	}
	ss.forget()
	e.plus.c.Detach(id)
	// Suspend, not Detach: a running package's script is started once, so its data listeners
	// have to last until the world's next connection
	e.plus.gn.Suspend(id)
	delete(e.plus.open, id)
	e.emitEvent(ss.win, "gplus:"+ss.win, "gplus.model", GplusView{Session: ss.win})
	e.emitOnce(ss.win, "gplus.sound", gplusSound{Session: ss.win, Op: "stopall"})
}

// gplusChanged queues one draw: changes that come together are drawn together.
func (e *Engine) gplusChanged(id string) {
	ss := e.plus.open[id]
	if ss == nil || ss.pending {
		return
	}
	ss.pending = true
	e.loop.After(30*time.Millisecond, func() {
		if e.plus.open[id] != ss {
			return
		}
		ss.pending = false
		if w := e.attWin(id); w != ss.win { // a relayed world connected again: a new tab
			e.emitEvent(ss.win, "gplus:"+ss.win, "gplus.model", GplusView{Session: ss.win})
			ss.win, ss.sent = w, map[string]bool{}
		}
		if v, ok := e.gplusView(id, false); ok {
			e.emitEvent(ss.win, "gplus:"+ss.win, "gplus.model", v)
		}
		e.afterTask()
	})
}

// gplusWorld is the presentation of a world, named as the window or the engine names it.
func (e *Engine) gplusWorld(id string) (*gplus.World, *gplusSession, error) {
	id = e.attKey(id)
	ss := e.plus.open[id]
	if ss == nil {
		return nil, nil, errors.New("this world has no GMCP+ screens now")
	}
	w, ok := e.plus.c.World(id)
	if !ok {
		return nil, nil, errors.New("this world has no GMCP+ screens now")
	}
	return w, ss, nil
}

// gplusLibraryChanged follows installs, removals and switches made while a world is connected.
func (e *Engine) gplusLibraryChanged() {
	if len(e.plus.open) == 0 {
		return
	}
	e.post(func() {
		for id := range e.plus.open {
			e.gplusFollowLibrary(id)
		}
	})
}

func (e *Engine) gplusFollowLibrary(id string) {
	w, ss, err := e.gplusWorld(id)
	if err != nil {
		return
	}
	if _, welcomed := e.plus.gn.Welcome(id); !welcomed {
		return
	}
	now := map[string]gmcpkg.Loaded{}
	for _, l := range e.pkgManager().Presented(id) {
		now[l.Manifest.ID] = l
	}
	have := w.Packages()
	for pid, l := range now {
		if dir, ok := ss.last[pid]; ok && dir == l.Dir && slices.Contains(have, pid) {
			continue
		}
		known := slices.Contains(have, pid)
		_, listed := ss.last[pid]
		ss.last[pid] = l.Dir
		if known && !listed {
			continue // delivered by the game in this connection: already presented
		}
		if err := w.AddPackage(gplus.PackageSpec{ID: pid, Version: l.Manifest.Version, Dir: l.Dir,
			Profile: l.Manifest.Profiles[gmcpplus.Profile].File, Skin: l.Manifest.Kind == "skin"}); err != nil {
			e.gplusSay(id, "% "+gplusPlain(err.Error()))
		}
	}
	for pid := range ss.last {
		if _, ok := now[pid]; !ok {
			delete(ss.last, pid)
			w.RemovePackage(pid)
		}
	}
}

// gplusNotInstalled follows what the game is told of its packages: the first of a connection that
// is refused or fails is shown in the window, with why.
func (e *Engine) gplusNotInstalled(id string, data []byte) {
	var m struct{ State string }
	ss := e.plus.open[id]
	if ss == nil || ss.refused != nil || json.Unmarshal(data, &m) != nil || m.State == "" || m.State == mpkg.OfferRunning {
		return
	}
	r := &GplusRefused{Why: "other", Text: gplusPlain(ss.reason)}
	switch {
	case strings.Contains(ss.reason, "not an https address") && !e.pkgManager().Developer():
		r.Why = "http"
	case strings.Contains(ss.reason, "declined"):
		r.Why = "declined"
	case strings.Contains(ss.reason, "switched it off"):
		r.Why = "off"
	}
	ss.refused = r
	e.gplusChanged(id)
}

// gplusPlain keeps a game's or package's text from carrying controls into the output.
func gplusPlain(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r >= 0x7f && r < 0xa0 || r >= 0x202a && r <= 0x202e || r >= 0x2066 && r <= 0x2069 {
			return ' '
		}
		return r
	}, s)
	if len(s) > 500 {
		s = strings.ToValidUTF8(s[:500], "") + "..."
	}
	return s
}

// ---- sound ----

// gplusSound is a sound for the window's audio engine (frontend audio/engine.ts SoundMsg).
type gplusSound struct {
	Session  string      `json:"session"`
	Op       string      `json:"op"` // play | stop | stopall
	Key      string      `json:"key,omitempty"`
	Event    string      `json:"event,omitempty"`
	Volume   float64     `json:"volume"`
	Pan      float64     `json:"pan,omitempty"`
	Priority int         `json:"priority"`
	Loop     bool        `json:"loop,omitempty"`
	FadeMs   int         `json:"fadeMs,omitempty"`
	Res      *gplusInstr `json:"res,omitempty"`
}

type gplusInstr struct {
	Kind   string      `json:"kind"`
	URL    string      `json:"url,omitempty"`
	OnStop *gplusInstr `json:"onStop,omitempty"`
}

const (
	maxSoundFile  = 2 << 20
	soundsPerTick = 20 // a second (SPEC.2 2.6.3)
)

type soundEntry struct {
	Name     string `xml:"name,attr"`
	File     string `xml:"file,attr"`
	Volume   string `xml:"volume,attr"`
	Priority string `xml:"priority,attr"`
	OnStop   string `xml:"on_stop,attr"`
}

func soundMap(w *gplus.World, pkg string) []soundEntry {
	b, err := w.File(pkg, "sounds/map.xml")
	if err != nil || len(b) > 1<<20 {
		return nil
	}
	var m struct {
		Events []soundEntry `xml:"event"`
	}
	if xml.Unmarshal(b, &m) != nil {
		return nil
	}
	return m.Events
}

func soundURL(w *gplus.World, pkg, file string) string {
	if !fs.ValidPath(file) || !strings.HasPrefix(file, "sounds/") {
		return ""
	}
	typ := ""
	switch strings.ToLower(path.Ext(file)) {
	case ".ogg":
		typ = "audio/ogg"
	case ".wav":
		typ = "audio/wav"
	default:
		return ""
	}
	b, err := w.File(pkg, file)
	if err != nil || len(b) > maxSoundFile {
		return ""
	}
	return dataURL(typ, b)
}

func volumeOf(s string, or float64) float64 {
	if f, err := strconv.ParseFloat(s, 64); err == nil && f >= 0 && f <= 1 {
		return f
	}
	return or
}

// gplusFind resolves an event name through the presented packages' sound maps.
func gplusFind(w *gplus.World, name string) (string, soundEntry, bool) {
	for _, p := range w.Packages() {
		for _, s := range soundMap(w, p) {
			if s.Name == name {
				return p, s, true
			}
		}
	}
	return "", soundEntry{}, false
}

func (e *Engine) gplusPlay(id string, m gplusSound) {
	ss := e.plus.open[id]
	if ss == nil {
		return
	}
	now := e.o.Now()
	if now.Sub(ss.soundAt) >= time.Second {
		ss.soundAt, ss.sounds = now, 0
	}
	if ss.sounds++; ss.sounds > soundsPerTick {
		return
	}
	m.Session = ss.win
	e.emitOnce(ss.win, "gplus.sound", m)
}

// gplusCue is a layout's own sound (an <on sound="...">).
func (e *Engine) gplusCue(id string, ref gplus.SoundRef) {
	w, _, err := e.gplusWorld(id)
	if err != nil || ref.File == "" {
		return
	}
	url := soundURL(w, ref.Package, ref.File)
	if url == "" {
		return
	}
	p, _ := strconv.Atoi(ref.Priority)
	e.gplusPlay(id, gplusSound{Session: id, Op: "play", Event: ref.Cue, Volume: volumeOf(ref.Volume, 1), Priority: p,
		Res: &gplusInstr{Kind: "url", URL: url}})
}

func (e *Engine) gplusSoundPlay(id string, raw json.RawMessage) {
	var m struct {
		Event    string   `json:"event"`
		Sound    string   `json:"sound"`
		Key      string   `json:"key"`
		Volume   *float64 `json:"volume"`
		Pan      float64  `json:"pan"`
		Priority *int     `json:"priority"`
		Loop     bool     `json:"loop"`
		FadeMs   int      `json:"fade_ms"`
	}
	if json.Unmarshal(raw, &m) != nil {
		return
	}
	w, _, err := e.gplusWorld(id)
	if err != nil {
		return
	}
	name := m.Event
	if name == "" {
		name = m.Sound
	}
	pkg, entry, ok := gplusFind(w, name)
	if !ok {
		return
	}
	url := soundURL(w, pkg, entry.File)
	if url == "" {
		return
	}
	prio, _ := strconv.Atoi(entry.Priority)
	if m.Priority != nil {
		prio = *m.Priority
	}
	vol := volumeOf(entry.Volume, 1)
	if m.Volume != nil {
		vol *= max(0, min(*m.Volume, 1))
	}
	res := &gplusInstr{Kind: "url", URL: url}
	if entry.OnStop != "" {
		if p, s, ok := gplusFind(w, entry.OnStop); ok {
			if u := soundURL(w, p, s.File); u != "" {
				res.OnStop = &gplusInstr{Kind: "url", URL: u}
			}
		}
	}
	e.gplusPlay(id, gplusSound{Session: id, Op: "play", Key: m.Key, Event: name, Volume: vol,
		Pan: max(-1, min(m.Pan, 1)), Priority: max(0, min(prio, 10)), Loop: m.Loop, FadeMs: max(0, min(m.FadeMs, 10000)), Res: res})
}

func (e *Engine) gplusSoundStop(id string, raw json.RawMessage) {
	var m struct {
		Key    string `json:"key"`
		Event  string `json:"event"`
		All    bool   `json:"all"`
		FadeMs int    `json:"fade_ms"`
	}
	if json.Unmarshal(raw, &m) != nil {
		return
	}
	win := e.attWin(id)
	out := gplusSound{Session: win, Op: "stop", Key: m.Key, Event: m.Event, FadeMs: max(0, min(m.FadeMs, 10000))}
	if m.All {
		out.Op = "stopall"
	}
	e.emitOnce(win, "gplus.sound", out)
}
