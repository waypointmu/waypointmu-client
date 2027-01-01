// SPDX-License-Identifier: GPL-3.0-or-later

package online

// The public relay. The connection itself is the engine's (app/relay, as the phone app uses it);
// this side says which relay and with which token, each time a world is dialed.

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/waypointmu/waypointmu/tfe"

	"github.com/waypointmu/waypointmu/app/engine"
	"github.com/waypointmu/waypointmu/app/relay"
	gnet "github.com/waypointmu/waypointmu/net"
	"github.com/waypointmu/waypointmu/net/telnet"
)

// Hosted is the engine's dialer for worlds that go through the public relay.
type Hosted struct {
	c     *Client
	relay *relay.Client

	mu   sync.Mutex
	used bool   // a sign-in was handed to the relay client
	last string // the name of the relay last picked, where one relay has all of a player's games
}

// NewHosted keeps what it knows of held games in dir.
func NewHosted(c *Client, dir, version string) *Hosted {
	_ = os.MkdirAll(dir, 0o700) // without it nothing is remembered; connecting still works
	h := &Hosted{c: c}
	h.relay = relay.New(relay.Options{Dir: dir, Version: version, Platform: "desktop", Place: h.place})
	return h
}

// Dial implements engine.Dialer.
func (h *Hosted) Dial(ctx context.Context, w tfe.WorldInfo, env *telnet.Env, tr *engine.DialTrace) (*gnet.Conn, error) {
	if err := h.prepare(ctx); err != nil {
		return nil, err
	}
	return h.relay.Dial(ctx, w, env, tr)
}

type assigned struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

// prepare gives the relay client a current token; each new game then asks for its relay (place).
func (h *Hosted) prepare(ctx context.Context) error {
	token, err := h.c.Token(ctx)
	if errors.Is(err, ErrSignedOut) {
		_ = h.relay.SetAccount("", "")
		return &relay.Error{Reason: relay.SignedOut, Msg: "sign in to Waypoint Online to connect through the public relay"}
	}
	if err != nil {
		return err
	}
	h.mu.Lock()
	h.used = true
	h.mu.Unlock()
	return h.relay.SetAccount("", token)
}

// place names the relay for one new game: any of the public ones, or the one that already has this
// game open from another device.
func (h *Hosted) place(ctx context.Context, host string, port int, as string, avoid []string) (relay.At, error) {
	if at := h.c.o.Config.Relay; at != "" {
		return relay.At{Name: "development", URL: at}, nil
	}
	token, err := h.c.Token(ctx)
	if err != nil {
		return relay.At{}, err
	}
	if avoid == nil {
		avoid = []string{}
	}
	var r *assigned
	err = h.c.rpc(ctx, "place_game", token, map[string]any{"p_host": host, "p_port": port, "p_as": as, "p_avoid": avoid}, &r)
	var se *ServerError
	switch {
	case errors.As(err, &se) && se.Status == http.StatusNotFound:
		// a server from before games were spread: one relay for all of them
		one, err := h.pick(ctx, token)
		if err != nil {
			return relay.At{}, err
		}
		h.mu.Lock()
		h.last = one.Name
		h.mu.Unlock()
		return relay.At(one), nil
	case errors.As(err, &se) && se.Status == http.StatusConflict:
		return relay.At{}, &relay.Error{Reason: relay.NotAllowed, Msg: "you have the most games open that your account may have"}
	case err != nil:
		return relay.At{}, err
	case r == nil || r.URL == "":
		return relay.At{}, errNoRelay
	}
	return relay.At(*r), nil
}

var errNoRelay = &relay.Error{Reason: relay.NotAllowed, Msg: "no public relay is available to this account right now"}

