// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"strings"

	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/lang/tf"
	"github.com/waypointmu/waypointmu/swp/proto"

	"github.com/waypointmu/waypointmu/app/attach"
	"github.com/waypointmu/waypointmu/app/engine"
	"github.com/waypointmu/waypointmu/app/relay"
)

// appRelays are the paired relays as /connect -r sees them (waypointmu lang/tf WrapConnect;
// docs/design/05-forwarding.md, "Relays"): named as paired (their groups in the World manager); the default is
// the relay group's "Open new worlds on" (waypointmu docs/design/27); the last relay used is kept in
// state.json (internal/engine relays.go).
type appRelays struct{ a *App }

func (r appRelays) list() []attach.Squatter {
	if s, err := r.a.attachSvc(); err == nil {
		return s.List()
	}
	return nil
}

func (r appRelays) nameOf(id string) string {
	for _, q := range r.list() {
		if q.ID == id {
			return q.Name
		}
	}
	return ""
}

// Names lists the paired relays.
func (r appRelays) Names() []string {
	var out []string
	for _, q := range r.list() {
		if q.Paired {
			out = append(out, q.Name)
		}
	}
	return out
}

func (r appRelays) settings() engine.ConnectSettings {
	if _, e := r.a.built(); e != nil {
		return e.ConnectSettings()
	}
	return engine.ConnectSettings{}
}

// Default is the relay new worlds open on ("" = this computer).
func (r appRelays) Default() string {
	// lang/tf asks this right after RouteOf. A world of the public relay is opened by the engine
	// itself, so no paired default may claim it.
	r.a.mu.Lock()
	hosted := r.a.hostedRoute
	r.a.hostedRoute = false
	r.a.mu.Unlock()
	if hosted {
		return ""
	}
	if via := r.settings().Via; via != "" && via != "direct" {
		if n := r.nameOf(via); n != "" {
			return n
		}
		return via // a relay no longer paired: /connect says so
	}
	return ""
}

// savedWorld is the saved world called name (any case), if there is one.
func (r appRelays) savedWorld(name string) (config.World, bool) {
	cfg, _ := r.a.built()
	if cfg == nil || name == "" {
		return config.World{}, false
	}
	for _, w := range cfg.Worlds() {
		if strings.EqualFold(w.Name, name) {
			return w, true
		}
	}
	return config.World{}, false
}

// RouteOf is the relay a saved world is set to run through (waypointmu lang/tf WorldRoutes), so a typed
// /world or /connect goes where picking it in the World manager does. A relay no longer paired comes
// back by its id: /connect says so.
func (r appRelays) RouteOf(world string) (string, string, bool) {
	w, ok := r.savedWorld(world)
	r.a.mu.Lock()
	r.a.hostedRoute = ok && w.Via == relay.Via
	r.a.mu.Unlock()
	if !ok || w.Via == "" || w.Via == "direct" || w.Via == relay.Via {
		return "", "", false
	}
	if n := r.nameOf(w.Via); n != "" {
		return n, w.RelayWorld, true
	}
	return w.Via, w.RelayWorld, true
}

// Last is the relay the last relay connection went through.
func (r appRelays) Last() string { return r.nameOf(r.settings().LastRelay) }

// Open connects the world on the relay in the background; the world comes to the front unless -b,
// and a failure is a line in the client's output.
func (r appRelays) Open(relay string, w tf.RelayWorld) error {
	s, err := r.a.attachSvc()
	if err != nil {
		return err
	}
	go func() {
		in, err := r.open(s, relay, w)
		e, eerr := r.a.engine()
		if eerr != nil {
			return
		}
		if err != nil {
			e.Note("% /connect: " + err.Error())
			return
		}
		_ = e.SetLastRelay(in.Via)
		if !w.Bg {
			r.a.emit("foreground", map[string]any{"session": in.ID})
			_ = s.Focus(in.ID)
		}
	}()
	return nil
}

// open is the manager's path when the world is a saved one that runs on this relay (or a shortcut to
// the relay's own world), so what is typed and what is picked cannot drift; else a plain open.
func (r appRelays) open(s *attach.Service, relay string, w tf.RelayWorld) (engine.SessionInfo, error) {
	id := relay
	for _, q := range r.list() {
		if q.ID == relay || strings.EqualFold(q.Name, relay) {
			id = q.ID
		}
	}
	if sw, ok := r.savedWorld(w.Name); ok && w.Name != "" && sw.Via == id {
		return r.a.openSavedOnRelay(s, id, sw)
	}
	if w.Ref != "" {
		return s.OpenRelayWorld(id, w.Ref) // the relay's own world, attached when the relay holds it
	}
	return s.OpenOn(relay, proto.World{Name: w.Name, Ref: w.Ref, Host: w.Host, Port: w.Port, TLS: w.TLS})
}

// ConnectSettings is where new worlds open (a relay group's "Open new worlds on" in the World manager).
func (a *App) ConnectSettings() (engine.ConnectSettings, error) {
	e, err := a.engine()
	if err != nil {
		return engine.ConnectSettings{}, err
	}
	return e.ConnectSettings(), nil
}

// SetConnectVia chooses where new worlds open: "" (this computer) or a relay's id.
func (a *App) SetConnectVia(via string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetConnectVia(via)
}
