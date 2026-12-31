// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"slices"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"github.com/waypointmu/waypointmu-client/internal/online"
	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/app/engine"
)

// Waypoint Online (internal/online): sign-in through the website, the account, the World Catalog
// and the public relay. A world goes through the public relay when its Via is "relay"
// (app/relay.Via, as on the phone); paired relays keep their own ids and are unchanged.

// onlineTimeout bounds one question to the service.
const onlineTimeout = 20 * time.Second

// startOnline makes the sign-in and the public relay's dialer, before the engine that uses it.
func (a *App) startOnline(ctx context.Context, dir string, secret func(string)) *online.Hosted {
	at, store := onlineSetup(a.sec)
	c := online.New(online.Options{
		Config:  at,
		Secrets: store,
		Open: func(u string) error {
			wailsruntime.BrowserOpenURL(ctx, u)
			return nil
		},
		Changed: func() { a.emit("online", nil) },
		Secret:  secret,
		SyncKey: a.keepSyncKey,
	})
	h := online.NewHosted(c, filepath.Join(dir, "online"), version)
	a.mu.Lock()
	a.online, a.hosted = c, h
	a.mu.Unlock()
	return h
}

// runOnline keeps the sign-in current while the window is up.
func (a *App) runOnline(ctx context.Context) {
	c, h, err := a.onlineSvc()
	if err != nil {
		return
	}
	if c.SignedIn() {
		go func() {
			one, cancel := context.WithTimeout(ctx, onlineTimeout)
			defer cancel()
			_ = c.Refresh(one)
		}()
	}
	go h.KeepFresh(ctx)
}

func (a *App) onlineSvc() (*online.Client, *online.Hosted, error) {
	a.waitStarted()
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.online == nil {
		return nil, nil, errNotReady
	}
	return a.online, a.hosted, nil
}

// savedVia is a saved world's connection choice, by the name TinyFugue knows it by.
func savedVia(cfg *config.Store) func(string) string {
	return func(name string) string {
		for _, w := range cfg.Worlds() {
			if config.TFWorldName(w.Name) == name {
				return w.Via
			}
		}
		return ""
	}
}

var _ engine.Dialer = (*online.Hosted)(nil)

// OnlineView is the account as the window shows it.
type OnlineView struct {
	online.State
	// Relay is whether the public relay can be chosen: "ready", "signin" or "unavailable".
	Relay string `json:"relay"`
}

// OnlineState is who is signed in.
func (a *App) OnlineState() (OnlineView, error) {
	c, _, err := a.onlineSvc()
	if err != nil {
		return OnlineView{}, err
	}
	v := OnlineView{State: c.State(), Relay: "signin"}
	if v.SignedIn {
		v.Relay = "ready"
		if v.Known && !slices.Contains(v.Caps, "relay.connect") {
			v.Relay = "unavailable"
		}
	}
	return v, nil
}

// onlineSay writes a line about the account in the console. The sign-in page's address is never
// written: it holds the attempt's key, and console lines can reach logs and history.
func (a *App) onlineSay(text string) {
	if e, err := a.engine(); err == nil {
		e.Say("", "% Waypoint Online: "+text)
	}
}

// OnlineSignIn opens the website and returns when the player has signed in there, or gave up. What
// happens is said in the console. While one is waiting, it only opens the page again.
func (a *App) OnlineSignIn() error {
	c, _, err := a.onlineSvc()
	if err != nil {
		return err
	}
	if open, err := c.Reopen(); open {
		if err != nil {
			a.onlineSay("the web browser could not be opened: " + err.Error())
		} else {
			a.onlineSay("opened the sign-in page again.")
		}
		return nil
	}
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		ctx = context.Background()
	}
	a.onlineSay("opening your web browser to sign in. Choose “Sign In to Waypoint Online” again to reopen the page.")
	if err := c.SignIn(ctx); err != nil {
		if errors.Is(err, online.ErrCancelled) {
			a.onlineSay("sign-in cancelled.")
			return nil
		}
		a.onlineSay("sign-in failed: " + err.Error())
		return nil // said above; the window has nothing to add
	}
	a.onlineSay("signed in as " + c.State().Email + ".")
	one, cancel := context.WithTimeout(ctx, onlineTimeout)
	defer cancel()
	_ = c.Refresh(one) // without it the relay is offered, and refuses if it may not be used
	return nil
}

// OnlineCancelSignIn stops waiting for the browser.
func (a *App) OnlineCancelSignIn() {
	if c, _, err := a.onlineSvc(); err == nil {
		c.Cancel()
	}
}

// OnlineSignOut ends the games the public relay holds for this computer, then the sign-in.
func (a *App) OnlineSignOut() error {
	c, h, err := a.onlineSvc()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), onlineTimeout)
	defer cancel()
	h.SignOut(ctx)
	// the file key goes with the sign-in
	if id := c.UserID(); id != "" {
		_ = a.sec.Delete(syncKeyName(id))
	}
	c.SignOut(ctx)
	return nil
}

// OnlineAccount is the account's level and limits.
func (a *App) OnlineAccount() (online.Account, error) {
	c, _, err := a.onlineSvc()
	if err != nil {
		return online.Account{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), onlineTimeout)
	defer cancel()
	_ = c.Refresh(ctx)
	return c.Account(ctx)
}

// OnlineOpen opens a page of the service in the system browser: "password" (the web client, where
// the password is changed together with what it protects) or "account" (the website).
func (a *App) OnlineOpen(page string) error {
	c, _, err := a.onlineSvc()
	if err != nil {
		return err
	}
	u := c.Config().Site + "/account/"
	if page == "password" {
		u = c.Config().Play + "/"
	}
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	wailsruntime.BrowserOpenURL(ctx, u)
	return nil
}

// OnlineGamePage opens a catalog game's page on the website in the system browser; "" opens the list.
func (a *App) OnlineGamePage(id string) error {
	c, _, err := a.onlineSvc()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), onlineTimeout)
	defer cancel()
	u := c.GamePage(ctx, id)
	a.mu.RLock()
	run := a.ctx
	a.mu.RUnlock()
	wailsruntime.BrowserOpenURL(run, u)
	return nil
}

// OnlineReportAbuse sends a report of abuse.
func (a *App) OnlineReportAbuse(game, when, what, contact string) error {
	c, _, err := a.onlineSvc()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), onlineTimeout)
	defer cancel()
	return c.ReportAbuse(ctx, game, when, what, contact)
}

// OnlineCatalog reads the World Catalog (search, one entry, filter counts, activity).
func (a *App) OnlineCatalog(fn string, args map[string]any) (json.RawMessage, error) {
	c, _, err := a.onlineSvc()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), onlineTimeout)
	defer cancel()
	return c.Catalog(ctx, fn, args)
}
