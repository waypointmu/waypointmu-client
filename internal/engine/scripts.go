// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// scripts.go: Lua (lang/lua) and JavaScript (lang/js on QuickJS) on the same engine wpmu uses, in the
// trigger dispatch after TF (decision C14: TF, Lua, JS), the widget trees and one window manager per
// world drawn by the window through front/gui, and the cmcp-0.2 extension (CMCP 0.2 for the GUI
// comes only through it, ruling R4).
//
// Nothing here is created until it is used (the first /lua, /js, or a game turning GMCP on with
// CMCP enabled), as in wpmu.

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/itsnotyoutoday/waypointmu/core"
	"github.com/itsnotyoutoday/waypointmu/display"
	"github.com/itsnotyoutoday/waypointmu/fetch"
	"github.com/itsnotyoutoday/waypointmu/front/gui"
	"github.com/itsnotyoutoday/waypointmu/gmcp"
	"github.com/itsnotyoutoday/waypointmu/head"
	"github.com/itsnotyoutoday/waypointmu/lang/js"
	"github.com/itsnotyoutoday/waypointmu/lang/lua"
	"github.com/itsnotyoutoday/waypointmu/perm"
	"github.com/itsnotyoutoday/waypointmu/swp/proto"
	"github.com/itsnotyoutoday/waypointmu/trigger"
	"github.com/itsnotyoutoday/waypointmu/ui"
	"github.com/itsnotyoutoday/waypointmu/ui/wm"
)

// cmcpExtID is the built-in CMCP 0.2 client extension (waypointmu-libs cmcp-0.2).
const cmcpExtID = "cmcp-0.2"

// guiHead is the window's id in every world's window manager.
const guiHead = "gui"

type scripts struct {
	reg    *trigger.Registry
	allOff bool
	off    map[string]bool
	trees  *ui.Trees
	wms    map[string]*wm.WM
	lua    *lua.Worlds
	rs     *js.Runtimes
	pm     *perm.Manager
	jsErr  error

	console map[string]*js.Realm
	pending map[string][]func(*js.Realm)
	files   map[string]map[string]*js.Realm
	cmcp    map[string]*js.Realm
	loading map[string]bool
	auto    map[string][]perm.Capability
	noted   map[string]bool
}

// scr returns the shared state, creating it on first use.
func (e *Engine) scr() *scripts {
	if e.sc != nil {
		return e.sc
	}
	sc := &scripts{off: map[string]bool{}, wms: map[string]*wm.WM{}, console: map[string]*js.Realm{},
		pending: map[string][]func(*js.Realm){}, files: map[string]map[string]*js.Realm{}, cmcp: map[string]*js.Realm{},
		loading: map[string]bool{}, auto: map[string][]perm.Capability{}, noted: map[string]bool{}}
	sc.reg = trigger.New(trigger.Options{Timers: e.loop})
	sc.trees = ui.NewTrees(ui.Options{
		Events: uiSink(func(o ui.Owner, ev ui.Event) {
			if sc.rs != nil {
				sc.rs.HandleUIEvent(ev.Session, o, ev)
			}
		}),
		Commands: uiCommands(func(session string, _ ui.Owner, command string, _ map[string]ui.Value) {
			e.runWidgetCommand(session, command)
		}),
	})
	sc.trees.Subscribe(func(u ui.Update) {
		e.hub.Post(head.Message{Class: head.Entry, Payload: u, Size: 256})
		e.postLayouts()
	})
	sc.pm = perm.NewManager(perm.Options{Asker: jsAsker{e}})
	e.sc = sc
	return sc
}

func (sc *scripts) close() {
	if sc.rs != nil {
		sc.rs.Close()
	}
	if sc.lua != nil {
		sc.lua.CloseAll()
	}
}

type uiSink func(ui.Owner, ui.Event)

func (f uiSink) Callback(o ui.Owner, ev ui.Event) { f(o, ev) }

type uiCommands func(string, ui.Owner, string, map[string]ui.Value)

