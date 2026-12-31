// SPDX-License-Identifier: GPL-3.0-or-later

package online

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
)

// ServerError is a server saying no.
type ServerError struct {
	Status int
	Msg    string
}

func (e *ServerError) Error() string { return e.Msg }

func (c *Client) post(ctx context.Context, at, token string, body, out any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, at, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if c.o.Config.APIKey != "" {
		req.Header.Set("apikey", c.o.Config.APIKey)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := c.o.HTTP.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err // without the address
		}
		return fmt.Errorf("Waypoint Online cannot be reached right now: %w", err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return fmt.Errorf("Waypoint Online cannot be reached right now: %w", err)
	}
	if res.StatusCode < 200 || res.StatusCode > 299 {
		var m struct {
			Message     string `json:"message"`
			Msg         string `json:"msg"`
			Description string `json:"error_description"`
		}
		_ = json.Unmarshal(data, &m)
		msg := m.Message
		for _, s := range []string{m.Msg, m.Description, fmt.Sprintf("the server answered %d", res.StatusCode)} {
			if msg == "" {
				msg = s
			}
		}
		return &ServerError{res.StatusCode, msg}
	}
	if out == nil || len(bytes.TrimSpace(data)) == 0 {
		return nil
	}
	if err := json.Unmarshal(data, out); err != nil {
		return errors.New("Waypoint Online gave an answer this application does not understand")
	}
	return nil
}

func (c *Client) rpc(ctx context.Context, fn, token string, args, out any) error {
	return c.post(ctx, c.o.Config.Rest+"/rpc/"+fn, token, args, out)
}

// asPlayer calls a function that needs the sign-in.
func (c *Client) asPlayer(ctx context.Context, fn string, args, out any) error {
	token, err := c.Token(ctx)
	if err != nil {
		return err
	}
	return c.rpc(ctx, fn, token, args, out)
}

// catalogFns are the catalog's reads the window may ask for. Each is open to anybody.
var catalogFns = map[string]bool{"catalog_search": true, "catalog_get": true, "catalog_facets": true, "catalog_activity": true, "catalog_day": true}

// Catalog reads the World Catalog, as the player when signed in and anonymously otherwise.
func (c *Client) Catalog(ctx context.Context, fn string, args map[string]any) (json.RawMessage, error) {
	if !catalogFns[fn] {
		return nil, errors.New("that is not a catalog request")
	}
	if args == nil {
		args = map[string]any{}
	}
	token, err := c.Token(ctx)
	if err != nil {
		token = "" // signed out, or the sign-in cannot be renewed now: the catalog is public
	}
	var out json.RawMessage
	err = c.rpc(ctx, fn, token, args, &out)
	return out, err
}

// Role is one of the account's levels.
type Role struct {
	Name  string  `json:"name"`
	Label string  `json:"label"`
	Until *string `json:"until"`
}

// Account is api.my_account(): the account's level and limits.
type Account struct {
	Email       string `json:"email"`
	Roles       []Role `json:"roles"`
	MaxSessions int    `json:"max_sessions"`
	PerDevice   int    `json:"per_device"`
	Idle        int    `json:"idle"`
}

// Account reads the level and limits.
func (c *Client) Account(ctx context.Context) (Account, error) {
	var a Account
	if err := c.asPlayer(ctx, "my_account", struct{}{}, &a); err != nil {
		return a, err
	}
	a.Email = c.State().Email
	if a.Roles == nil {
		a.Roles = []Role{}
	}
	return a, nil
}

// ReportAbuse sends a report; anybody may, signed in or not.
func (c *Client) ReportAbuse(ctx context.Context, game, when, what, contact string) error {
	token, err := c.Token(ctx)
	if err != nil {
		token = ""
	}
	err = c.rpc(ctx, "report_abuse", token, map[string]string{"p_game": game, "p_when": when, "p_what": what, "p_contact": contact}, nil)
	var se *ServerError
	if errors.As(err, &se) && se.Status == http.StatusTooManyRequests {
		return errors.New("we have had a lot of reports just now; please try again in an hour")
	}
	return err
}
