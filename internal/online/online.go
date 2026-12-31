// SPDX-License-Identifier: GPL-3.0-or-later

// Package online is the desktop client's side of Waypoint Online: signing in through the website
// in the system browser, the calls made as the signed-in player, and the public relay.
//
// Tokens are never put in an address or a log. Only the refresh token is kept, in the OS keychain;
// the access token stays in memory.
package online

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/waypointmu/waypointmu-client/internal/secrets"
)

// Config is where Waypoint Online is. Every value is public (the web and phone clients ship them).
type Config struct {
	Site string `json:"site"` // the website: sign-in page and code exchange
	Play string `json:"play"` // the web client: where the password is changed
	Rest string `json:"rest"` // PostgREST
	Auth string `json:"auth"` // GoTrue
	// Only a development build can set these two: a relay used instead of the one the database
	// picks, and a key some local stacks want with their calls.
	Relay  string `json:"relay,omitempty"`
	APIKey string `json:"apikey,omitempty"`
}

// Production is the live service.
var Production = Config{
	Site: "https://waypointmu.net",
	Play: "https://play.waypointmu.net",
	Rest: "https://api.waypointmu.net/rest/v1",
	Auth: "https://api.waypointmu.net/auth/v1",
}

// secretKey names the sign-in in the keychain.
const secretKey = "online-account"

// ErrSignedOut: no usable sign-in.
var ErrSignedOut = errors.New("sign in to Waypoint Online first")

// stored is what the keychain keeps.
type stored struct {
	Refresh string `json:"refresh_token"`
	ID      string `json:"id"`
	Email   string `json:"email"`
}

// State is what the window shows.
type State struct {
	SignedIn  bool     `json:"signedIn"`
	SigningIn bool     `json:"signingIn"`
	Email     string   `json:"email"`
	Caps      []string `json:"caps"`
	// Known is whether the account's capabilities have been read since start.
	Known bool `json:"known"`
}

// Options configure a Client.
type Options struct {
	Config  Config
	Secrets secrets.Store
	Open    func(url string) error // the system browser
	Changed func()                 // State() answers differently
	Secret  func(value string)     // a value the diagnostics log must never hold
	// SyncKey keeps the account's cloud sync file key, when the sign-in page could open it.
	SyncKey func(account, id, key string) error
	HTTP    *http.Client
}

// Client is the signed-in (or signed-out) application.
type Client struct {
	o Options

	refreshMu sync.Mutex // one refresh at a time: refresh tokens rotate

	mu      sync.Mutex
	who     stored
	access  string
	expires time.Time
	caps    []string
	known   bool
	cancel  context.CancelFunc // of the sign-in waiting for the browser
	attempt int                // which sign-in that is
	page    string             // and the page it opened, with its key: never logged or shown
}

// New reads the kept sign-in. It asks no server.
func New(o Options) *Client {
	if o.HTTP == nil {
		o.HTTP = &http.Client{Timeout: 15 * time.Second}
	}
	// a redirected POST would carry its body (a code, a verifier or a token) somewhere else
	hc := *o.HTTP
	hc.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	o.HTTP = &hc
	if o.Changed == nil {
		o.Changed = func() {}
	}
	if o.Secret == nil {
		o.Secret = func(string) {}
	}
	c := &Client{o: o}
	c.who = c.load()
	return c
}

// Config is the addresses in use.
func (c *Client) Config() Config { return c.o.Config }

func (c *Client) load() stored {
	var s stored
	v, err := c.o.Secrets.Get(secretKey)
	if err != nil || json.Unmarshal([]byte(v), &s) != nil || s.Refresh == "" {
		return stored{}
	}
	c.o.Secret(s.Refresh)
	return s
}

// State is the account as last known.
func (c *Client) State() State {
	c.mu.Lock()
	defer c.mu.Unlock()
	return State{SignedIn: c.who.Refresh != "", SigningIn: c.cancel != nil, Email: c.who.Email,
		Caps: append([]string{}, c.caps...), Known: c.known}
}

// SignedIn reports whether there is a sign-in.
func (c *Client) SignedIn() bool { return c.State().SignedIn }

func (c *Client) forget() {
	c.mu.Lock()
	c.who, c.access, c.expires, c.caps, c.known = stored{}, "", time.Time{}, nil, false
	c.mu.Unlock()
	_ = c.o.Secrets.Delete(secretKey)
}
