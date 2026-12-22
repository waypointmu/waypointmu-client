// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"context"
	"errors"
	"os"
	"time"

	"github.com/waypointmu/waypointmu/front/gui"

	"github.com/waypointmu/waypointmu-client/internal/attach"
	"github.com/waypointmu/waypointmu-client/internal/datahist"
)

// The data layer's history (internal/datahist): the platform's sealed copy of a relay session's
// text, read with the signed-in account's token and the account's history key.
//
// The desktop has no platform sign-in yet, and cloud features are hidden and off by default. Whatever adds one calls SetPlatformAccount with an
// object that returns the PostgREST address, the access token and the account id; until then no
// data layer is read and every method here says nobody is signed in. A history_key frame (which a
// relay sends once per attach) is kept with StoreHistoryKey, in the OS keychain (internal/secrets:
// no plaintext fallback); the desktop's relay link does not receive that frame today, so nothing
// calls it yet either.

// CloudHistory is the data-layer history calls the window can make. It is a type of its own, apart
// from App, so that nothing in it is bound to the page unless cloud features are on: the desktop
// needs no platform sign-in, and until the cloud services are tackled the whole of it is hidden and
// inert. Off (the default) the App never reads a data layer (dataClient is nil, attach.Options.Data
// stays nil) and these methods are not bound; called from Go they say ErrCloudDisabled.
type CloudHistory struct{ a *App }

// ErrCloudDisabled is what every CloudHistory call returns while cloud features are off.
var ErrCloudDisabled = errors.New("cloud features are not enabled")

// CloudFeaturesEnv names the environment variable that turns cloud features on (any non-empty value
// but 0). Nothing in the window mentions it.
const CloudFeaturesEnv = "WAYPOINTMU_CLOUD_FEATURES"

// CloudFeaturesRequested reports whether the environment asks for cloud features.
func CloudFeaturesRequested() bool {
	v := os.Getenv(CloudFeaturesEnv)
	return v != "" && v != "0"
}

// EnableCloudHistory turns cloud history on (or off) for a. Call it before the window starts: the
// attach service reads it once. It is a function, not a method, so the page cannot call it.
func EnableCloudHistory(a *App, on bool) {
	a.mu.Lock()
	a.cloudOn = on
	a.mu.Unlock()
}

// CloudOf is the cloud history calls of a, for Go callers (whatever adds the platform sign-in).
func CloudOf(a *App) *CloudHistory { return &CloudHistory{a: a} }

// BoundCloud is what the window binds for cloud history: nil unless it is on (nothing is bound).
func BoundCloud(a *App) any {
	a.mu.RLock()
	on := a.cloudOn
	a.mu.RUnlock()
	if !on {
		return nil
	}
	return Bound(&CloudHistory{a: a})
}

func (h *CloudHistory) enabled() bool {
	h.a.mu.RLock()
	defer h.a.mu.RUnlock()
	return h.a.cloudOn
}

// SetPlatformAccount sets (nil: clears) the platform account history is read with. It takes effect
// for relay tabs opened after it (the attach service is made once; see app_attach.go).
func (h *CloudHistory) SetPlatformAccount(acc datahist.Account) {
	if !h.enabled() {
		return
	}
	h.a.mu.Lock()
	h.a.platform = acc
	h.a.mu.Unlock()
}

func (a *App) dataClient() *datahist.Client {
	a.mu.RLock()
	acc, on := a.platform, a.cloudOn
	a.mu.RUnlock()
	if !on || acc == nil {
		return nil
	}
	return &datahist.Client{Account: acc}
}

// dataLayer is the attach service's data-layer source: nil (no data layer, nothing changes) with no
// platform account.
func (a *App) dataLayer() attach.HistorySource {
	c := a.dataClient()
	if c == nil {
		return nil
	}
	return &datahist.Source{Client: c, Keys: datahist.Keys{S: a.sec}}
}

