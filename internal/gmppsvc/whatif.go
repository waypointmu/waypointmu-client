// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

import (
	"encoding/json"
	"io/fs"
	"path"

	"github.com/waypointmu/gmpp/api"
	"github.com/waypointmu/gmpp/project"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// whatIfFS is the project's files for a what-if handle: the granted folder, with the open handle's
// unsaved buffers over it and the handle's configuration (changed by the call's options) as the project
// file. It never writes: the what-if handle is a reading tool.
type whatIfFS struct {
	base   project.FileSystem
	over   map[string][]byte
	config []byte
}

func (w whatIfFS) ReadFile(name string) ([]byte, error) {
	n := path.Clean(name)
	if n == project.ConfigName {
		return w.config, nil
	}
	if d, ok := w.over[n]; ok {
		return d, nil
	}
	return w.base.ReadFile(name)
}

func (w whatIfFS) WriteFile(string, []byte, fs.FileMode) error { return fs.ErrPermission }
func (w whatIfFS) Rename(string, string) error                 { return fs.ErrPermission }
func (w whatIfFS) Remove(string) error                         { return fs.ErrPermission }
func (w whatIfFS) Walk(fn func(string, int64) error) error {
	seen := map[string]bool{}
	err := w.base.Walk(func(n string, size int64) error {
		seen[path.Clean(n)] = true
		if d, ok := w.over[path.Clean(n)]; ok {
			size = int64(len(d))
		}
		return fn(n, size)
	})
	if err != nil {
		return err
	}
	for n, d := range w.over {
		if !seen[n] {
			if err := fn(n, int64(len(d))); err != nil {
				return err
			}
		}
	}
	return nil
}

// whatIfProject opens a second, throw-away handle of the project with the build options of a call
// (BuildOptions: a field that is present replaces the project's, as for gmpp.output) and the entry as
// its only root. It reads the same files as the open handle, UNSAVED BUFFERS included, and writes
// nothing; the open handle is not touched. Cost: one whole-project load (the price of an exact answer:
// the scan of every file depends on the defines).
// Not carried over: game, compat, generatedMinc and now (they change what a build emits, not which
// lines and files a build reads).
func whatIfProject(b *diskbridge.Bridge, pr *api.Project, root, dir, entry string, o *api.BuildOptions) (*api.Project, error) {
	cfg := pr.Config()
	if o != nil {
		if o.Defines != nil {
			cfg.Defines, cfg.ActivePreset, cfg.Presets = append([]string(nil), o.Defines...), "", nil
		}
		if o.Include != nil {
			cfg.Include = append([]string(nil), o.Include...)
			for n, p := range cfg.Presets {
				p.Include = nil
				cfg.Presets[n] = p
			}
		}
		if o.Flags != nil {
			f := *o.Flags
			cfg.Flags = &f
		}
		if o.Overrides != nil {
			cfg.Overrides = o.Overrides
		}
	}
	if entry != "" {
		cfg.Roots = []string{entry}
	}
	data, err := json.Marshal(cfg)
	if err != nil {
		return nil, err
	}
	over := map[string][]byte{}
	for _, n := range pr.DirtyFiles() {
		if t, ok := pr.FileText(n); ok {
			over[path.Clean(n)] = []byte(t)
		}
	}
	return api.Open(api.OpenOptions{FS: whatIfFS{base: fsOf(b, root, mustClean(dir)), over: over, config: data}})
}

// hasBuildOptions: the call carries build options that differ from nothing (an empty object is none).
func hasBuildOptions(o *api.BuildOptions) bool {
	return o != nil && (o.Defines != nil || o.Include != nil || o.Flags != nil || o.Overrides != nil)
}