func (f uiCommands) RunCommand(s string, o ui.Owner, c string, a map[string]ui.Value) { f(s, o, c, a) }

func (e *Engine) scriptsDisabled(world string) bool {
	return e.sc != nil && (e.sc.allOff || e.sc.off[world])
}

// limits are the script limits for a world (core defaults; Preferences set them in phase 2).
func (e *Engine) limits(string) core.ScriptLimits { return core.DefaultScriptLimits() }

// ---- the trigger dispatch after TF ----

func (e *Engine) luaActive(world string) bool {
	if e.sc == nil || e.sc.lua == nil || e.scriptsDisabled(world) {
		return false
	}
	_, ok := e.sc.lua.Lookup(world)
	return ok
}

func (e *Engine) jsActive(world string) bool {
	if e.sc == nil || e.sc.rs == nil || e.scriptsDisabled(world) {
		return false
	}
	sc := e.sc
	return sc.console[world] != nil || len(sc.files[world]) > 0 || sc.cmcp[world] != nil
}

func (e *Engine) scriptsActive(world string) bool { return e.luaActive(world) || e.jsActive(world) }

// cursor is the line the stages after TF act on.
type cursor struct {
	text string
	gag  bool
}

func (c *cursor) Text() string        { return c.text }
func (c *cursor) Gag()                { c.gag = true }
func (c *cursor) Gagged() bool        { return c.gag }
func (c *cursor) Replace(text string) { c.text = text }

// scriptLine runs a game line through Lua, then JS. tfGag says TF gagged it.
func (e *Engine) scriptLine(world, text string, tfGag bool) (gag bool, replaced string, changed bool) {
	if !e.scriptsActive(world) {
		return false, "", false
	}
	cur := &cursor{text: text, gag: tfGag}
	e.sc.reg.DispatchLine(&trigger.Context{Session: world, World: world, Cursor: cur})
	return cur.gag && !tfGag, cur.text, cur.text != text
}

// atSend is the send boundary (C14): Lua aliases, then JS ones. false: an alias consumed the line.
func (e *Engine) atSend(world, text string) (string, bool) {
	if !e.scriptsActive(world) {
		return text, true
	}
	return e.sc.reg.AtSend(world, world, text)
}

// ---- Lua ----

func (e *Engine) luaWorlds() *lua.Worlds {
	sc := e.scr()
	if sc.lua == nil {
		sc.lua = lua.NewWorlds(func(string) lua.Host { return luaHost{e} }, lua.Options{
			Script:   e.limits(""),
			Watchdog: e.loop.Watchdog(),
		})
		_ = sc.reg.RegisterMatcher(lua.Matcher{Worlds: sc.lua})
	}
	return sc.lua
}

func (e *Engine) luaRuntime(world string) *lua.Runtime {
	ws := e.luaWorlds()
	if e.scriptsDisabled(world) {
		return nil
	}
	return ws.Get(world)
}

func (e *Engine) luaEvent(world, name string, payload any) {
	if !e.luaActive(world) {
		return
	}
	if rt, ok := e.sc.lua.Lookup(world); ok {
		rt.FireEventFor(world, name, payload, true)
	}
}

// scriptWorld is the world a /lua or /js command acts for: the current context, else the
// foreground world ("" for the console).
func (e *Engine) scriptWorld() string {
	if w := e.in.CurrentWorld(); w != "" {
		return w
	}
	return e.ForegroundWorld()
}

func (e *Engine) luaDir() string { return filepath.Join(wpmuHome(e.o.Home), "lua") }
func (e *Engine) jsDir() string  { return filepath.Join(wpmuHome(e.o.Home), "js") }

func (e *Engine) offNote(lang, world string) {
	if world == "" {
		e.echo("% " + lang + " is off (/scripts on to turn it back on).")
	} else {
		e.echo("% " + lang + " is off for " + world + " (/scripts on -w " + world + ").")
	}
}

