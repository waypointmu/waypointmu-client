// SPDX-License-Identifier: GPL-3.0-or-later

// Package syncfiles is the only way cloud sync touches this computer's files. A cloud name never
// chooses a place: the startup files map to themselves, everything else goes under the synced folder,
// and nothing else under the app's folder (keys, tokens, pins, history, packages, client.json) has a
// cloud name at all. It never deletes.
package syncfiles

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// MaxFile is the largest file that syncs.
const MaxFile = 16 << 20

const maxFiles = 5000

// Files places cloud names on this computer.
type Files struct {
	Home string // where ~/.wpmurc is
	Data string // the app's folder
}

// File is one local file that may be synced.
type File struct {
	Path     string `json:"path"` // the cloud's name
	Local    string `json:"local"`
	Size     int64  `json:"size"`
	SHA256   string `json:"sha256"`
	Startup  bool   `json:"startup"` // a startup file: it runs commands
	TooLarge bool   `json:"tooLarge,omitempty"`
}

var rcNames = []string{".wpmurc", ".wpmu/common.rc", ".wpmu/gui.rc", ".wpmu/clientrc"}

// Folder is the synced folder.
func (f Files) Folder() string { return filepath.Join(f.Data, "home") }

func (f Files) rc(name string) (string, bool) {
	win := runtime.GOOS == "windows"
	switch name {
	case ".wpmurc":
		if win {
			return filepath.Join(f.Data, "wpmurc.tf"), true
		}
		return filepath.Join(f.Home, ".wpmurc"), true
	case ".wpmu/common.rc", ".wpmu/gui.rc", ".wpmu/clientrc":
		base := strings.TrimPrefix(name, ".wpmu/")
		if win {
			base = strings.TrimSuffix(base, ".rc") + ".tf"
		}
		return filepath.Join(f.Data, base), true
	}
	return "", false
}

var errName = errors.New("this name cannot be synced")

// place is where a cloud name lives here, and whether it is a startup file. A startup file that is a
// link (a dotfile manager) is followed; in the synced folder no link is.
func (f Files) place(name string) (string, bool, error) {
	if p, ok := f.rc(name); ok {
		if to, err := filepath.EvalSymlinks(p); err == nil {
			p = to
		}
		return p, true, nil
	}
	segs := strings.Split(name, "/")
	if len(segs) > 32 || strings.ContainsAny(name, "\\\x00:") || strings.EqualFold(segs[0], ".wpmu") {
		return "", false, errName
	}
	p := f.Folder()
	for _, s := range segs {
		if s == "" || s == "." || s == ".." || len(s) > 255 {
			return "", false, errName
		}
		p = filepath.Join(p, s)
		if st, err := os.Lstat(p); err == nil && st.Mode()&fs.ModeSymlink != 0 {
			return "", false, errors.New("a link in the synced folder is not followed")
		}
	}
	return p, false, nil
}

func (f Files) look(name string) (File, bool) {
	p, startup, err := f.place(name)
	if err != nil {
		return File{}, false
	}
	st, err := os.Stat(p)
	if err != nil || !st.Mode().IsRegular() {
		return File{}, false
	}
	out := File{Path: name, Local: p, Size: st.Size(), Startup: startup}
	if st.Size() > MaxFile {
		out.TooLarge = true
		return out, true
	}
	data, err := os.ReadFile(p)
	if err != nil {
		return File{}, false
	}
	out.SHA256 = hash(data)
	return out, true
}

func hash(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// List is the startup files that exist and every plain file in the synced folder.
func (f Files) List() []File {
	out := []File{}
	for _, n := range rcNames {
		if x, ok := f.look(n); ok {
			out = append(out, x)
		}
	}
	root := f.Folder()
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !d.Type().IsRegular() || len(out) >= maxFiles || d.Name() == ".DS_Store" {
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return nil
		}
		name := filepath.ToSlash(rel)
		if _, isRC := f.rc(name); isRC {
			return nil // the cloud's name belongs to the startup file
		}
		if x, ok := f.look(name); ok {
			out = append(out, x)
		}
		return nil
	})
	return out
}

// Startup is where each startup file's cloud name lives.
func (f Files) Startup() map[string]string {
	out := map[string]string{}
	for _, n := range rcNames {
		if p, ok := f.rc(n); ok {
			out[n] = p
		}
	}
	return out
}

// Stamp is the names, sizes and times of what List would look at, as one hash.
func (f Files) Stamp() string {
	var b strings.Builder
	note := func(name string, st fs.FileInfo) {
		fmt.Fprintf(&b, "%s|%d|%d\n", name, st.Size(), st.ModTime().UnixNano())
	}
	for _, n := range rcNames {
		if p, _, err := f.place(n); err == nil {
			if st, err := os.Stat(p); err == nil {
				note(n, st)
			}
		}
	}
	count := 0
	_ = filepath.WalkDir(f.Folder(), func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !d.Type().IsRegular() || count >= maxFiles {
			return nil
		}
		if st, err := d.Info(); err == nil {
			count++
			note(p, st)
		}
		return nil
	})
	return hash([]byte(b.String()))
}

// Read returns a file's content.
func (f Files) Read(name string) ([]byte, error) {
	p, _, err := f.place(name)
	if err != nil {
		return nil, err
	}
	in, err := os.Open(p)
	if err != nil {
		return nil, err
	}
	defer in.Close()
	data, err := io.ReadAll(io.LimitReader(in, MaxFile+1))
	if err == nil && len(data) > MaxFile {
		err = errors.New("over 16 MB")
	}
	return data, err
}

// Write replaces the file with data only if its content still hashes to expect ("": only if there is
// no file). False, with nothing changed, otherwise. An existing file keeps its permissions.
func (f Files) Write(name, expect string, data []byte) (bool, error) {
	p, _, err := f.place(name)
	if err != nil {
		return false, err
	}
	if len(data) > MaxFile {
		return false, errors.New("over 16 MB")
	}
	mode := fs.FileMode(0o600)
	old, err := os.ReadFile(p)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		if expect != "" {
			return false, nil
		}
	case err != nil:
		return false, err
	default:
		if expect != hash(old) {
			return false, nil
		}
		if st, err := os.Stat(p); err == nil {
			mode = st.Mode().Perm()
		}
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return false, err
	}
	tmp, err := os.CreateTemp(filepath.Dir(p), ".sync-*")
	if err != nil {
		return false, err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err == nil {
		err = tmp.Chmod(mode)
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp.Name(), p)
	}
	return err == nil, err
}
