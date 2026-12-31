// SPDX-License-Identifier: GPL-3.0-or-later

package app

// Cloud file sync's bindings. The window encrypts and decides (ui-desktop src/online/sync); these
// reach the server with the player's sign-in (internal/online/sync.go), the few files that may sync
// (internal/syncfiles), the file key in the keychain and what was synced.

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"

	"github.com/waypointmu/waypointmu-client/internal/secrets"
	"github.com/waypointmu/waypointmu-client/internal/syncfiles"
)

// SyncLocal is what sync starts from on this computer.
type SyncLocal struct {
	Account string `json:"account"` // "" when signed out
	Key     string `json:"key"`     // the file key as kept here, "" when not yet unlocked
	State   string `json:"state"`   // what SyncSaveState kept
	Folder  string `json:"folder"`
	// Places is where each startup file's cloud name lives here, whether or not it exists.
	Places map[string]string `json:"places"`
	Files  []syncfiles.File  `json:"files"`
}

var accountName = regexp.MustCompile(`^[0-9a-fA-F-]{8,64}$`)

func (a *App) syncAccount() (string, error) {
	c, _, err := a.onlineSvc()
	if err != nil {
		return "", err
	}
	id := c.UserID()
	if !accountName.MatchString(id) {
		return "", errors.New("sign in to Waypoint Online first")
	}
	return id, nil
}

func syncKeyName(account string) string { return "online-sync-key:" + account }

func syncStatePath(account string) (string, error) {
	dir, err := configDir()
	return filepath.Join(dir, "online", "sync-"+account+".json"), err
}

func syncPlaces() (syncfiles.Files, error) {
	dir, err := configDir()
	if err != nil {
		return syncfiles.Files{}, err
	}
	home, err := syncHome(dir)
	return syncfiles.Files{Home: home, Data: dir}, err
}

// keepSyncKey keeps the file key the website's sign-in page opened, in the form the window keeps it.
func (a *App) keepSyncKey(account, id, key string) error {
	if !accountName.MatchString(account) {
		return errors.New("no account")
	}
	kept, err := json.Marshal(map[string]string{"id": id, "key": key})
	if err != nil {
		return err
	}
	return a.sec.Set(syncKeyName(account), string(kept))
}

// SyncStamp changes when a file that may sync does; it reads no file, so the window can ask often.
func (a *App) SyncStamp() (string, error) {
	places, err := syncPlaces()
	if err != nil {
		return "", err
	}
	return places.Stamp(), nil
}

// SyncRead reports the account, the kept key and state, and the files here that may be synced.
func (a *App) SyncRead() (SyncLocal, error) {
	places, err := syncPlaces()
	if err != nil {
		return SyncLocal{}, err
	}
	out := SyncLocal{Folder: places.Folder(), Places: places.Startup(), Files: []syncfiles.File{}}
	id, err := a.syncAccount()
	if err != nil {
		return out, nil
	}
	if err := os.MkdirAll(places.Folder(), 0o700); err != nil {
		return out, err
	}
	out.Account, out.Files = id, places.List()
	key, err := a.sec.Get(syncKeyName(id))
	if err != nil && !errors.Is(err, secrets.ErrNotFound) {
		return out, err
	}
	out.Key = key
	if path, err := syncStatePath(id); err == nil {
		if raw, err := os.ReadFile(path); err == nil {
			out.State = string(raw)
		}
	}
	return out, nil
}

// SyncKeepKey keeps the file key in the keychain; "" forgets it.
func (a *App) SyncKeepKey(key string) error {
	id, err := a.syncAccount()
	if err != nil {
		return err
	}
	if key == "" {
		return a.sec.Delete(syncKeyName(id))
	}
	return a.sec.Set(syncKeyName(id), key)
}

// SyncSaveState keeps the chosen files and what was synced, for this account.
func (a *App) SyncSaveState(state string) error {
	id, err := a.syncAccount()
	if err != nil {
		return err
	}
	if !json.Valid([]byte(state)) || len(state) > 4<<20 {
		return errors.New("that is not sync's state")
	}
	path, err := syncStatePath(id)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(path+".new", []byte(state), 0o600); err != nil {
		return err
	}
	return os.Rename(path+".new", path)
}

// SyncFile reads a file that may be synced, as base64.
func (a *App) SyncFile(name string) (string, error) {
	places, err := syncPlaces()
	if err != nil {
		return "", err
	}
	data, err := places.Read(name)
	return base64.StdEncoding.EncodeToString(data), err
}

// SyncWrite replaces a file only if it still hashes to expect ("": only if there is none).
func (a *App) SyncWrite(name, expect, data string) (bool, error) {
	places, err := syncPlaces()
	if err != nil {
		return false, err
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return false, err
	}
	return places.Write(name, expect, raw)
}

// SyncCall is one of sync's server functions.
func (a *App) SyncCall(fn string, args map[string]any) (json.RawMessage, error) {
	c, _, err := a.onlineSvc()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), onlineTimeout)
	defer cancel()
	return c.Sync(ctx, fn, args)
}

// SyncPut sends one sealed chunk, as base64.
func (a *App) SyncPut(data string) error {
	c, _, err := a.onlineSvc()
	if err != nil {
		return err
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), onlineTimeout)
	defer cancel()
	return c.PutChunk(ctx, raw)
}

// SyncGet reads one sealed chunk, as base64.
func (a *App) SyncGet(hash string) (string, error) {
	c, _, err := a.onlineSvc()
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), onlineTimeout)
	defer cancel()
	raw, err := c.GetChunk(ctx, hash)
	return base64.StdEncoding.EncodeToString(raw), err
}