func (e *Engine) cmdLua(args string) {
	code := strings.TrimSpace(args)
	if code == "" {
		e.echo("% usage: /lua <code>")
		return
	}
	w := e.scriptWorld()
	rt := e.luaRuntime(w)
	if rt == nil {
		e.offNote("Lua", w)
		return
	}
	_ = rt.Exec(w, code) // errors are reported through Host.Log
}

func (e *Engine) cmdLoadLua(args string) {
	name := strings.TrimSpace(args)
	if name == "" {
		e.echo("% usage: /loadlua <file>")
		return
	}
	w := e.scriptWorld()
	if rt := e.luaRuntime(w); rt == nil {
		e.offNote("Lua", w)
	} else {
		_ = rt.LoadFile(name)
	}
}

func (e *Engine) cmdLuaReload(string) {
	w := e.scriptWorld()
	rt := e.luaRuntime(w)
	if rt == nil {
		e.offNote("Lua", w)
		return
	}
	if err := rt.Reload(); err != nil {
		e.echo("% /lua_reload: " + err.Error())
	}
}

// luaHost adapts the engine to lang/lua's Host. On the loop.
type luaHost struct{ e *Engine }

func (h luaHost) Echo(world string, spans []proto.Span) {
	var b strings.Builder
	for _, s := range spans {
		b.WriteString(s.S)
	}
	h.e.echoTo(h.e.sessions[world], "", b.String())
}

func (h luaHost) Notify(title, body string) {
	h.e.emitOnce("", "notice", map[string]any{"level": "info", "text": strings.TrimSpace(title + ": " + body)})
}

func (h luaHost) Log(level lua.LogLevel, plugin, text string) {
	who := "lua"
	if plugin != "" && plugin != "console" {
		who = "lua " + plugin
	}
	switch level {
	case lua.LogError:
		h.e.echo("% " + who + " error: " + text)
	case lua.LogWarn:
		h.e.echo("% " + who + " warning: " + text)
	default:
		h.e.echo("% " + who + ": " + text)
	}
}

// Send sends straight to the world (a script's own send does not go through the aliases again).
func (h luaHost) Send(world, text string) error {
	s := h.e.pick(world)
	if s == nil || !s.open() {
		return errors.New("not connected")
	}
	return s.sendLine(text)
}

func (h luaHost) WorldName(world string) string { return world }

func (h luaHost) Schedule(d time.Duration, fn func()) func() {
	id := h.e.loop.After(d, fn)
	return func() { h.e.loop.Stop(id) }
}

func (h luaHost) path(name string) string {
	if filepath.IsAbs(name) {
		return name
	}
	return filepath.Join(h.e.luaDir(), filepath.FromSlash(name))
}

func (h luaHost) ReadScript(name string) ([]byte, error) { return os.ReadFile(h.path(name)) }

func (h luaHost) ListScripts() ([]string, error) {
	root := h.e.luaDir()
	var out []string
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			return err
		}
		if !d.IsDir() {
			rel, _ := filepath.Rel(root, p)
			out = append(out, filepath.ToSlash(rel))
		}
		return nil
	})
	return out, err
}

// RunTF runs one line of TinyFugue for wpmu.tf, as if typed in world.
func (h luaHost) RunTF(world, code string) error { return h.e.runTF(world, code) }

func (e *Engine) runTF(world, code string) error {
	if s := e.sessions[world]; s != nil {
		e.withWorld(s, func() { e.in.ExecFull(code) })
		return nil
	}
	e.in.ExecFull(code)
	return nil
}

// ---- JavaScript ----

