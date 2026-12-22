// SPDX-License-Identifier: GPL-3.0-or-later

package datahist

import (
	"encoding/base64"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/waypointmu/waypointmu-client/internal/secrets"
)

// ErrNoKey says the device does not hold the history key a chunk was sealed with.
var ErrNoKey = errors.New("history is stored but this device does not have its key")

var keyIDPat = regexp.MustCompile(`^[0-9a-f]{16}$`)

// Keys keeps history keys, per account, in the OS keychain (internal/secrets): the desktop has no
// encrypted synced home area (that is the web client's sync, platform/sync), so the keychain, which
// never falls back to plaintext on disk, is where a key lives. A key is never logged or written
// to a file; errors here never contain one.
type Keys struct{ S secrets.Store }

func keyName(account, id string) string { return "history-key:" + account + ":" + id }

// Put keeps a key from a history_key frame: id is 16 hex digits, key the base64 of 32 bytes.
func (k Keys) Put(account, id, b64 string) error {
	if account == "" || !keyIDPat.MatchString(id) {
		return errors.New("history key: no account or a bad key id")
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || len(raw) != 32 {
		return errors.New("history key: not the base64 of 32 bytes")
	}
	clear(raw)
	if k.S == nil {
		return secrets.ErrUnavailable
	}
	if err := k.S.Set(keyName(account, id), b64); err != nil {
		return err
	}
	return k.index(account, id, true)
}

func indexName(account string) string { return "history-key-index:" + account }

// index keeps the list of key ids held for an account (not secret), so Any can answer.
func (k Keys) index(account, id string, add bool) error {
	cur, _ := k.S.Get(indexName(account))
	var ids []string
	for _, p := range strings.Split(cur, ",") {
		if p != "" && p != id {
			ids = append(ids, p)
		}
	}
	if add {
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return k.S.Delete(indexName(account))
	}
	return k.S.Set(indexName(account), strings.Join(ids, ","))
}

// Any reports whether this device holds at least one history key for the account.
func (k Keys) Any(account string) bool {
	if k.S == nil || account == "" {
		return false
	}
	v, err := k.S.Get(indexName(account))
	return err == nil && v != ""
}

// Get returns the key the id names, or ErrNoKey.
func (k Keys) Get(account, id string) ([]byte, error) {
	if k.S == nil || account == "" || id == "" {
		return nil, ErrNoKey
	}
	v, err := k.S.Get(keyName(account, id))
	if err != nil {
		if errors.Is(err, secrets.ErrNotFound) {
			return nil, ErrNoKey
		}
		return nil, fmt.Errorf("the history key could not be read: %w", err)
	}
	raw, err := base64.StdEncoding.DecodeString(v)
	if err != nil || len(raw) != 32 {
		return nil, ErrNoKey
	}
	return raw, nil
}

// Forget deletes a key (the account's history was deleted or the account removed).
func (k Keys) Forget(account, id string) error {
	if k.S == nil {
		return nil
	}
	if err := k.S.Delete(keyName(account, id)); err != nil {
		return err
	}
	return k.index(account, id, false)
}
