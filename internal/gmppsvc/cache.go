// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

// The editor's derived-data cache. What the editor works out about a project (today the last "Check for
// changes" of a project against a game) is kept here, OUTSIDE the project and outside .murcs: it is
// disposable, rebuilt on demand, and never part of what the project is.
//
//	<cache dir>/projects/<hash of the project's absolute folder>/<kind>-<hash of key>.json
//
// The cache dir is set by the host (SetCacheDir; the app uses <settings folder>/cache, ~/.wpmu/cache). A
// file is {"schema":1,"kind","key","at"(unix ms),"payload":<json>}. A file that does not parse, has another
// schema, or names another kind/key is ignored as if it was not there. A write goes to a temporary file in
// the same folder and is renamed over the old one.
//
//	gmpp.cache.get {root, dir, kind, key}          -> {found, at?, payload?}
//	gmpp.cache.put {root, dir, kind, key, payload} -> {at}      payload at most CacheMaxPayload bytes (too-large)
//	gmpp.cache.clear {root, dir, kind?}            -> {removed}  one kind, or everything kept for the project
//	gmpp.cache.fingerprint {root, dir}             -> {fingerprint}  a hash of the tracked objects, the defines and
//	                  the text of every project file: what a cached result was computed from
//
// Only the File Manager caller (ModeOS) may use it. Without a cache dir the calls answer "unsupported".

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"time"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

const (
	// CacheSchema is the version of the cache file layout; a file of another schema is ignored.
	CacheSchema = 1
	// CacheMaxPayload caps what one entry may hold.
	CacheMaxPayload = 8 << 20
)

