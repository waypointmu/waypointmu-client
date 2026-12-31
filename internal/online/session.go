// SPDX-License-Identifier: GPL-3.0-or-later

package online

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// tokens is GoTrue's token answer.
type tokens struct {
	Access  string  `json:"access_token"`
	Refresh string  `json:"refresh_token"`
	Expires float64 `json:"expires_in"`
	User    struct {
		ID    string `json:"id"`
		Email string `json:"email"`
	} `json:"user"`
}

// keep takes a token answer: the refresh token goes to the keychain before anything uses it.
func (c *Client) keep(t tokens) error {
	if t.Access == "" || t.Refresh == "" {
		return errors.New("the sign-in server gave an answer this application does not understand")
	}
	c.o.Secret(t.Access)
	c.o.Secret(t.Refresh)
	s := stored{Refresh: t.Refresh, ID: t.User.ID, Email: t.User.Email}
	cl := claims(t.Access)
	if s.ID == "" {
		s.ID = cl.Sub
	}
	if s.Email == "" {
		s.Email = cl.Email
	}
	raw, _ := json.Marshal(s)
	err := c.o.Secrets.Set(secretKey, string(raw))
	if err != nil {
		return fmt.Errorf("the sign-in could not be kept in the system keychain: %w", err)
	}
	life := t.Expires
	if life <= 0 {
		life = 3600
	}
	c.mu.Lock()
	c.who, c.access = s, t.Access
	c.expires = time.Now().Add(time.Duration(life) * time.Second)
	c.mu.Unlock()
	return nil
}

func claims(token string) (out struct {
	Sub   string `json:"sub"`
	Email string `json:"email"`
}) {
	parts := strings.Split(token, ".")
	if len(parts) == 3 {
		if b, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(parts[1], "=")); err == nil {
			_ = json.Unmarshal(b, &out)
		}
	}
	return out
}

// Token is a current access token, refreshed when it is nearly spent. ErrSignedOut when there is
// no sign-in, or the server no longer accepts it.
func (c *Client) Token(ctx context.Context) (string, error) { return c.token(ctx, time.Minute) }

func (c *Client) token(ctx context.Context, margin time.Duration) (string, error) {
	c.refreshMu.Lock()
	defer c.refreshMu.Unlock()
	c.mu.Lock()
	access, expires, who := c.access, c.expires, c.who
	c.mu.Unlock()
	if who.Refresh == "" {
		return "", ErrSignedOut
	}
	if access != "" && time.Until(expires) > margin {
		return access, nil
	}
	// another window of the client may have rotated the token, or signed out
	kept := c.load()
	if kept.Refresh == "" {
		c.forget()
		c.o.Changed()
		return "", ErrSignedOut
	}
	var t tokens
	err := c.post(ctx, c.o.Config.Auth+"/token?grant_type=refresh_token", "", map[string]string{"refresh_token": kept.Refresh}, &t)
	if err != nil {
		var se *ServerError
		// only the server saying no signs the player out; a network failure does not
		if errors.As(err, &se) && se.Status >= 400 && se.Status < 500 && se.Status != 429 {
			if now := c.load(); now.Refresh != "" && now.Refresh != kept.Refresh {
				return "", errors.New("the sign-in changed while it was being renewed; try again")
			}
			c.forget()
			c.o.Changed()
			return "", ErrSignedOut
		}
		return "", err
	}
	if err := c.keep(t); err != nil {
		return "", err
	}
	return t.Access, nil
}

// SignOut ends this sign-in at the server and forgets it here. The server not answering does not
// keep the player signed in.
func (c *Client) SignOut(ctx context.Context) {
	c.Cancel()
	token, err := c.Token(ctx)
	c.forget()
	c.o.Changed()
	if err == nil {
		_ = c.post(ctx, c.o.Config.Auth+"/logout?scope=local", token, struct{}{}, nil)
	}
}

// Refresh reads the account's capabilities (api.my_profile()).
func (c *Client) Refresh(ctx context.Context) error {
	var p struct {
		Email string   `json:"email"`
		Caps  []string `json:"capabilities"`
	}
	if !c.SignedIn() {
		return nil
	}
	if err := c.asPlayer(ctx, "my_profile", struct{}{}, &p); err != nil {
		return err
	}
	c.mu.Lock()
	if c.who.Refresh != "" {
		c.caps, c.known = p.Caps, true
		if p.Email != "" {
			c.who.Email = p.Email
		}
	}
	c.mu.Unlock()
	c.o.Changed()
	return nil
}
