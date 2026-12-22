// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"errors"

	"github.com/waypointmu/waypointmu-client/internal/attach"
)

// Control of a relay's session (waypointmu docs/design/38-control-and-observing.md): the shared UI's
// own calls (the tab menu, the request prompt) and its reads. The typed /assume and /release take the
// same path (route.go controlLine). The "control" event carries a session's attach.ControlView whenever
// it changes; "control.request" is another client of the player asking for control this window holds,
// "control.request.closed" says it no longer matters. Every answer is also a `%` system line in the tab,
// so what a screen reader announces is in the output as well.

var errNotRelayTab = errors.New("control belongs to a relay tab: this session runs on this computer")

func (a *App) controlSvc(id string) (*attach.Service, error) {
	r := a.remote(id)
	if r == nil {
		return nil, errNotRelayTab
	}
	return r, nil
}

// ControlState is the control of one relay tab's session.
func (a *App) ControlState(id string) (attach.ControlView, error) {
	r, err := a.controlSvc(id)
	if err != nil {
		return attach.ControlView{}, err
	}
	return r.ControlOf(id)
}

// ControlStates is the control of every relay session, for a window that (re)loads.
func (a *App) ControlStates() ([]attach.ControlView, error) {
	r, err := a.attachSvc()
	if err != nil {
		return []attach.ControlView{}, nil
	}
	return r.ControlViews(), nil
}

// ControlAssume takes control of a relay tab's session (the tab menu's "Take control").
func (a *App) ControlAssume(id string) (attach.ControlOutcome, error) {
	return a.controlCall(id, func(r *attach.Service) (attach.ControlOutcome, error) { return r.Assume(id) })
}

// ControlRelease gives it back to the relay.
func (a *App) ControlRelease(id string) (attach.ControlOutcome, error) {
	return a.controlCall(id, func(r *attach.Service) (attach.ControlOutcome, error) { return r.Release(id) })
}

// ControlTake takes control now; force takes it from another client of the same player.
func (a *App) ControlTake(id string, force bool) (attach.ControlOutcome, error) {
	return a.controlCall(id, func(r *attach.Service) (attach.ControlOutcome, error) { return r.TakeControl(id, force) })
}

// ControlObservers sets whether other operators may type while this window controls.
func (a *App) ControlObservers(id string, on bool) (attach.ControlOutcome, error) {
	return a.controlCall(id, func(r *attach.Service) (attach.ControlOutcome, error) { return r.SetObserversType(id, on) })
}

// ControlAnswer answers a "control.request": accept hands control to the asking client, else it is ignored.
func (a *App) ControlAnswer(id, from string, accept bool) (attach.ControlOutcome, error) {
	return a.controlCall(id, func(r *attach.Service) (attach.ControlOutcome, error) {
		return r.AnswerControlRequest(id, from, accept)
	})
}

func (a *App) controlCall(id string, f func(*attach.Service) (attach.ControlOutcome, error)) (attach.ControlOutcome, error) {
	r, err := a.controlSvc(id)
	if err != nil {
		return attach.ControlOutcome{}, err
	}
	out, err := f(r)
	if err != nil {
		return out, err
	}
	if out.Text != "" {
		_ = r.Note(id, "% "+out.Text)
	}
	return out, nil
}
