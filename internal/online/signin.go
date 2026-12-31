// SPDX-License-Identifier: GPL-3.0-or-later

package online

// Signing in: in the system browser, on the website's account page, which talks to the sign-in
// server itself. The app listens on a loopback port and opens /account/?key=KEY&port=PORT, KEY
// being random and good for this one attempt. When the player confirms there, the page posts a
// refresh token to the port, in the body of a form. The app redeems it at once, which proves it,
// gives the app its access token and spends the browser's copy. The app's answer sends the browser
// back to the website, to the page that says how it went: ?app=done, or ?app=failed&why=WORD. The page and what it must do are
// in desktop-signin-contract.md.

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// signInWait is how long the browser has.
var signInWait = 5 * time.Minute

// ErrCancelled: the player gave up, here or in the browser.
var ErrCancelled = errors.New("the sign-in was cancelled")

const (
	signInPage   = "/account/"
	callbackPath = "/callback"
	maxAnswer    = 8 << 10
	doneSync     = "done:" // in place of a reason: it worked, but for sync
)

var (
	syncKeyID = regexp.MustCompile(`^[0-9a-f]{32}$`)
	syncKey   = regexp.MustCompile(`^[A-Za-z0-9+/]{43}=$`) // 32 bytes, base64
)

func random() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// origin is what a browser names as the sender of a form posted from a page at that address.
func origin(at string) string {
	u, err := url.Parse(at)
	if err != nil {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

// refuse answers what is not the website's page posting to this attempt: nothing a player is sent to.
func refuse(w http.ResponseWriter, text string) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusForbidden)
	_, _ = w.Write([]byte(text))
}

// back sends the browser on to the website's own page for how the sign-in went: "done", or why it
// failed, in one word. Nothing secret is in that address.
func (c *Client) back(w http.ResponseWriter, r *http.Request, why string) {
	q := "?app=done"
	if sync, ok := strings.CutPrefix(why, doneSync); ok {
		q += "&sync=" + sync // signed in; cloud sync is not open yet, and the page says why
	} else if why != "" {
		q = "?app=failed&why=" + why
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	http.Redirect(w, r, c.o.Config.Site+signInPage+q, http.StatusSeeOther)
}

// Cancel stops a sign-in that is waiting for the browser.
func (c *Client) Cancel() {
	c.mu.Lock()
	cancel := c.cancel
	c.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}

// Reopen opens the page of the attempt that is waiting again; false when none is.
func (c *Client) Reopen() (bool, error) {
	c.mu.Lock()
	page := c.page
	c.mu.Unlock()
	if page == "" {
		return false, nil
	}
	return true, c.o.Open(page)
}

// SignIn opens the browser and waits for it to come back. A second call replaces the first.
func (c *Client) SignIn(ctx context.Context) error {
	c.Cancel()
	ctx, cancel := context.WithTimeout(ctx, signInWait)
	defer cancel()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return fmt.Errorf("sign-in needs a port on this computer: %w", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	key := random()

	var used atomic.Bool
	got := make(chan url.Values, 1)
	done := make(chan string, 1) // why it failed, "" when it did not, for the browser
	host := "127.0.0.1:" + strconv.Itoa(port)
	site := origin(c.o.Config.Site)
	srv := &http.Server{ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 20 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// a form posted by the website's page, to this address, and nothing else
		if r.Method != http.MethodPost || r.URL.Path != callbackPath || r.Host != host || r.Header.Get("Origin") != site {
			refuse(w, "This address only takes the sign-in of the WaypointMU app.")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxAnswer)
		// only the answer to this attempt: another page guessing the port does not know the key
		if err := r.ParseForm(); err != nil || subtle.ConstantTimeCompare([]byte(r.PostForm.Get("key")), []byte(key)) != 1 {
			c.back(w, r, "expired") // an older attempt's page
			return
		}
		if !used.CompareAndSwap(false, true) {
			c.back(w, r, "used")
			return
		}
		got <- r.PostForm
		select {
		case why := <-done:
			c.back(w, r, why)
		case <-r.Context().Done():
		}
	})}
	go func() { _ = srv.Serve(ln) }()
	defer func() {
		wait, stop := context.WithTimeout(context.Background(), 2*time.Second)
		defer stop()
		if srv.Shutdown(wait) != nil {
			_ = srv.Close()
		}
	}()
	why := "refused"
	defer func() { done <- why }() // runs before the server is shut down

	c.mu.Lock()
	c.attempt++
	mine := c.attempt
	c.cancel = cancel
	c.mu.Unlock()
	c.o.Changed()
	defer func() {
		c.mu.Lock()
		if c.attempt == mine { // a newer attempt's cancel is not ours to clear
			c.cancel = nil
			c.page = ""
		}
		c.mu.Unlock()
		c.o.Changed()
	}()

	q := url.Values{}
	q.Set("key", key)
	q.Set("port", strconv.Itoa(port))
	page := c.o.Config.Site + signInPage + "?" + q.Encode()
	c.mu.Lock()
	c.page = page
	c.mu.Unlock()
	if err := c.o.Open(page); err != nil {
		return fmt.Errorf("the browser could not be opened: %w", err)
	}

	var back url.Values
	select {
	case back = <-got:
	case <-ctx.Done():
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return errors.New("the sign-in was not finished in time; try again")
		}
		return ErrCancelled
	}
	refresh := back.Get("refresh_token")
	if back.Get("error") != "" || refresh == "" {
		why = "cancelled"
		return ErrCancelled
	}
	c.o.Secret(refresh)
	var t tokens
	err = c.post(ctx, c.o.Config.Auth+"/token?grant_type=refresh_token", "", map[string]any{"refresh_token": refresh}, &t)
	if err != nil {
		return fmt.Errorf("the sign-in could not be finished: %w", err)
	}
	if ctx.Err() != nil {
		return ErrCancelled
	}
	c.refreshMu.Lock()
	err = c.keep(t)
	c.refreshMu.Unlock()
	if err != nil {
		return err
	}
	c.mu.Lock()
	c.caps, c.known = nil, false
	c.mu.Unlock()
	why = c.takeSyncKey(back)
	return nil
}

// takeSyncKey keeps the file key the page sent with the sign-in, if it did, and returns what the
// browser is told: "" or how sync stands.
func (c *Client) takeSyncKey(form url.Values) string {
	id, key := form.Get("sync_key_id"), form.Get("sync_key")
	switch {
	case syncKeyID.MatchString(id) && syncKey.MatchString(key):
		c.o.Secret(key)
		if c.o.SyncKey != nil && c.o.SyncKey(c.UserID(), id, key) == nil {
			return ""
		}
		return doneSync + "failed"
	case form.Get("sync") == "locked", form.Get("sync") == "failed":
		return doneSync + form.Get("sync")
	}
	return ""
}
