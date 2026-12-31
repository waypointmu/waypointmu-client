// SPDX-License-Identifier: GPL-3.0-or-later

package online

// Cloud file sync: the server's side of it, as the signed-in player. The encryption and the deciding
// are in the window; the access token stays here. The desktop never writes a sync key: no function
// below creates, replaces or recovers one.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
)

// maxChunk is the server's limit for one chunk.
const maxChunk = 1 << 20

var hashName = regexp.MustCompile(`^[0-9a-f]{64}$`)

var syncFns = map[string]bool{"my_manifests": true, "chunks_missing": true, "commit_version": true, "sync_key": true, "my_profile": true}

// Sync calls one of sync's functions. A commit may only name a file's path id, never one of the rows
// that hold keys.
func (c *Client) Sync(ctx context.Context, fn string, args map[string]any) (json.RawMessage, error) {
	if !syncFns[fn] {
		return nil, errors.New("that is not a sync request")
	}
	if args == nil {
		args = map[string]any{}
	}
	if fn == "commit_version" {
		if id, _ := args["p_path"].(string); !hashName.MatchString(id) {
			return nil, errors.New("that is not a file's record")
		}
		if gone, _ := args["p_deleted"].(bool); gone {
			return nil, errors.New("this app does not delete cloud files")
		}
	}
	var out json.RawMessage
	err := c.asPlayer(ctx, fn, args, &out)
	return out, err
}

// UserID is the account's id, "" when signed out.
func (c *Client) UserID() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.who.ID
}

// PutChunk sends one sealed chunk.
func (c *Client) PutChunk(ctx context.Context, data []byte) error {
	if len(data) == 0 || len(data) > maxChunk {
		return errors.New("a chunk is 1 byte to 1 MiB")
	}
	_, err := c.chunk(ctx, http.MethodPost, "/rpc/put_chunk", data)
	return err
}

// GetChunk reads one sealed chunk.
func (c *Client) GetChunk(ctx context.Context, hash string) ([]byte, error) {
	if !hashName.MatchString(hash) {
		return nil, errors.New("that is not a chunk")
	}
	return c.chunk(ctx, http.MethodGet, "/rpc/get_chunk?hash="+hash, nil)
}

func (c *Client) chunk(ctx context.Context, method, path string, body []byte) ([]byte, error) {
	token, err := c.Token(ctx)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, c.o.Config.Rest+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if c.o.Config.APIKey != "" {
		req.Header.Set("apikey", c.o.Config.APIKey)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/octet-stream")
	} else {
		req.Header.Set("Accept", "application/octet-stream")
	}
	res, err := c.o.HTTP.Do(req)
	if err != nil {
		return nil, errors.New("Waypoint Online cannot be reached right now")
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, maxChunk+1024))
	if err != nil {
		return nil, errors.New("Waypoint Online cannot be reached right now")
	}
	switch {
	case res.StatusCode == http.StatusRequestEntityTooLarge:
		return nil, errors.New("your cloud space is full")
	case res.StatusCode < 200 || res.StatusCode > 299:
		return nil, &ServerError{res.StatusCode, "the server refused a piece of a file"}
	}
	return data, nil
}
