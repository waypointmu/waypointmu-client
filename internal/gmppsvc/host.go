// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/waypointmu/gmpp/api"
)

// SessionRef names a game session the app holds.
type SessionRef struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Host  string `json:"host,omitempty"`
	Port  int    `json:"port,omitempty"`
	State string `json:"state,omitempty"` // connecting | connected | ended
	// WorldID is the world the session was opened from (a world of the player's list), when it has one.
	WorldID string `json:"worldId,omitempty"`
}

// SessionLister is what a host can add to SessionHost: every session it holds, and the id of the one in front
// ("" when none). Sessions a capture cannot reach (a world a relay holds) are not listed.
type SessionLister interface {
	List() ([]SessionRef, string, error)
}

// HostCapture is one quiet read asked of the session: the commands only. The host's own capturer
// brackets them with its BEGIN and END marker lines (waypointmu session.Capturer, "think
// SQUATCAP-<token>-BEGIN ... -END"), so the adapter never adds markers of its own: that would
// double-frame, and the lines between the two would be the inner markers.
type HostCapture struct {
	Cmds    []string
	Timeout time.Duration
	// Marker is the capturer's marker template ("think %s"; "" is the session's own).
	Marker string
}

// The errors a SessionHost reports (wrap them with %w); the adapter maps them to gmpp's.
var (
	// ErrNoSession: there is no session to use (none open, or the id is unknown).
	ErrNoSession = errors.New("gmppsvc: no open game session")
	// ErrHostTimeout: the END marker did not come (session.ErrCaptureTimeout).
	ErrHostTimeout = errors.New("gmppsvc: the capture timed out")
	// ErrHostEnded: the session ended or was never connected (session.ErrCaptureEnded).
	ErrHostEnded = errors.New("gmppsvc: the session ended")
)

// SessionHost is what the adapter needs from the app's engine. The desktop app implements it over
// the engine's sessions (app_gmpp.go); the dev host (ConsoleHost) over `cobralaunch console`.
//
// Capture calls done exactly once, on any goroutine, with the lines the game printed between the
// markers (the text of each line as the engine decoded it; colour is not kept) or an error.
// Calls arrive one at a time per session (the adapter's gate), but a host must not rely on it.
type SessionHost interface {
	// Current is the session the player is looking at (ErrNoSession when there is none).
	Current() (SessionRef, error)
	// Get looks a session up by id (ErrNoSession when unknown).
	Get(id string) (SessionRef, error)
	// Capture runs one quiet read.
	Capture(session string, req HostCapture, done func(lines []string, err error))
	// Send sends one line to the game, nothing more.
	Send(session, line string) error
}

// sessState is what is shared by every caller of one game connection: the one-at-a-time gate and
// the flood limiter. The quota belongs to the connection, so it lives here and not in a transport.
type sessState struct {
	gate chan struct{} // capacity 1: held for a capture or a send
	lim  *Limiter
}

// Hub keeps the per-session state: one gate and one limiter for each game connection, however many
// projects or callers use it.
type Hub struct {
	Host SessionHost
	// Now and Sleep are test seams of the limiters (nil: the clock).
	Now   func() time.Time
	Sleep func(ctx context.Context, d time.Duration) error
	mu    sync.Mutex
	ss    map[string]*sessState
}

// NewHub makes the Hub of a host.
func NewHub(h SessionHost) *Hub { return &Hub{Host: h, ss: map[string]*sessState{}} }

func (h *Hub) state(id string) *sessState {
	h.mu.Lock()
	defer h.mu.Unlock()
	s := h.ss[id]
	if s == nil {
		s = &sessState{gate: make(chan struct{}, 1), lim: NewLimiter(api.Pace{}, h.Now, h.Sleep)}
		h.ss[id] = s
	}
	return s
}

// Forget drops the state of a session that ended.
func (h *Hub) Forget(id string) {
	h.mu.Lock()
	delete(h.ss, id)
	h.mu.Unlock()
}