func (e *Engine) jsRuntimes() (*js.Runtimes, error) {
	sc := e.scr()
	if sc.rs != nil || sc.jsErr != nil {
		return sc.rs, sc.jsErr
	}
	rs, err := js.New(js.Options{
		Loop:     e.loop,
		Src:      srcEngine,
		Limits:   e.limits,
		Cache:    js.NewCache(filepath.Join(wpmuHome(e.o.Home), "cache", "js"), nil),
		Triggers: sc.reg,
		GMCP:     e.gm,
		UI:       sc.trees,
		Perm:     sc.pm,
		Session:  func(world string) string { return world },
		Display:  func(string) display.Caps { return e.caps },
		Fetch: func(p perm.Principal) *fetch.Client {
			return fetch.New(fetch.Config{CacheDir: filepath.Join(wpmuHome(e.o.Home), "cache", "fetch"),
				AllowHTTP: e.allowHTTP(p.World), UserAgent: WireName + "/" + e.o.Version})
		},
		Log: e.jsLog,
		TF:  e.runTF,
		WM:  e.wmFor,
		Libraries: func(id string) (fs.FS, bool) {
			d, ok := e.scriptLib(id)
			if !ok {
				return nil, false
			}
			return os.DirFS(d), true
		},
	})
	sc.rs, sc.jsErr = rs, err
	return rs, err
}

func (e *Engine) jsLog(level, pkg, text string) {
	who := "js"
	if pkg != "" && pkg != "console" {
		who = "js " + pkg
	}
	switch level {
	case "error":
		e.echo("% " + who + " error: " + text)
	case "warn":
		e.echo("% " + who + " warning: " + text)
	default:
		if pkg != "" && pkg != "console" {
			// an extension's progress notes (cmcp-0.2's downloads) stay out of the game output
			slog.Info("js", "pkg", pkg, "text", text)
			return
		}
		e.echo("% " + who + ": " + text)
	}
}

// jsConsole runs fn with world's console realm, loading it first when needed.
func (e *Engine) jsConsole(world string, fn func(*js.Realm)) error {
	rs, err := e.jsRuntimes()
	if err != nil {
		return err
	}
	sc := e.sc
	if r := sc.console[world]; r != nil {
		fn(r)
		return nil
	}
	if q, loading := sc.pending[world]; loading {
		sc.pending[world] = append(q, fn)
		return nil
	}
	sc.pending[world] = []func(*js.Realm){fn}
	owner := perm.Principal{Kind: perm.User, ID: "console", World: world}
	rs.World(world).Load(owner, js.Package{Files: map[string]string{"console.js": "export function start() {}\n"}, Entry: "console.js"}, func(r *js.Realm, err error) {
		q := sc.pending[world]
		delete(sc.pending, world)
		if err != nil {
			e.echo("% js: " + err.Error())
			return
		}
		if e.scriptsDisabled(world) {
			r.Close()
			return
		}
		sc.console[world] = r
		for _, f := range q {
			f(r)
		}
		e.afterTask()
	})
	return nil
}

func (e *Engine) cmdJS(args string) {
	code := strings.TrimSpace(args)
	if code == "" {
		e.echo("% usage: /js <code>")
		return
	}
	w := e.scriptWorld()
	if e.scriptsDisabled(w) {
		e.offNote("JS", w)
		return
	}
	if err := e.jsConsole(w, func(r *js.Realm) { _ = r.Eval(code) }); err != nil {
		e.echo("% /js: " + err.Error())
	}
}

func (e *Engine) cmdLoadJS(args string) {
	name := strings.TrimSpace(args)
	if name == "" {
		e.echo("% usage: /loadjs <file>")
		return
	}
	w := e.scriptWorld()
	if e.scriptsDisabled(w) {
		e.offNote("JS", w)
		return
	}
	path := name
	if !filepath.IsAbs(path) {
		path = filepath.Join(e.jsDir(), filepath.FromSlash(name))
	}
	src, err := os.ReadFile(path)
	if err != nil {
		e.echo("% /loadjs: " + err.Error())
		return
	}
	rs, err := e.jsRuntimes()
	if err != nil {
		e.echo("% /loadjs: " + err.Error())
		return
	}
	sc := e.sc
	base := filepath.Base(path)
	owner := perm.Principal{Kind: perm.User, ID: "loadjs:" + base, World: w}
	rs.World(w).Load(owner, js.Package{Files: map[string]string{base: string(src)}, Entry: base}, func(r *js.Realm, err error) {
		if err != nil {
			e.echo("% /loadjs " + name + ": " + err.Error())
			return
		}
		if e.scriptsDisabled(w) {
			r.Close()
			return
		}
		if sc.files[w] == nil {
			sc.files[w] = map[string]*js.Realm{}
		}
		if old := sc.files[w][path]; old != nil {
			old.Close()
		}
		sc.files[w][path] = r
		e.afterTask()
	})
}

