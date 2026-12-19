// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/waypointmu/gmpp/api"
)

// TransportOptions tune a SessionTransport.
type TransportOptions struct {
	// Marker is the capture marker template ("think %s"; "" the session's own, which is "think %s").
	Marker string
	// Pace, when set, replaces what the identity probe finds (a game profile's pace).
	Pace *api.Pace
	// MaxTimeout caps a capture (default 5 minutes, the capturer's own cap).
	MaxTimeout time.Duration
}

// SessionTransport is an api.Transport over one game session of the app (see SessionHost). Capture
// does not frame the commands itself: the host's capturer does, so the lines it returns are the
// game's lines between the capturer's markers and the adapter hands them on as they are (text as the
// engine decoded it, one element per line; colour and charset handling are not done here).
//
// Every call takes the connection's gate, so only one capture or send is in flight per game
// connection no matter how many transports exist, and pays the connection's Limiter first.
type SessionTransport struct {
	hub     *Hub
	session string
	st      *sessState
	opts    TransportOptions

	mu   sync.Mutex
	id   api.Identity
	pace api.Pace
}

// NewSessionTransport makes a transport on session (an id of the host). Call Identify before use:
// it reads who is connected and sets the pace.
func NewSessionTransport(h *Hub, session string, o TransportOptions) *SessionTransport {
	t := &SessionTransport{hub: h, session: session, st: h.state(session), opts: o}
	t.pace = api.Pace{Burst: api.DefaultBurst, RatePerSec: api.DefaultRate, MaxLineBytes: api.DefaultMaxLine, MaxCapture: api.DefaultMaxCapture, MaxTimeoutMs: api.DefaultMaxTimeoutMs}
	return t
}

var _ api.Transport = (*SessionTransport)(nil)

func (t *SessionTransport) maxTimeout() time.Duration {
	if t.opts.MaxTimeout > 0 {
		return t.opts.MaxTimeout
	}
	return 5 * time.Minute
}

// Caps: capture and send; no switch (the app has no way to change the account of a connected
// session: Engine.Reconnect logs in again with the stored login, there is no su/switch call).
func (t *SessionTransport) Caps() api.Caps { return api.Caps{Capture: true, Send: true} }

// Switch is not available.
func (t *SessionTransport) Switch(context.Context, api.Account) error { return api.ErrNoSwitch }

// Pace is what the connection allows (set by Identify).
func (t *SessionTransport) Pace() api.Pace {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.pace
}

// Identity is what Identify found.
func (t *SessionTransport) Identity(ctx context.Context) (api.Identity, error) {
	t.mu.Lock()
	id := t.id
	t.mu.Unlock()
	if id.Account != "" {
		return id, nil
	}
	return t.Identify(ctx)
}

// identityProbe is one line the game answers with its own tagged reply: the name and dbref of the
// connected player, whether it may examine everything (God, a wizard or See_All) and whether it is
// exempt from the command burst (God or the Builder power: CobraMUSH bsd.c burst_exempt).
const identityProbe = "think GMPPID:[name(%#)]:[%#]:[or(eq(%#,#1),hasflag(%#,WIZARD),haspower(%#,SEE_ALL))]:[or(eq(%#,#1),haspower(%#,BUILDER))]:[version()]"

// Identify asks the game who is connected (one capture: three commands against the quota) and sets
// the pace from the answer.
func (t *SessionTransport) Identify(ctx context.Context) (api.Identity, error) {
	lines, err := t.capture(ctx, []string{identityProbe}, 15*time.Second)
	if err != nil {
		return api.Identity{}, err
	}
	id, exempt, ok := parseIdentity(lines)
	if !ok {
		return api.Identity{}, fmt.Errorf("gmppsvc: the game did not answer the identity probe (%d line(s))", len(lines))
	}
	ref, _ := t.hub.Host.Get(t.session)
	id.Game = ref.Name
	t.mu.Lock()
	t.id = id
	p := t.pace
	p.Exempt = exempt
	if t.opts.Pace != nil {
		p = *t.opts.Pace
	}
	t.pace = p
	t.mu.Unlock()
	t.st.lim.Configure(p)
	return id, nil
}

// parseIdentity reads the probe's reply line.
func parseIdentity(lines [][]byte) (id api.Identity, exempt, ok bool) {
	for _, l := range lines {
		s := string(l)
		i := strings.Index(s, "GMPPID:")
		if i < 0 {
			continue
		}
		f := strings.SplitN(s[i+len("GMPPID:"):], ":", 5)
		if len(f) < 5 {
			continue
		}
		id = api.Identity{Account: f[0], Dbref: f[1], CanExamine: f[2] == "1", Server: strings.TrimSpace(f[4])}
		return id, f[3] == "1", id.Account != ""
	}
	return id, false, false
}

