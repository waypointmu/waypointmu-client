// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// cmcp.go: the cmcp-0.2 extension's life per connection (CMCP 0.2 comes to the GUI only through
// it, ruling R4), the events it raises for the window (sounds, alerts, notices), the permission
// prompt every JavaScript package asks through, and the script limits from Preferences.

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/itsnotyoutoday/waypointmu/core"
	"github.com/itsnotyoutoday/waypointmu/lang/js"
	"github.com/itsnotyoutoday/waypointmu/perm"
)

// cmcpStart starts the cmcp-0.2 extension for s's connection. It is granted what it always needs
// for this world only: its Cobra and Sound namespaces, the Core.Supports gate, and downloads from
// the game's own origin, which is the world's host name and the address the connection reached (a
// world opened as localhost announces http://127.0.0.1:...). Data packages its game's definition
// declares are granted as it asks for them (jsAsker). GMCP that arrives while it loads is held and
// fed, in order, when it has started (it subscribes in start()).
func (e *Engine) cmcpStart(s *session) {
	world := s.id()
	if e.scriptsDisabled(world) {
		return
	}
	if _, ok := e.scriptLib(cmcpExtID); !ok {
		sc := e.scr()
		if !sc.noted[world] {
			sc.noted[world] = true
			e.echoTo(s, "", "% The cmcp-0.2 extension is not installed, so CMCP 0.2 screens are off for "+world+" (Help > Libraries, or /fetch_libs).")
		}
		return
	}
	rs, err := e.jsRuntimes()
	if err != nil {
		e.echoTo(s, "", "% cmcp-0.2: "+err.Error())
		return
	}
	sc := e.sc
	if sc.cmcp[world] != nil || sc.loading[world] == s {
		return
	}
	s.cmcpJS = true
	p := perm.Principal{Kind: perm.Extension, ID: cmcpExtID, World: world}
	caps := []perm.Capability{perm.GMCP("Cobra"), perm.GMCP("Sound"), perm.GMCPSupports, perm.Net(hostOnly(s.world.Host))}
	if a := addrHost(s.addr); a != "" && !strings.EqualFold(a, hostOnly(s.world.Host)) {
		caps = append(caps, perm.Net(a))
	}
	for _, cp := range caps {
		if err := sc.pm.Grant(p, cp, false); err == nil {
			sc.auto[world] = append(sc.auto[world], cp)
		}
	}
	e.wmFor(world)
	sc.loading[world] = s
	rs.World(world).LoadExtension(cmcpExtID, func(r *js.Realm, err error) {
		if sc.loading[world] == s {
			delete(sc.loading, world)
		}
		cur := e.sessions[world]
		if err != nil {
			e.echoTo(s, "", "% cmcp-0.2: "+err.Error())
			e.revokeAuto(world)
			e.feedHeld(world)
			return
		}
		if e.scriptsDisabled(world) || !s.cmcpJS || cur != s {
			// the connection it was loaded for ended (or scripts went off) while it loaded
			r.Close()
			if cur == s || cur == nil {
				e.revokeAuto(world)
			}
			e.feedHeld(world)
			if cur != nil && cur != s && cur.open() && cur.cmcpJS {
				e.cmcpStart(cur) // a reconnect asked for it while the old load was running
			}
			return
		}
		sc.cmcp[world] = r
		e.feedHeld(world)
		e.postLayout(world)
		e.afterTask()
	})
}

// feedHeld feeds the GMCP held while cmcp-0.2 loaded.
func (e *Engine) feedHeld(world string) {
	sc := e.sc
	held := sc.held[world]
	delete(sc.held, world)
	for _, m := range held {
		p := m[0]
		if m[1] != "" {
			p += " " + m[1]
		}
		_, _ = e.gm.Feed(world, []byte(p))
	}
}