var cacheKind = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,31}$`)

// SetCacheDir sets the folder the derived-data cache lives in ("" turns the cache off).
func (s *Service) SetCacheDir(dir string) {
	s.mu.Lock()
	s.cacheDir = dir
	s.mu.Unlock()
}

type cacheFile struct {
	Schema  int             `json:"schema"`
	Kind    string          `json:"kind"`
	Key     string          `json:"key"`
	At      int64           `json:"at"`
	Payload json.RawMessage `json:"payload"`
}

func sum16(parts ...string) string {
	h := sha256.New()
	for _, p := range parts {
		h.Write([]byte(p))
		h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil))[:16]
}

type cacheReq struct {
	Root    string          `json:"root"`
	Dir     string          `json:"dir"`
	Kind    string          `json:"kind"`
	Key     string          `json:"key"`
	Payload json.RawMessage `json:"payload"`
}

// cacheFolder is the project's folder in the cache (not created).
func (s *Service) cacheFolder(c diskbridge.Caller, a cacheReq) (string, error) {
	if c.Policy.Effective().Mode != diskbridge.ModeOS {
		return "", &diskbridge.Error{Code: diskbridge.CodePermission, Message: "this caller may not use the editor's cache"}
	}
	s.mu.Lock()
	base := s.cacheDir
	s.mu.Unlock()
	if base == "" {
		return "", &diskbridge.Error{Code: diskbridge.CodeUnsupported, Message: "this build keeps no editor cache"}
	}
	d, err := diskbridge.CleanPath(a.Dir)
	if err != nil {
		return "", err
	}
	abs, err := s.b.View(c.ID, c.Policy).AbsPath(a.Root, d, false)
	if err != nil {
		return "", err
	}
	return filepath.Join(base, "projects", sum16(filepath.Clean(abs))), nil
}

func (a cacheReq) checkKind() error {
	if !cacheKind.MatchString(a.Kind) {
		return &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "cache kind: lower-case letters, digits, . _ -, up to 32"}
	}
	if len(a.Key) > 256 {
		return &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "cache key is longer than 256 bytes"}
	}
	return nil
}

func entryName(kind, key string) string { return kind + "-" + sum16(kind, key) + ".json" }

func (s *Service) registerCache(d *diskbridge.Dispatcher) {
	d.HandleCaller("gmpp.cache.get", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[cacheReq](p)
		if err != nil {
			return nil, err
		}
		if err := a.checkKind(); err != nil {
			return nil, err
		}
		dir, err := s.cacheFolder(c, a)
		if err != nil {
			return nil, err
		}
		b, err := os.ReadFile(filepath.Join(dir, entryName(a.Kind, a.Key)))
		if err != nil {
			return map[string]any{"found": false}, nil
		}
		var f cacheFile
		if json.Unmarshal(b, &f) != nil || f.Schema != CacheSchema || f.Kind != a.Kind || f.Key != a.Key || len(f.Payload) == 0 {
			return map[string]any{"found": false}, nil // corrupt or foreign: as if it was not there
		}
		return map[string]any{"found": true, "at": f.At, "payload": f.Payload}, nil
	})
	d.HandleCaller("gmpp.cache.put", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[cacheReq](p)
		if err != nil {
			return nil, err
		}
		if err := a.checkKind(); err != nil {
			return nil, err
		}
		if len(a.Payload) == 0 || !json.Valid(a.Payload) {
			return nil, &diskbridge.Error{Code: diskbridge.CodeBadRequest, Message: "cache payload: JSON expected"}
		}
		if len(a.Payload) > CacheMaxPayload {
			return nil, &diskbridge.Error{Code: diskbridge.CodeTooLarge, Message: "the cache entry is larger than the cache takes"}
		}
		dir, err := s.cacheFolder(c, a)
		if err != nil {
			return nil, err
		}
		now := time.Now
		if s.lv != nil && s.lv.o.Now != nil {
			now = s.lv.o.Now
		}
		at := now().UnixMilli()
		b, err := json.Marshal(cacheFile{Schema: CacheSchema, Kind: a.Kind, Key: a.Key, At: at, Payload: a.Payload})
		if err != nil {
			return nil, gerr(err)
		}
		if err := writeAtomic(filepath.Join(dir, entryName(a.Kind, a.Key)), b); err != nil {
			return nil, &diskbridge.Error{Code: diskbridge.CodeIO, Message: "the cache could not be written: " + err.Error()}
		}
		return map[string]any{"at": at}, nil
	})
	d.HandleCaller("gmpp.cache.clear", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[cacheReq](p)
		if err != nil {
			return nil, err
		}
		if a.Kind != "" {
			if err := a.checkKind(); err != nil {
				return nil, err
			}
		}
		dir, err := s.cacheFolder(c, a)
		if err != nil {
			return nil, err
		}
		removed := 0
		es, _ := os.ReadDir(dir)
		for _, e := range es {
			if e.IsDir() || filepath.Ext(e.Name()) != ".json" && filepath.Ext(e.Name()) != ".tmp" {
				continue
			}
			if a.Kind != "" && !hasKindPrefix(e.Name(), a.Kind) {
				continue
			}
			if os.Remove(filepath.Join(dir, e.Name())) == nil {
				removed++
			}
		}
		return map[string]any{"removed": removed}, nil
	})
	d.HandleCaller("gmpp.cache.fingerprint", func(c diskbridge.Caller, p json.RawMessage) (any, error) {
		a, err := diskbridge.Decode[cacheReq](p)
		if err != nil {
			return nil, err
		}
		if c.Policy.Effective().Mode != diskbridge.ModeOS {
			return nil, &diskbridge.Error{Code: diskbridge.CodePermission, Message: "this caller may not use the editor's cache"}
		}
		pr, err := s.open(s.b.View(c.ID, c.Policy), a.Root, a.Dir)
		if err != nil {
			return nil, gerr(err)
		}
		cfg := pr.Config()
		h := sha256.New()
		objs := slices.Clone(cfg.Objects)
		slices.Sort(objs)
		defs := slices.Clone(cfg.Defines)
		slices.Sort(defs)
		for _, x := range [][]string{objs, defs} {
			for _, v := range x {
				h.Write([]byte(v))
				h.Write([]byte{0})
			}
			h.Write([]byte{1})
		}
		files := pr.Files()
		slices.Sort(files)
		for _, f := range files {
			t, _ := pr.FileText(f)
			th := sha256.Sum256([]byte(t))
			h.Write([]byte(f))
			h.Write([]byte{0})
			h.Write(th[:])
		}
		return map[string]any{"fingerprint": hex.EncodeToString(h.Sum(nil))[:32]}, nil
	})
}

func hasKindPrefix(name, kind string) bool {
	return len(name) > len(kind) && name[:len(kind)] == kind && name[len(kind)] == '-'
}

// writeAtomic writes b to path through a temporary file in the same folder.
func writeAtomic(path string, b []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".put-*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	_, werr := f.Write(b)
	cerr := f.Close()
	if werr != nil || cerr != nil {
		os.Remove(tmp)
		if werr != nil {
			return werr
		}
		return cerr
	}
	if err := os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}
