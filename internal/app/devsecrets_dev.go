// SPDX-License-Identifier: GPL-3.0-or-later

//go:build devbuild

package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sync"

	"github.com/waypointmu/waypointmu-client/internal/secrets"
)

// newSecrets: a development build keeps every secret (sign-in, relay pairing keys, world passwords,
// history keys) in a plain file in its own data folder, never in the player's keychain. Where
// DevDefaults has not run (no WPMU_ONLINE), they are kept in memory only.
func newSecrets() secrets.Store {
	if os.Getenv("WPMU_ONLINE") == "" {
		return secrets.NewMemory()
	}
	dir, err := configDir()
	if err != nil {
		return secrets.NewMemory()
	}
	return &devSecrets{path: filepath.Join(dir, "dev-secrets.json")}
}

// syncHome is where cloud sync finds ~/.wpmurc: a folder inside the test's data folder, so that a
// test account never writes a startup file of the player's.
func syncHome(data string) (string, error) { return filepath.Join(data, "userhome"), nil }

// devSecrets is a secrets.Store in one JSON file, mode 0600. It is read on every call, so that what
// another process put there is seen.
type devSecrets struct {
	mu   sync.Mutex
	path string
}

func (s *devSecrets) read() (map[string]string, error) {
	m := map[string]string{}
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return m, nil
	}
	if err == nil {
		err = json.Unmarshal(raw, &m)
	}
	if err != nil {
		return nil, fmt.Errorf("%w: %v", secrets.ErrUnavailable, err)
	}
	return m, nil
}

func (s *devSecrets) change(f func(map[string]string)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.read()
	if err != nil {
		return err
	}
	f(m)
	raw, err := json.Marshal(m)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(s.path), 0o700)
	}
	if err == nil {
		err = os.WriteFile(s.path+".new", raw, 0o600)
	}
	if err == nil {
		err = os.Rename(s.path+".new", s.path)
	}
	if err != nil {
		return fmt.Errorf("%w: %v", secrets.ErrUnavailable, err)
	}
	return nil
}

func (s *devSecrets) Get(key string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.read()
	if err != nil {
		return "", err
	}
	v, ok := m[key]
	if !ok {
		return "", secrets.ErrNotFound
	}
	return v, nil
}

func (s *devSecrets) Set(key, value string) error {
	return s.change(func(m map[string]string) { m[key] = value })
}

func (s *devSecrets) Delete(key string) error {
	return s.change(func(m map[string]string) { delete(m, key) })
}
