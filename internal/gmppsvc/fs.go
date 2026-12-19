// SPDX-License-Identifier: GPL-3.0-or-later

// Package gmppsvc is the desktop app's door to the compiled-in gmpp library (github.com/waypointmu/gmpp):
// a project.FileSystem over the disk bridge, so the library reads and writes the same files as the
// File Manager and under the same rules, and a Service that keeps one api.Project per opened
// folder and answers the editor's calls through the bridge's JSON contract (methods "gmpp.*").
//
// The library runs in this process. Every call is behind a panic guard that turns a panic into a
// typed error reply; nothing here runs on the window's UI thread (see diskbridge.Dispatcher).
package gmppsvc

import (
	"errors"
	"io/fs"
	"path"
	"strings"

	"github.com/waypointmu/gmpp/project"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
)

// FS is a project.FileSystem over one granted root and a folder in it (Dir, "" for the root).
// Names are slash paths relative to Dir; one that climbs out of the granted root is refused. Every
// call goes through the Bridge, so ".." escapes, links that leave the root, special files and the
// size cap are refused exactly as for the page.
type FS struct {
	B    *diskbridge.Bridge
	Root string // the root id
	Dir  string // a root-relative folder, "" for the root itself
}

var _ project.FileSystem = FS{}

func (f FS) name(n string) (string, error) {
	joined := path.Join(f.Dir, strings.TrimPrefix(n, "/"))
	if joined == ".." || strings.HasPrefix(joined, "../") {
		return "", &diskbridge.Error{Code: diskbridge.CodeOutsideRoot, Path: n, Message: "the name leaves the granted folder"}
	}
	if joined == "." {
		joined = ""
	}
	return joined, nil
}

// ReadFile implements project.FileSystem.
func (f FS) ReadFile(name string) ([]byte, error) {
	p, err := f.name(name)
	if err != nil {
		return nil, err
	}
	data, _, err := f.B.ReadBytes(f.Root, p)
	return data, err
}

// WriteFile implements project.FileSystem: gmpp's apply creates new (temporary) names, so the file
// is created exclusively (an existing name is fs.ErrExist).
func (f FS) WriteFile(name string, data []byte, perm fs.FileMode) error {
	p, err := f.name(name)
	if err != nil {
		return err
	}
	return f.B.CreateNew(f.Root, p, data, perm)
}

// Rename implements project.FileSystem: it may replace a regular file (that is how an apply
// commits), never a folder.
func (f FS) Rename(oldname, newname string) error {
	a, err := f.name(oldname)
	if err != nil {
		return err
	}
	b, err := f.name(newname)
	if err != nil {
		return err
	}
	return f.B.Replace(f.Root, a, b)
}

// Remove implements project.FileSystem (a file or an empty folder).
func (f FS) Remove(name string) error {
	p, err := f.name(name)
	if err != nil {
		return err
	}
	return f.B.Remove(f.Root, p, false)
}

// Walk implements project.FileSystem: the regular files under Dir, folders starting with "." skipped.
func (f FS) Walk(fn func(name string, size int64) error) error {
	return f.B.WalkFiles(f.Root, f.Dir, fn)
}

// MkdirAll implements project.DirMaker (Init writes into folders it makes).
func (f FS) MkdirAll(name string) error {
	p, err := f.name(name)
	if err != nil {
		return err
	}
	if p == "" {
		return nil
	}
	_, err = f.B.Mkdir(f.Root, p, true)
	var te *diskbridge.Error
	if errors.As(err, &te) && te.Code == diskbridge.CodeExists {
		return nil
	}
	return err
}

var _ project.DirMaker = FS{}

// MincFS is FS as minc.FS (the generated minc file is read and rewritten whole): WriteFile replaces
// an existing file through a temporary name in the same folder, as the bridge's rule for changing a
// file is rename over it.
type MincFS struct{ FS }

// WriteFile implements minc.FS.
func (m MincFS) WriteFile(name string, data []byte) error {
	tmp := name + ".gmpp-tmp"
	_ = m.FS.Remove(tmp)
	if err := m.FS.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return m.FS.Rename(tmp, name)
}