// StoreHistoryKey keeps the account's history key from a history_key frame. The key is never
// logged and never written to a file.
func (h *CloudHistory) StoreHistoryKey(account, id, key string) error {
	if !h.enabled() {
		return ErrCloudDisabled
	}
	return datahist.Keys{S: h.a.sec}.Put(account, id, key)
}

// HeldHistory is a game the data layer holds history for, as the window lists it.
type HeldHistory struct {
	datahist.Held
	// HasKey says this device holds the key the history was sealed with (false: it is stored but
	// cannot be read here).
	HasKey bool `json:"hasKey"`
	// Text is the row in words, for a screen reader.
	Text string `json:"text"`
}

// MyHistory lists the games whose history the platform holds for the signed-in account. Signed
// out, it returns an empty list and no error.
func (h *CloudHistory) MyHistory() ([]HeldHistory, error) {
	if !h.enabled() {
		return nil, ErrCloudDisabled
	}
	c := h.a.dataClient()
	if c == nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	rows, err := c.MyHistory(ctx)
	if errors.Is(err, datahist.ErrNotSignedIn) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	_, _, acct, _ := c.Account.Session(ctx)
	// my_history does not say which key a game's chunks are sealed with, so HasKey is "this device
	// holds a history key for this account"
	has := datahist.Keys{S: h.a.sec}.Any(acct)
	out := make([]HeldHistory, len(rows))
	for i, r := range rows {
		out[i] = HeldHistory{Held: r, HasKey: has, Text: heldText(r)}
		if !has {
			out[i].Text += ", " + datahist.NoKeyText
		}
	}
	return out, nil
}

// KeepHistory keeps (or stops keeping) a game's history in the data layer past its expiry.
func (h *CloudHistory) KeepHistory(session string, keep bool) error {
	return h.a.dataCall(func(ctx context.Context, c *datahist.Client) error { return c.Keep(ctx, session, keep) })
}

// ForgetHistory deletes a game's history from the data layer.
func (h *CloudHistory) ForgetHistory(session string) error {
	return h.a.dataCall(func(ctx context.Context, c *datahist.Client) error { return c.Forget(ctx, session) })
}

// SignOutHistory applies the choice made at log out: "Log out and keep files" (keep true) keeps
// every game's history in the data layer, "Log out" (false) deletes it. It returns how many games
// it kept or forgot. It does not sign out; the caller does that after it.
func (h *CloudHistory) SignOutHistory(keep bool) (int, error) {
	n := 0
	err := h.a.dataCall(func(ctx context.Context, c *datahist.Client) (err error) { n, err = c.SignOut(ctx, keep); return })
	return n, err
}

func (a *App) dataCall(f func(context.Context, *datahist.Client) error) error {
	a.mu.RLock()
	on := a.cloudOn
	a.mu.RUnlock()
	if !on {
		return ErrCloudDisabled
	}
	c := a.dataClient()
	if c == nil {
		return datahist.ErrNotSignedIn
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	return f(ctx, c)
}

// ReadStoredHistory reads a game's history from the data layer (the 'My history' list's open
// action): lines for the window, with history-gap lines where text is missing or cannot be read
// (no key on this device: its own line first). Signed out: no lines.
func (h *CloudHistory) ReadStoredHistory(session string, limit int) ([]gui.Line, error) {
	if !h.enabled() {
		return nil, ErrCloudDisabled
	}
	src, ok := h.a.dataLayer().(*datahist.Source)
	if !ok {
		return nil, nil
	}
	res, err := src.Fetch(attach.HistoryRequest{Session: session, Limit: limit})
	return res.Lines, err
}

func heldText(h datahist.Held) string {
	s := h.World
	if s == "" {
		s = h.Address
	}
	if s == "" {
		s = h.Session
	}
	switch {
	case h.Keep:
		s += ", kept"
	case h.ExpiresAt != nil:
		s += ", expires " + h.ExpiresAt.Format("2006-01-02")
	}
	if h.Lost {
		s += ", the relay was lost"
	}
	return s
}