func (e *Engine) jsClose(world string) {
	sc := e.sc
	if sc == nil {
		return
	}
	e.cmcpStop(world, "scripts off")
	for _, r := range sc.files[world] {
		r.Close()
	}
	delete(sc.files, world)
	if r := sc.console[world]; r != nil {
		r.Close()
		delete(sc.console, world)
	}
}

// /scripts [on|off] [-w world]: the kill switch for Lua and JS (TF macros are not touched).
func (e *Engine) cmdScripts(args string) {
	f := strings.Fields(args)
	verb, world := "", ""
	for i := 0; i < len(f); i++ {
		switch {
		case f[i] == "-w" && i+1 < len(f):
			world = f[i+1]
			i++
		case strings.HasPrefix(f[i], "-w") && len(f[i]) > 2:
			world = f[i][2:]
		case verb == "":
			verb = f[i]
		default:
			e.echo("% usage: /scripts [on|off] [-w world]")
			return
		}
	}
	sc := e.scr()
	switch verb {
	case "":
		state := "on"
		if sc.allOff {
			state = "off"
		}
		e.echo("% Scripts are " + state + ".")
		var offs []string
		for w, o := range sc.off {
			if o {
				offs = append(offs, w)
			}
		}
		sort.Strings(offs)
		for _, w := range offs {
			e.echo("% Scripts are off for " + w + ".")
		}
	case "off":
		var worlds []string
		if world == "" {
			sc.allOff = true
			for w := range sc.console {
				worlds = append(worlds, w)
			}
			for w := range sc.files {
				worlds = append(worlds, w)
			}
			for w := range sc.cmcp {
				worlds = append(worlds, w)
			}
			if sc.lua != nil {
				sc.lua.CloseAll()
			}
			e.echo("% Scripts off: every Lua state and JS runtime stopped.")
		} else {
			sc.off[world] = true
			worlds = []string{world}
			if sc.lua != nil {
				sc.lua.Close(world)
			}
			e.echo("% Scripts off for " + world + ".")
		}
		for _, w := range worlds {
			e.jsClose(w)
		}
	case "on":
		if world == "" {
			sc.allOff = false
			clear(sc.off)
			e.echo("% Scripts on.")
		} else {
			delete(sc.off, world)
			e.echo("% Scripts on for " + world + ".")
		}
	default:
		e.echo("% usage: /scripts [on|off] [-w world]")
	}
}

// ---- the window managers and the window ----

// wmFor returns world's window manager with the window attached at its current size.
func (e *Engine) wmFor(world string) *wm.WM {
	sc := e.scr()
	if m, ok := sc.wms[world]; ok {
		return m
	}
	m, err := wm.New(wm.Options{Trees: sc.trees, Session: world, Events: func(ev wm.Event) {
		if sc.rs != nil {
			sc.rs.WMEvent(world, ev)
		}
		if ev.Sound != "" {
			e.emitOnce(world, "sound", map[string]any{"session": world, "sound": ev.Sound})
		}
		e.postLayout(world)
	}})
	if err != nil {
		e.echo("% window manager: " + err.Error())
		return nil
	}
	m.AttachHead(e.wmHead())
	sc.wms[world] = m
	return m
}

func (e *Engine) wmHead() wm.HeadInfo {
	caps := e.caps
	return wm.HeadInfo{ID: guiHead, Front: "gui", W: float64(caps.Cols), H: float64(caps.Rows),
		Supports: func(f string) bool {
			return caps.Supports(f, display.SupportOptions{JS: true, Session: true}) != display.None
		}}
}

