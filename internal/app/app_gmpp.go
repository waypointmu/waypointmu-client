// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	wline "github.com/waypointmu/waypointmu/line"
	wsess "github.com/waypointmu/waypointmu/session"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
	"github.com/waypointmu/waypointmu-client/internal/gmppsvc"
)

// The live side of gmpp (internal/gmppsvc/live.go): the engine's sessions as a gmppsvc.SessionHost.
// Progress comes as the Wails event "gmpp:progress"; the calls are the "gmpp.*" methods of DiskCall
// and, for a page that wants them apart, GmppCall.

// engineCapturer is the quiet-read entry point the engine must export for the app to read from a
// connected session in Go: Engine.capture (waypointmu app/engine/capture.go) is unexported today, the
// scripts reach it through wpmu.sessions.capture. The moment the engine exports a method of exactly
// this shape the live flows work in the window with no further change here.
type engineCapturer interface {
	Capture(world string, cmds []string, o wsess.CaptureOptions, done func([]wline.Line, error))
}

var errNoEngineCapture = &diskbridge.Error{Code: diskbridge.CodeUnsupported,
	Message: "this build's engine has no Go entry point for quiet reads (Engine.Capture) yet"}

// engineHost is the app's sessions for the live flows.
type engineHost struct{ a *App }

var _ gmppsvc.SessionHost = engineHost{}

func (h engineHost) list() ([]gmppsvc.SessionRef, string, error) {
	e, err := h.a.engine()
	if err != nil {
		return nil, "", err
	}
	ss, fg := e.Sessions()
	out := make([]gmppsvc.SessionRef, 0, len(ss))
	for _, s := range ss {
		if s.Link != "" { // a world a relay holds: no capture from here
			continue
		}
		out = append(out, gmppsvc.SessionRef{ID: s.ID, Name: s.Name, Host: s.Host, Port: s.Port, State: s.State, WorldID: s.WorldID})
	}
	return out, fg, nil
}

// List is every session a capture can reach, and the foreground one's id (gmppsvc.SessionLister).
func (h engineHost) List() ([]gmppsvc.SessionRef, string, error) { return h.list() }

var _ gmppsvc.SessionLister = engineHost{}

// Current is the foreground session: the connection the player is looking at.
func (h engineHost) Current() (gmppsvc.SessionRef, error) {
	ss, fg, err := h.list()
	if err != nil {
		return gmppsvc.SessionRef{}, err
	}
	for _, s := range ss {
		if s.ID == fg {
			return s, nil
		}
	}
	return gmppsvc.SessionRef{}, gmppsvc.ErrNoSession
}

func (h engineHost) Get(id string) (gmppsvc.SessionRef, error) {
	ss, _, err := h.list()
	if err != nil {
		return gmppsvc.SessionRef{}, err
	}
	for _, s := range ss {
		if s.ID == id {
			return s, nil
		}
	}
	return gmppsvc.SessionRef{}, gmppsvc.ErrNoSession
}

func (h engineHost) Capture(session string, req gmppsvc.HostCapture, done func([]string, error)) {
	e, err := h.a.engine()
	if err != nil {
		done(nil, err)
		return
	}
	cp, ok := any(e).(engineCapturer)
	if !ok {
		done(nil, errNoEngineCapture)
		return
	}
	cp.Capture(session, req.Cmds, wsess.CaptureOptions{Timeout: req.Timeout, Marker: req.Marker}, func(ls []wline.Line, err error) {
		switch {
		case errors.Is(err, wsess.ErrCaptureTimeout):
			err = fmt.Errorf("%w: %v", gmppsvc.ErrHostTimeout, err)
		case errors.Is(err, wsess.ErrCaptureEnded):
			err = fmt.Errorf("%w: %v", gmppsvc.ErrHostEnded, err)
		}
		out := make([]string, len(ls))
		for i, l := range ls {
			out[i] = l.Text()
		}
		done(out, err)
	})
}

// Send puts one line to the game (through the engine's send boundary).
func (h engineHost) Send(session, line string) error {
	e, err := h.a.engine()
	if err != nil {
		return err
	}
	ok := false
	_ = e.Do(func() { ok = e.Send(session, line) })
	if !ok {
		return fmt.Errorf("%w: the line was not sent", gmppsvc.ErrHostEnded)
	}
	return nil
}

// enableGmppLive connects the gmpp service to the engine's sessions and the window's events.
func (a *App) enableGmppLive(svc *gmppsvc.Service) {
	svc.EnableLive(gmppsvc.LiveOptions{
		Hub: gmppsvc.NewHub(engineHost{a}),
		Emit: func(event string, payload any) {
			a.emit(event, payload)
		},
		CancelGrace: 5 * time.Second,
	})
}

// GmppCall runs one live gmpp call ("gmpp.fetch", "gmpp.sync", ...): the same dispatcher and reply
// envelope as DiskCall, for a page that keeps the gmpp calls apart. Methods outside "gmpp." are refused.
func (a *App) GmppCall(method string, params json.RawMessage) diskbridge.Reply {
	if !strings.HasPrefix(method, "gmpp.") {
		return diskbridge.Reply{Error: &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "GmppCall takes gmpp.* methods"}}
	}
	return a.DiskCall(method, params)
}