// cmcpStop ends the extension for a world (GMCP off, the connection ended, scripts off) and
// revokes its automatic grants.
func (e *Engine) cmcpStop(world, why string) {
	sc := e.sc
	if sc == nil {
		return
	}
	if s := e.sessions[world]; s != nil {
		s.cmcpJS = false
	}
	delete(sc.held, world)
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

// CmcpShow shows a screen of the world's active CMCP context ("" returns to the game's choice):
// what a click on the frame's screen column does.
func (e *Engine) CmcpShow(world, screen string) {
	e.post(func() {
		if e.sc != nil && e.sc.rs != nil && e.sc.cmcp[world] != nil {
			e.sc.rs.Raise(world, "cmcp.show", screen)
		}
	})
}

// ---- downloads over plain http ----

// allowHTTP is fetch's AllowHTTP for a package's downloads. A world opened as a local development
// game, or TF's %cmcp_dev_loopback_http, allows it for every package; cmcp-0.2 gets it without
// either when the game runs on this machine (the world's host or the address the connection
// reached is loopback), as in wpmu. The fetch layer still accepts an http origin only when it is
// loopback and the one the game announced.
func (e *Engine) allowHTTP(p perm.Principal) bool {
	s := e.sessions[p.World]
	if s == nil {
		return false
	}
	local := loopbackHost(s.world.Host) || loopbackHost(addrHost(s.addr))
	if !local {
		return false
	}
	if e.devHTTP[p.World] || p.ID == cmcpExtID {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(e.in.Var("cmcp_dev_loopback_http"))) {
	case "on", "1", "yes", "true":
		return true
	}
	return false
}

// loopbackHost reports a host name or address on this machine.
func loopbackHost(h string) bool {
	h = strings.ToLower(hostOnly(h))
	if h == "localhost" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

func hostOnly(h string) string { return strings.Trim(strings.TrimSpace(h), "[]") }

// addrHost is the address part of a session's "ip port".
func addrHost(addr string) string {
	if f := strings.Fields(addr); len(f) > 0 {
		return hostOnly(f[0])
	}
	return ""
}

// ---- events the extension raises for the window ----

// windowEvents are the JS events the window draws: cmcp-0.2's sounds, alerts and notices.
var windowEvents = map[string]bool{"cmcp.sound": true, "cmcp.event": true, "cmcp.notice": true, "cmcp.echo": true}

// eventBus is the JS runtimes' event bus (lang/js EventBus). Loop-owned.
type eventBus struct {
	subs    map[string]map[int]func(args ...any)
	n       int
	forward func(session, name string, args []any)
}

func newEventBus(forward func(session, name string, args []any)) *eventBus {
	return &eventBus{subs: map[string]map[int]func(args ...any){}, forward: forward}
}

func (b *eventBus) Subscribe(session, name string, fn func(args ...any)) func() {
	k := session + "\x00" + name
	if b.subs[k] == nil {
		b.subs[k] = map[int]func(args ...any){}
	}
	b.n++
	id := b.n
	b.subs[k][id] = fn
	return func() { delete(b.subs[k], id) }
}

func (b *eventBus) Raise(session, name string, args ...any) {
	if windowEvents[name] && b.forward != nil {
		b.forward(session, name, args)
	}
	m := b.subs[session+"\x00"+name]
	ids := make([]int, 0, len(m))
	for id := range m {
		ids = append(ids, id)
	}
	sort.Ints(ids)
	for _, id := range ids {
		if fn := m[id]; fn != nil {
			fn(args...)
		}
	}
}

// forwardJSEvent sends an extension's event to the window as "cmcp-js" {session, name, args}.
func (e *Engine) forwardJSEvent(session, name string, args []any) {
	if args == nil {
		args = []any{}
	}
	e.emitOnce(session, "cmcp-js", map[string]any{"session": session, "name": name, "args": args})
}

// ---- the permission prompt (06: named, scoped, remembered, revocable) ----

// PermQuestion is the window's permission prompt (frontend contract: PermQuestion).
type PermQuestion struct {
	ID      int    `json:"id"`
	World   string `json:"world"`
	Subject string `json:"subject"` // the package or extension id
	Kind    string `json:"kind"`    // "package" or "extension"
	Signer  string `json:"signer"`  // its signer key or hash, "" = unsigned
	Cap     string `json:"cap"`
	Why     string `json:"why"`
}

type permAsks struct {
	next    int
	pending map[int]func(perm.Answer)
	asked   map[int]PermQuestion
}

// jsAsker answers permission questions from JavaScript. cmcp-0.2 gets the GMCP data packages its
// game's definition declares, for its world only and only while CMCP runs there (automatic
// session grants, revoked when CMCP stops). Everything else is a prompt in the window: Allow once,
// Always allow in this world, or Deny (remembered for this session so a package cannot nag).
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
	e.askPerm(q, answer)
}

func (e *Engine) askPerm(q perm.Question, answer func(perm.Answer)) {
	pa := &e.asks
	if pa.pending == nil {
		pa.pending, pa.asked = map[int]func(perm.Answer){}, map[int]PermQuestion{}
	}
	pa.next++
	kind := "package"
	if q.Principal.Kind == perm.Extension {
		kind = "extension"
	}
	pq := PermQuestion{ID: pa.next, World: q.Principal.World, Subject: q.Principal.ID, Kind: kind, Signer: q.Principal.Hash, Cap: string(q.Cap), Why: q.Why}
	pa.pending[pq.ID], pa.asked[pq.ID] = answer, pq
	e.echoTo(e.sessions[pq.World], "", fmt.Sprintf("%% %s asks for %s (%s): answer in the window.", pq.Subject, pq.Cap, pq.Why))
	e.emitOnce(pq.World, "perm-ask", pq)
}

// PendingPermissions lists the questions not answered yet (a window that reloads asks again).
func (e *Engine) PendingPermissions() []PermQuestion {
	var out []PermQuestion
	_ = e.Do(func() {
		for _, q := range e.asks.asked {
			out = append(out, q)
		}
	})
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// AnswerPermission answers a prompt: "once", "always" or "deny".
func (e *Engine) AnswerPermission(id int, answer string) error {
	var a perm.Answer
	switch answer {
	case "once":
		a = perm.AllowOnce
	case "always":
		a = perm.AllowAlways
	case "deny":
		a = perm.DenyAnswer
	default:
		return fmt.Errorf("permission answer %q: want once, always or deny", answer)
	}
	var err error
	_ = e.Do(func() {
		f, ok := e.asks.pending[id]
		if !ok {
			err = errors.New("that permission question was already answered")
			return
		}
		delete(e.asks.pending, id)
		delete(e.asks.asked, id)
		f(a)
		if a == perm.AllowAlways {
			e.saveGrants()
		}
		e.emitOnce("", "perm-answered", map[string]any{"id": id})
	})
	return err
}

// GrantInfo is one remembered grant (Preferences > Security).
type GrantInfo struct {
	World   string `json:"world"`
	Subject string `json:"subject"`
	Signer  string `json:"signer"`
	Cap     string `json:"cap"`
	Since   string `json:"since"`
}

// Grants lists the remembered grants.
func (e *Engine) Grants() []GrantInfo {
	out := []GrantInfo{}
	_ = e.Do(func() {
		for _, g := range e.scr().pm.Remembered() {
			out = append(out, GrantInfo{World: g.World, Subject: g.Subject, Signer: g.Key, Cap: string(g.Cap), Since: g.Since.Format("2006-01-02")})
		}
	})
	return out
}

// RevokeGrant removes a remembered grant; the package's next call needing it asks again.
func (e *Engine) RevokeGrant(g GrantInfo) error {
	var err error
	_ = e.Do(func() {
		p := perm.Principal{Kind: perm.WorldPkg, ID: g.Subject, World: g.World, Hash: g.Signer}
		if err = e.scr().pm.Revoke(p, perm.Capability(g.Cap)); err == nil {
			e.saveGrants()
		}
	})
	return err
}

func (e *Engine) loadGrants() []perm.Grant {
	if e.o.PermFile == "" {
		return nil
	}
	f, err := os.Open(e.o.PermFile)
	if err != nil {
		return nil
	}
	defer f.Close()
	gs, err := perm.ReadJSON(f)
	if err != nil {
		e.echo("% " + e.o.PermFile + ": " + err.Error())
		return nil
	}
	return gs
}

func (e *Engine) saveGrants() {
	if e.o.PermFile == "" || e.sc == nil {
		return
	}
	if err := os.MkdirAll(filepath.Dir(e.o.PermFile), 0o700); err != nil {
		e.echo("% permissions: " + err.Error())
		return
	}
	tmp := e.o.PermFile + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err == nil {
		err = perm.WriteJSON(f, e.sc.pm.Remembered())
		if cerr := f.Close(); err == nil {
			err = cerr
		}
	}
	if err == nil {
		err = os.Rename(tmp, e.o.PermFile)
	}
	if err != nil {
		_ = os.Remove(tmp)
		e.echo("% permissions: " + err.Error())
	}
}

// ---- script limits (Preferences > Advanced > Script limits) ----

type limitsState struct {
	mu     sync.RWMutex
	global core.ScriptLimits
	worlds map[string]core.ScriptLimits // by saved world id
}

// SetScriptLimits sets the global limits and the per-world overrides (keyed by saved world id; a
// zero field inherits). Running runtimes read them at their next call.
func (e *Engine) SetScriptLimits(global core.ScriptLimits, worlds map[string]core.ScriptLimits) error {
	if err := global.WithDefaults().Validate(); err != nil {
		return err
	}
	for id, w := range worlds {
		if err := global.WithDefaults().Merge(w).Validate(); err != nil {
			return fmt.Errorf("world %s: %w", id, err)
		}
	}
	e.lim.mu.Lock()
	e.lim.global = global
	e.lim.worlds = worlds
	e.lim.mu.Unlock()
	return nil
}

// limits are a world's script limits: the defaults, the global settings, the world's override.
// On the loop (lang/lua and lang/js call it).
func (e *Engine) limits(world string) core.ScriptLimits {
	e.lim.mu.RLock()
	defer e.lim.mu.RUnlock()
	l := e.lim.global.WithDefaults()
	if s := e.sessions[world]; s != nil && s.worldID != "" {
		if o, ok := e.lim.worlds[s.worldID]; ok {
			l = l.Merge(o)
		}
	}
	return l
}
