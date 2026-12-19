// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
)

// RootsFileName is where the granted folders are kept, in the app's settings folder (~/.wpmu next
// to client.json). It is a file of its own so that the settings schema (owned by waypointmu/app/config)
// does not change.
const RootsFileName = "diskroots.json"

const rootsVersion = 1

type rootsFile struct {
	Version int    `json:"version"`
	Roots   []Root `json:"roots"`
}

// Roots is the set of folders the player granted. Granting happens only through Grant, which the
// app calls after the native folder picker; nothing here reads a path from the page.
type Roots struct {
	mu   sync.Mutex
	file string // "" = in memory only
	list []Root
	onRm func(id string) // told when a root is removed (stops its watcher)
}

// OpenRoots loads the grants kept in dir (created if missing). A file that cannot be read is moved
// aside as diskroots.json.corrupt and the set starts empty: a grant is never invented.
func OpenRoots(dir string) (*Roots, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	r := &Roots{file: filepath.Join(dir, RootsFileName)}
	b, err := os.ReadFile(r.file)
	switch {
	case errors.Is(err, os.ErrNotExist):
		return r, nil
	case err != nil:
		return nil, err
	}
	var f rootsFile
	if json.Unmarshal(b, &f) != nil || f.Version > rootsVersion {
		_ = os.Rename(r.file, r.file+".corrupt")
		return r, nil
	}
	for _, g := range f.Roots {
		if c, err := cleanRootPath(g.Path); err == nil {
			r.list = append(r.list, makeRoot(c))
		}
	}
	return r, nil
}

// NewMemRoots is a Roots that is not saved (tests).
func NewMemRoots() *Roots { return &Roots{} }

func makeRoot(abs string) Root {
	sum := sha256.Sum256([]byte(abs))
	return Root{ID: "r" + hex.EncodeToString(sum[:4]), Name: filepath.Base(abs), Path: abs}
}

// cleanRootPath checks that p can be a root: absolute, an existing folder, not the top of a volume.
func cleanRootPath(p string) (string, error) {
	if p == "" || !filepath.IsAbs(p) {
		return "", errf(CodeInvalidPath, "", "a granted folder must be an absolute path")
	}
	c := filepath.Clean(p)
	if filepath.Dir(c) == c {
		return "", errf(CodeInvalidPath, "", "the top of a volume cannot be granted")
	}
	st, err := os.Stat(c)
	if err != nil {
		return "", errf(CodeNotFound, "", "%v", err)
	}
	if !st.IsDir() {
		return "", errf(CodeInvalidPath, "", "%s is not a folder", c)
	}
	return c, nil
}

// Grant adds a folder (or returns the grant it already has). Call it only for a path the player chose.
func (r *Roots) Grant(abs string) (Root, error) {
	c, err := cleanRootPath(abs)
	if err != nil {
		return Root{}, err
	}
	nr := makeRoot(c)
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, g := range r.list {
		if g.ID == nr.ID {
			return g, nil
		}
	}
	r.list = append(r.list, nr)
	if err := r.saveLocked(); err != nil {
		r.list = r.list[:len(r.list)-1]
		return Root{}, errf(CodeIO, "", "saving the grant: %v", err)
	}
	return nr, nil
}

// Remove forgets a grant. The files stay where they are.
func (r *Roots) Remove(id string) error {
	r.mu.Lock()
	i := -1
	for k, g := range r.list {
		if g.ID == id {
			i = k
		}
	}
	if i < 0 {
		r.mu.Unlock()
		return errf(CodeNotGranted, "", "no granted folder %q", id)
	}
	old := r.list
	r.list = append(append([]Root(nil), old[:i]...), old[i+1:]...)
	if err := r.saveLocked(); err != nil {
		r.list = old
		r.mu.Unlock()
		return errf(CodeIO, "", "saving: %v", err)
	}
	cb := r.onRm
	r.mu.Unlock()
	if cb != nil {
		cb(id)
	}
	return nil
}

// List returns the grants, by name.
func (r *Roots) List() []Root {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := append([]Root{}, r.list...)
	sort.Slice(out, func(i, j int) bool {
		return out[i].Name < out[j].Name || out[i].Name == out[j].Name && out[i].Path < out[j].Path
	})
	return out
}

// Get finds a grant by id.
func (r *Roots) Get(id string) (Root, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, g := range r.list {
		if g.ID == id {
			return g, nil
		}
	}
	return Root{}, errf(CodeNotGranted, "", "no granted folder %q", id)
}

func (r *Roots) saveLocked() error {
	if r.file == "" {
		return nil
	}
	b, err := json.MarshalIndent(rootsFile{Version: rootsVersion, Roots: r.list}, "", "  ")
	if err != nil {
		return err
	}
	tmp := fmt.Sprintf("%s.tmp%d", r.file, os.Getpid())
	if err := os.WriteFile(tmp, append(b, '\n'), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, r.file)
}
