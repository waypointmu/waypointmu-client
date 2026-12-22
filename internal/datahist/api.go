// SPDX-License-Identifier: GPL-3.0-or-later

package datahist

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Account is the signed-in platform account, as the app knows it. Session returns the PostgREST
// base address, the access token and the account id; an empty token means nobody is signed in.
// Implementations refresh a token that has expired.
type Account interface {
	Session(ctx context.Context) (rest, token, account string, err error)
}

// Errors the callers tell apart.
var (
	ErrNotSignedIn = errors.New("not signed in")
	ErrNoHistory   = errors.New("no such history")
)

// RefusedError is a refusal by the platform (its status and its own message).
type RefusedError struct {
	Status  int
	Message string
}

func (e *RefusedError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return fmt.Sprintf("the platform answered %d", e.Status)
}

// Client calls the history functions of the platform's API.
type Client struct {
	Account Account
	HTTP    *http.Client
}

// Held is one row of api.my_history.
type Held struct {
	Session   string     `json:"session"`
	Relay     string     `json:"relay"`
	HolderID  string     `json:"holder_id"`
	World     string     `json:"world"`
	Address   string     `json:"address"`
	OpenedAt  time.Time  `json:"opened_at"`
	ClosedAt  *time.Time `json:"closed_at"`
	LastRefAt *time.Time `json:"last_ref_at"`
	Keep      bool       `json:"keep"`
	Lost      bool       `json:"lost"`
	Bytes     int64      `json:"bytes"`
	SeqEnd    int64      `json:"seq_end"`
	ExpiresAt *time.Time `json:"expires_at"`
}

// Chunk is one row of api.get_history_chunks, its text still sealed.
type Chunk struct {
	SeqStart int64
	SeqEnd   int64
	Sealed   []byte
	KeyID    string
}

// bytea is a PostgREST bytea, which comes as the JSON text "\x" and hex digits.
type bytea []byte

func (b *bytea) UnmarshalJSON(d []byte) error {
	var s string
	if err := json.Unmarshal(d, &s); err != nil {
		return err
	}
	raw, err := hex.DecodeString(strings.TrimPrefix(s, `\x`))
	if err != nil {
		return errors.New("a stored chunk is not hex")
	}
	*b = raw
	return nil
}

func (c *Client) rpc(ctx context.Context, fn string, args any, out any) error {
	if c == nil || c.Account == nil {
		return ErrNotSignedIn
	}
	rest, token, _, err := c.Account.Session(ctx)
	if err != nil {
		return err
	}
	if token == "" || rest == "" {
		return ErrNotSignedIn
	}
	body, _ := json.Marshal(args)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(rest, "/")+"/rpc/"+fn, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	h := c.HTTP
	if h == nil {
		h = &http.Client{Timeout: 30 * time.Second}
	}
	res, err := h.Do(req)
	if err != nil {
		return errors.New("the platform cannot be reached right now")
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if res.StatusCode >= 300 {
		var m struct {
			Message string `json:"message"`
		}
		_ = json.Unmarshal(data, &m)
		switch res.StatusCode {
		case http.StatusUnauthorized:
			return ErrNotSignedIn
		case http.StatusNotFound:
			return ErrNoHistory
		}
		return &RefusedError{Status: res.StatusCode, Message: m.Message}
	}
	if out == nil || len(bytes.TrimSpace(data)) == 0 {
		return nil
	}
	return json.Unmarshal(data, out)
}

// MyHistory lists the games whose history the platform holds for the signed-in account.
func (c *Client) MyHistory(ctx context.Context) ([]Held, error) {
	var out []Held
	return out, c.rpc(ctx, "my_history", map[string]any{}, &out)
}

// Chunks returns up to limit chunks of a session whose end is at or after from, oldest first.
func (c *Client) Chunks(ctx context.Context, session string, from int64, limit int) ([]Chunk, error) {
	var rows []struct {
		SeqStart int64  `json:"seq_start"`
		SeqEnd   int64  `json:"seq_end"`
		Sealed   bytea  `json:"sealed"`
		KeyID    string `json:"key_id"`
	}
	if err := c.rpc(ctx, "get_history_chunks", map[string]any{"p_session": session, "p_from_seq": from, "p_limit": limit}, &rows); err != nil {
		return nil, err
	}
	out := make([]Chunk, len(rows))
	for i, r := range rows {
		out[i] = Chunk{SeqStart: r.SeqStart, SeqEnd: r.SeqEnd, Sealed: r.Sealed, KeyID: r.KeyID}
	}
	return out, nil
}

// Keep marks a game's history to be kept (or not).
func (c *Client) Keep(ctx context.Context, session string, keep bool) error {
	return c.rpc(ctx, "keep_history", map[string]any{"p_session": session, "p_keep": keep}, nil)
}

// Forget deletes a game's history from the data layer.
func (c *Client) Forget(ctx context.Context, session string) error {
	return c.rpc(ctx, "forget_history", map[string]any{"p_session": session}, nil)
}

// SignOut applies the log-out choice: keep every game's history (true) or delete it (false). It
// returns how many games it kept or forgot.
func (c *Client) SignOut(ctx context.Context, keep bool) (int, error) {
	var n int
	return n, c.rpc(ctx, "sign_out_history", map[string]any{"p_keep": keep}, &n)
}