// postLayout sends world's arrangement to the window (newest wins).
func (e *Engine) postLayout(world string) {
	if e.sc == nil {
		return
	}
	m := e.sc.wms[world]
	if m == nil {
		return
	}
	l, err := gui.LayoutFromWM(m, world, guiHead)
	if err != nil {
		return
	}
	e.hub.Post(head.Message{Class: head.State, Session: world, Key: "layout", Payload: l})
}

func (e *Engine) postLayouts() {
	if e.sc == nil {
		return
	}
	for w := range e.sc.wms {
		e.postLayout(w)
	}
}

// resizeWMs re-attaches the window at its new size to every window manager.
func (e *Engine) resizeWMs() {
	if e.sc == nil {
		return
	}
	for _, m := range e.sc.wms {
		m.AttachHead(e.wmHead())
	}
	e.postLayouts()
}

// activate handles a click (or Enter) on a widget in the window.
func (e *Engine) activate(session string, a gui.Activation) {
	if e.sc == nil {
		return
	}
	if a.Event == "focus" && a.Window != "" {
		if m := e.sc.wms[session]; m != nil {
			_ = m.Focus("engine", guiHead, a.Window)
		}
		return
	}
	if a.Tree == "" {
		return
	}
	if err := e.sc.trees.Emit(a.Tree, ui.NodeID(a.Node), a.Event, a.Value); err != nil && !errors.Is(err, ui.ErrNoTree) {
		e.jsLog("warn", "", err.Error())
	}
}

// runWidgetCommand sends a widget's command to its world as the player would type it: through the
// send boundary, echoed.
func (e *Engine) runWidgetCommand(world, command string) {
	s := e.sessions[world]
	if s == nil || !s.open() {
		e.echo("% " + world + ": not connected (" + command + ")")
		return
	}
	text, ok := e.atSend(world, command)
	if !ok {
		return
	}
	e.show(s, gui.Line{Kind: gui.KindEcho, Spans: []gui.Span{{S: text}}})
	_ = s.sendLine(text)
}

// ---- GMCP and CMCP 0.2 through cmcp-0.2 ----

type gmcpSender struct{ e *Engine }

// SendGMCP sends one payload ("Package.Name data") on the world's connection.
func (g gmcpSender) SendGMCP(world string, payload []byte) error {
	s := g.e.sessions[world]
	if s == nil {
		return errors.New("gmcp: no connection to " + world)
	}
	name, data := gmcp.Split(payload)
	var v any
	if len(data) > 0 {
		v = string(data)
	}
	return s.sendProto("gmcp", name, v)
}

func (e *Engine) cmcpEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(e.in.Var("cmcp"))) {
	case "off", "0", "no", "false":
		return false
	}
	return true
}

// gmcpOption follows telnet option 201 on a world's connection.
func (e *Engine) gmcpOption(s *session, on bool) {
	if on {
		_ = e.gm.Enable(s.id())
		if e.cmcpEnabled() {
			e.cmcpStart(s)
		}
	} else {
		e.gm.Disable(s.id())
		e.cmcpStop(s.id(), "gmcp off")
	}
}

func (e *Engine) gmcpFeed(s *session, name, raw string) {
	p := name
	if raw != "" {
		p += " " + raw
	}
	_, _ = e.gm.Feed(s.id(), []byte(p))
	if e.luaActive(s.id()) {
		data := json.RawMessage(raw)
		if !json.Valid(data) {
			data, _ = json.Marshal(raw)
		}
		e.luaEvent(s.id(), "gmcp", proto.GmcpMsg{T: "gmcp", Session: s.id(), Package: name, Data: data})
	}
}