// Send sends lines and waits for no answer. It takes the gate (so it cannot land inside another
// capture's window) and pays for each line.
func (t *SessionTransport) Send(ctx context.Context, cmds []string) error {
	if err := t.check(cmds, 0); err != nil {
		return err
	}
	rel, err := t.acquire(ctx)
	if err != nil {
		return err
	}
	defer rel()
	if err := t.alive(); err != nil {
		return err
	}
	if err := t.st.lim.Wait(ctx, len(cmds)); err != nil {
		return err
	}
	for _, c := range cmds {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := t.hub.Host.Send(t.session, c); err != nil {
			return t.mapErr(err)
		}
	}
	return nil
}

// Capture sends the commands as one quiet read and returns the lines between the host's markers.
// gmpp's Token is only a suggestion and is not used: the capturer makes its own, unique per call.
func (t *SessionTransport) Capture(ctx context.Context, cmds []string, o api.CaptureOpts) ([][]byte, error) {
	if err := t.check(cmds, 2); err != nil {
		return nil, err
	}
	to := time.Duration(o.TimeoutMs) * time.Millisecond
	if to <= 0 {
		to = 10 * time.Second
	}
	if m := time.Duration(t.Pace().MaxTimeoutMs) * time.Millisecond; m > 0 && to > m {
		to = m
	}
	return t.capture(ctx, cmds, to)
}

func (t *SessionTransport) check(cmds []string, extra int) error {
	p := t.Pace()
	if len(cmds)+extra > capOf(p) {
		return fmt.Errorf("gmppsvc: %d commands is more than one capture may carry (%d with the markers)", len(cmds), capOf(p))
	}
	for i, c := range cmds {
		if why := api.CheckLine(c, p.MaxLine()); why != "" {
			return fmt.Errorf("gmppsvc: command %d: %s", i+1, why)
		}
	}
	return nil
}

// capOf is the commands one call may carry: the host's cap (MaxCapture, default 256).
func capOf(p api.Pace) int {
	if p.MaxCapture > 0 {
		return p.MaxCapture
	}
	return api.DefaultMaxCapture
}

// acquire takes the connection's gate; the release func gives it back.
func (t *SessionTransport) acquire(ctx context.Context) (func(), error) {
	select {
	case t.st.gate <- struct{}{}:
		return func() { <-t.st.gate }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// alive reports a connection that is not open as ErrConnectionLost.
func (t *SessionTransport) alive() error {
	ref, err := t.hub.Host.Get(t.session)
	if err != nil {
		return fmt.Errorf("%w: %v", api.ErrConnectionLost, err)
	}
	if ref.State != "" && ref.State != "connected" {
		return fmt.Errorf("%w: the session is %s", api.ErrConnectionLost, ref.State)
	}
	return nil
}

func (t *SessionTransport) mapErr(err error) error {
	switch {
	case errors.Is(err, ErrHostTimeout):
		return fmt.Errorf("%w: %v", api.ErrCaptureTimeout, err)
	case errors.Is(err, ErrHostEnded), errors.Is(err, ErrNoSession):
		return fmt.Errorf("%w: %v", api.ErrConnectionLost, err)
	}
	return err
}

type capResult struct {
	lines []string
	err   error
}

func (t *SessionTransport) capture(ctx context.Context, cmds []string, to time.Duration) ([][]byte, error) {
	if to > t.maxTimeout() {
		to = t.maxTimeout()
	}
	rel, err := t.acquire(ctx)
	if err != nil {
		return nil, err
	}
	released := false
	defer func() {
		if !released {
			rel()
		}
	}()
	if err := t.alive(); err != nil {
		return nil, err
	}
	if err := t.st.lim.Wait(ctx, len(cmds)+2); err != nil {
		return nil, err
	}
	ch := make(chan capResult, 1)
	t.hub.Host.Capture(t.session, HostCapture{Cmds: cmds, Timeout: to, Marker: t.opts.Marker}, func(l []string, e error) {
		ch <- capResult{l, e}
	})
	select {
	case r := <-ch:
		return t.finish(r)
	case <-ctx.Done():
		// The host is still running the capture; it ends by its own timeout and its late markers
		// are swallowed by the capturer. The gate stays shut until then, so the next call does not
		// queue behind a read nobody wants. gmpp counts this as a timeout.
		released = true
		go func() { <-ch; rel() }()
		return nil, ctx.Err()
	}
}

func (t *SessionTransport) finish(r capResult) ([][]byte, error) {
	out := make([][]byte, len(r.lines))
	for i, l := range r.lines {
		out[i] = []byte(strings.TrimRight(l, "\r\n"))
	}
	if r.err != nil {
		return out, t.mapErr(r.err)
	}
	return out, nil
}
