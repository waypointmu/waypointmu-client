// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"github.com/itsnotyoutoday/waypointmu/lang/tf"
	"github.com/itsnotyoutoday/waypointmu/swp/proto"

	"github.com/itsnotyoutoday/waypointmu-client/internal/attach"
	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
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
	if e, err := r.a.engine(); err == nil {
		return e.ConnectSettings()
	}
	return engine.ConnectSettings{}
}

// Default is the relay new worlds open on ("" = this computer).
func (r appRelays) Default() string {
	if via := r.settings().Via; via != "" && via != "direct" {
		if n := r.nameOf(via); n != "" {
			return n
		}
		return via // a relay no longer paired: /connect says so
	}
	return ""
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
		in, err := s.OpenOn(relay, proto.World{Name: w.Name, Ref: w.Ref, Host: w.Host, Port: w.Port, TLS: w.TLS})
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