// pick asks for a relay, staying on one that already holds games of this account, so that a game
// open on another device is taken up and not opened twice.
func (h *Hosted) pick(ctx context.Context, token string) (assigned, error) {
	if at := h.c.o.Config.Relay; at != "" {
		return assigned{Name: "development", URL: at}, nil
	}
	h.mu.Lock()
	prefer := h.last
	h.mu.Unlock()
	var mine []assigned
	if err := h.c.rpc(ctx, "my_relays", token, struct{}{}, &mine); err == nil && len(mine) > 1 {
		if name := withGames(ctx, mine, token, prefer); name != "" {
			prefer = name
		}
	}
	args := map[string]string{}
	if prefer != "" {
		args["prefer"] = prefer
	}
	var r *assigned
	if err := h.c.rpc(ctx, "pick_relay", token, args, &r); err != nil {
		return assigned{}, err
	}
	if r == nil || r.URL == "" {
		return assigned{}, errNoRelay
	}
	return *r, nil
}

// withGames is the name of a relay holding games of this account, last first.
func withGames(ctx context.Context, list []assigned, token, last string) string {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	has := make([]bool, len(list))
	var wg sync.WaitGroup
	for i, r := range list {
		wg.Add(1)
		go func() {
			defer wg.Done()
			has[i] = holds(ctx, r.URL, token)
		}()
	}
	wg.Wait()
	for i, r := range list {
		if has[i] && r.Name == last {
			return last
		}
	}
	if i := slices.Index(has, true); i >= 0 {
		return list[i].Name
	}
	return ""
}

// holds asks a relay whether it has games of this account (?sessions=1).
func holds(ctx context.Context, raw, token string) bool {
	base, err := relay.Address(raw)
	if err != nil {
		return false
	}
	u, err := url.Parse(base)
	if err != nil {
		return false
	}
	u.RawQuery = "sessions=1"
	ws, _, err := websocket.Dial(ctx, u.String(), &websocket.DialOptions{Subprotocols: []string{"telnet"}})
	if err != nil {
		return false
	}
	defer func() { _ = ws.CloseNow() }()
	auth, _ := json.Marshal(map[string]string{"type": "auth", "token": token})
	if ws.Write(ctx, websocket.MessageText, auth) != nil {
		return false
	}
	for {
		_, p, err := ws.Read(ctx)
		if err != nil {
			return false
		}
		var m struct {
			Type     string            `json:"type"`
			Sessions []json.RawMessage `json:"sessions"`
		}
		if json.Unmarshal(p, &m) == nil && m.Type == "sessions" {
			return len(m.Sessions) > 0
		}
	}
}

// KeepFresh renews the token while the relay has connections that need it, until ctx ends.
func (h *Hosted) KeepFresh(ctx context.Context) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		h.mu.Lock()
		used := h.used
		h.mu.Unlock()
		if !used {
			continue // the relay has not been used
		}
		one, cancel := context.WithTimeout(ctx, 20*time.Second)
		token, err := h.c.token(one, 5*time.Minute)
		cancel()
		switch {
		case err == nil:
			_ = h.relay.SetAccount("", token)
		case errors.Is(err, ErrSignedOut):
			h.Drop()
		}
	}
}

// Drop cuts the connections of a sign-in that is no longer good; the relay keeps the games.
func (h *Hosted) Drop() {
	_ = h.relay.SetAccount("", "")
	h.mu.Lock()
	h.used = false
	h.mu.Unlock()
}

// SignOut ends the games the relay holds for this computer. It comes before the sign-in is revoked.
func (h *Hosted) SignOut(ctx context.Context) {
	if h.relay.Account() != "" && h.c.SignedIn() {
		// a fresh start has no token yet: without one the games could not be ended
		_ = h.prepare(ctx)
	}
	_, _ = h.relay.SignOut(ctx, false)
	h.mu.Lock()
	h.used, h.last = false, ""
	h.mu.Unlock()
}

// Shutdown is called before the app closes its connections: the relay keeps the games.
func (h *Hosted) Shutdown() { h.relay.Shutdown() }