// cmcpStart starts the cmcp-0.2 extension for s's world: it is granted what it always needs (its
// Cobra and Sound namespaces, the Core.Supports gate, downloads from the game's own host) for this
// world only; data packages its game declares are granted as it asks for them (jsAsker).
func (e *Engine) cmcpStart(s *session) {
	world := s.id()
	if e.scriptsDisabled(world) {
		return
	}
	if _, ok := e.scriptLib(cmcpExtID); !ok {
		sc := e.scr()
		if !sc.noted[world] {
			sc.noted[world] = true
			e.echoTo(s, "", "% The cmcp-0.2 extension is not installed, so CMCP 0.2 screens are off for "+world+" (/fetch_libs, or $WPMU_SCRIPTLIBS for a waypointmu-libs checkout).")
		}
		return
	}
	rs, err := e.jsRuntimes()
	if err != nil {
		e.echoTo(s, "", "% cmcp-0.2: "+err.Error())
		return
	}
	sc := e.sc
	if sc.cmcp[world] != nil || sc.loading[world] {
		return
	}
	s.cmcpJS = true
	p := perm.Principal{Kind: perm.Extension, ID: cmcpExtID, World: world}
	for _, cp := range []perm.Capability{perm.GMCP("Cobra"), perm.GMCP("Sound"), perm.GMCPSupports, perm.Net(s.world.Host)} {
		if err := sc.pm.Grant(p, cp, false); err == nil {
			sc.auto[world] = append(sc.auto[world], cp)
		}
	}
	e.wmFor(world)
	sc.loading[world] = true
	rs.World(world).LoadExtension(cmcpExtID, func(r *js.Realm, err error) {
		delete(sc.loading, world)
		if err != nil {
			e.echoTo(s, "", "% cmcp-0.2: "+err.Error())
			e.revokeAuto(world)
			return
		}
		if e.scriptsDisabled(world) || !s.cmcpJS {
			r.Close()
			e.revokeAuto(world)
			return
		}
		sc.cmcp[world] = r
		e.postLayout(world)
		e.afterTask()
	})
}

func (e *Engine) cmcpStop(world, why string) {
	sc := e.sc
	if sc == nil {
		return
	}
	if s := e.sessions[world]; s != nil {
		s.cmcpJS = false
	}
	if r := sc.cmcp[world]; r != nil {
		r.Close()
		delete(sc.cmcp, world)
	}
	e.revokeAuto(world)
	e.postLayout(world)
	_ = why
}

func (e *Engine) revokeAuto(world string) {
	sc := e.sc
	p := perm.Principal{Kind: perm.Extension, ID: cmcpExtID, World: world}
	for _, cp := range sc.auto[world] {
		_ = sc.pm.Revoke(p, cp)
	}
	delete(sc.auto, world)
}

// jsAsker answers permission questions from JS: cmcp-0.2 gets the GMCP data packages its game's
// definition declares, for its world only and only while CMCP runs there; anything else is refused
// with a note (the Ask prompt of the permission model comes with Preferences, phase 2).
type jsAsker struct{ e *Engine }

func (a jsAsker) Ask(q perm.Question, answer func(perm.Answer)) {
	e := a.e
	cp := string(q.Cap)
	if q.Principal.Kind == perm.Extension && q.Principal.ID == cmcpExtID && strings.HasPrefix(cp, "gmcp:") && q.Cap != perm.GMCPSupports {
		if s := e.sessions[q.Principal.World]; s != nil && s.cmcpJS && e.sc != nil {
			e.sc.auto[q.Principal.World] = append(e.sc.auto[q.Principal.World], q.Cap)
			answer(perm.AllowOnce)
			return
		}
	}
	e.echo(fmt.Sprintf("%% %s asks for %s (%s): refused; the WaypointMU Client has no permission prompt yet.", q.Principal.ID, cp, q.Why))
	answer(perm.DenyAnswer)
}

// allowHTTP is the development switch for a world's downloads (fetch's AllowHTTP): the world was
// opened as a local development game, or TF's %cmcp_dev_loopback_http is on, and its host is a
// loopback address in either case.
func (e *Engine) allowHTTP(world string) bool {
	s := e.sessions[world]
	if s == nil || !isLoopback(s.world.Host) {
		return false
	}
	if e.devHTTP[world] {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(e.in.Var("cmcp_dev_loopback_http"))) {
	case "on", "1", "yes", "true":
		return true
	}
	return false
}

func isLoopback(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
