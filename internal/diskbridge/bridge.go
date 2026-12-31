// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Options of New.
type Options struct {
	Roots *Roots
	// MaxBytes caps one read and one write (DefaultMaxBytes when 0).
	MaxBytes int64
	// Emit receives the watchers' coalesced changes (nil: watching is refused as unsupported).
	Emit func(Change)
	// Reveal shows abs in the system file manager (selecting it when selectFile). Nil: unsupported.
	Reveal func(abs string, selectFile bool) error
	// Trash moves abs to the Trash (the OS one when nil, see trash_*.go).
	Trash func(abs string) error
	// WatchInterval is the polling period of a watcher (1s when 0; kept within 50ms..30s).
	WatchInterval time.Duration
	// Home is the home folder "home" names in ModeOS (the user's own when empty; tests set it).
	Home string
	// DataDir is the app's own folder (~/.wpmu), the root "data" in ModeOS; "" means there is none.
	DataDir string
	// TrashDir is the app trash's store (~/.wpmu/trash); "" means there is no app trash.
	TrashDir string
}

// Bridge is the file operations over the granted roots. It is safe for concurrent use; no call
// holds a lock while it waits on the disk except the per-watcher one.
type Bridge struct {
	o        Options
	mu       *sync.Mutex
	tmu      *sync.Mutex         // serialises the app trash (list, trash, restore, purge)
	sysTrash bool                // the system Trash is usable (the OS has one, or the host gave one)
	w        map[string]*watcher // by who + "\x00" + root id
	pol      Policy              // this view's policy (the zero Policy is ModeRoots)
	who      string              // this view's caller id

	beforeMove   func() // tests: runs between the info file and the move of an app-trash item
	beforeRename func() // tests: runs between the temp file and the rename of an atomic write
}

var _ DiskBridge = (*Bridge)(nil)

// New makes a Bridge over o.Roots.
func New(o Options) *Bridge {
	if o.Roots == nil {
		o.Roots = NewMemRoots()
	}
	if o.MaxBytes <= 0 {
		o.MaxBytes = DefaultMaxBytes
	}
	sys := true
	if o.Trash == nil {
		o.Trash, sys = osTrash, systemTrashSupported
	}
	b := &Bridge{o: o, mu: &sync.Mutex{}, tmu: &sync.Mutex{}, sysTrash: sys, w: map[string]*watcher{}}
	o.Roots.mu.Lock()
	prev := o.Roots.onRm
	o.Roots.onRm = func(id string) {
		b.stopWatch(id)
		if prev != nil {
			prev(id)
		}
	}
	o.Roots.mu.Unlock()
	return b
}

// OnRootRemoved registers f to be told when a grant is forgotten (so that handles opened on it can be dropped).
func (b *Bridge) OnRootRemoved(f func(id string)) {
	b.o.Roots.mu.Lock()
	defer b.o.Roots.mu.Unlock()
	prev := b.o.Roots.onRm
	b.o.Roots.onRm = func(id string) {
		if prev != nil {
			prev(id)
		}
		f(id)
	}
}

// Who is the caller id of this view.
func (b *Bridge) Who() string { return b.who }

// Grants is the set of granted folders (Grant is for the native folder picker only).
func (b *Bridge) Grants() *Roots { return b.o.Roots }

// Roots lists the granted folders.
func (b *Bridge) Roots() []Root {
	if b.pol.Folders != nil {
		out := []Root{}
		for _, f := range b.pol.Folders {
			if c, err := cleanRootPath(f); err == nil {
				out = append(out, makeRoot(c))
			}
		}
		return out
	}
	out := b.o.Roots.List()
	if b.pol.mode() == ModeOS {
		if home, err := b.home(); err == nil {
			own := []Root{{ID: "home", Name: "Home", Path: home}, {ID: "fs", Name: "Computer", Path: fsTop(home)}}
			if r, ok := b.data(); ok {
				own = append([]Root{r}, own...)
			}
			out = append(own, out...)
		}
	}
	return out
}

// RemoveRoot forgets a grant (and stops its watcher).
func (b *Bridge) RemoveRoot(id string) error { return b.o.Roots.Remove(id) }

// rootFS is the part of os.Root the bridge uses; osFS is the same over plain paths for SymOS.
type rootFS interface {
	Lstat(name string) (os.FileInfo, error)
	Stat(name string) (os.FileInfo, error)
	Open(name string) (*os.File, error)
	OpenFile(name string, flag int, perm os.FileMode) (*os.File, error)
	Mkdir(name string, perm os.FileMode) error
	MkdirAll(name string, perm os.FileMode) error
	Remove(name string) error
	RemoveAll(name string) error
	Rename(oldname, newname string) error
	Name() string
	Close() error
}

type osFS struct{ base string }

func (o osFS) p(n string) string                      { return filepath.Join(o.base, n) }
func (o osFS) Lstat(n string) (os.FileInfo, error)    { return os.Lstat(o.p(n)) }
func (o osFS) Stat(n string) (os.FileInfo, error)     { return os.Stat(o.p(n)) }
func (o osFS) Open(n string) (*os.File, error)        { return os.Open(o.p(n)) }
func (o osFS) Mkdir(n string, m os.FileMode) error    { return os.Mkdir(o.p(n), m) }
func (o osFS) MkdirAll(n string, m os.FileMode) error { return os.MkdirAll(o.p(n), m) }
func (o osFS) Remove(n string) error                  { return os.Remove(o.p(n)) }
func (o osFS) RemoveAll(n string) error               { return os.RemoveAll(o.p(n)) }
func (o osFS) Rename(a, c string) error               { return os.Rename(o.p(a), o.p(c)) }
func (o osFS) Name() string                           { return o.base }
func (o osFS) Close() error                           { return nil }
func (o osFS) OpenFile(n string, f int, m os.FileMode) (*os.File, error) {
	return os.OpenFile(o.p(n), f, m)
}

// openRoot opens what the operations run on: os.Root (which refuses an escape at the time of use)
// unless the policy lets the OS follow links wherever they lead.
func openRoot(t target) (rootFS, error) {
	if t.osLinks {
		return osFS{t.real}, nil
	}
	r, err := os.OpenRoot(t.real)
	if err != nil {
		return nil, mapErr(err, t.page)
	}
	return r, nil
}

func relOf(t target) string { // the native form of t.rel for os.Root
	return filepath.FromSlash(t.rel)
}

func kindOf(m fs.FileMode) string {
	switch {
	case m.IsDir():
		return KindDir
	case m.IsRegular():
		return KindFile
	}
	return KindOther
}

// entry describes rel (a slash path inside the root) as the page sees it. Symbolic links are
// followed inside the root; one that cannot be is KindLink.
func entry(r rootFS, rel, out string, follow bool) (Entry, error) {
	n := filepath.FromSlash(rel)
	li, err := r.Lstat(n)
	if err != nil {
		return Entry{}, err
	}
	e := Entry{Name: path.Base(rel), Path: out, Size: li.Size(), ModTime: li.ModTime().UnixMilli(), Mode: uint32(li.Mode().Perm())}
	if rel == "." || out == "" {
		e.Name = filepath.Base(r.Name())
	}
	if li.Mode()&os.ModeSymlink != 0 {
		e.Link = true
		st, err := r.Stat(n)
		if err != nil || !follow {
			e.Kind = KindLink
			return e, nil
		}
		e.Size, e.ModTime, e.Mode = st.Size(), st.ModTime().UnixMilli(), uint32(st.Mode().Perm())
		e.Kind = kindOf(st.Mode())
		return e, nil
	}
	e.Kind = kindOf(li.Mode())
	return e, nil
}

// pagePath is the page-facing form of an in-root slash path.
func pagePath(rel string) string {
	if rel == "." {
		return ""
	}
	return rel
}

// List lists a folder, by name.
func (b *Bridge) List(rootID, p string) ([]Entry, error) {
	t, err := b.resolve(rootID, p, true)
	if err != nil {
		return nil, err
	}
	r, err := openRoot(t)
	if err != nil {
		return nil, err
	}
	defer r.Close()
	d, err := r.Open(relOf(t))
	if err != nil {
		return nil, mapErr(err, p)
	}
	defer d.Close()
	if st, err := d.Stat(); err != nil || !st.IsDir() {
		return nil, errf(CodeInvalidPath, p, "not a folder")
	}
	names, err := d.Readdirnames(-1)
	outBase := t.out()
	if err != nil {
		return nil, mapErr(err, p)
	}
	sort.Strings(names)
	out := make([]Entry, 0, len(names))
	for _, n := range names {
		opath := path.Join(outBase, n)
		if b.pol.denied(strings.Split(opath, "/")) {
			continue
		}
		e, err := entry(r, path.Join(t.rel, n), opath, t.follow)
		if err != nil {
			continue // gone since the listing
		}
		out = append(out, e)
	}
	return out, nil
}

// Stat describes a file or folder.
func (b *Bridge) Stat(rootID, p string) (Entry, error) {
	t, err := b.resolve(rootID, p, true)
	if err != nil {
		return Entry{}, err
	}
	r, err := openRoot(t)
	if err != nil {
		return Entry{}, err
	}
	defer r.Close()
	e, err := entry(r, t.rel, t.out(), t.follow)
	if err != nil {
		return Entry{}, mapErr(err, p)
	}
	if e.Kind == KindLink {
		return Entry{}, errf(CodeOutsideRoot, p, "a link that leads outside the granted folder or nowhere")
	}
	e.Path = t.out()
	return e, nil
}

// ReadBytes returns a regular file's bytes (at most MaxBytes). It is the call libraries use; the
// page's read is Read.
func (b *Bridge) ReadBytes(rootID, p string) ([]byte, Entry, error) {
	t, err := b.resolve(rootID, p, true)
	if err != nil {
		return nil, Entry{}, err
	}
	r, err := openRoot(t)
	if err != nil {
		return nil, Entry{}, err
	}
	defer r.Close()
	st, err := r.Stat(relOf(t))
	if err != nil {
		return nil, Entry{}, mapErr(err, p)
	}
	if !st.Mode().IsRegular() { // checked before opening: a fifo would block the open
		if st.IsDir() {
			return nil, Entry{}, errf(CodeInvalidPath, p, "is a folder")
		}
		return nil, Entry{}, errf(CodeInvalidPath, p, "not a regular file")
	}
	if st.Size() > b.max() {
		return nil, Entry{}, errf(CodeTooLarge, p, "%d bytes is over the %d byte limit", st.Size(), b.max())
	}
	f, err := r.Open(relOf(t))
	if err != nil {
		return nil, Entry{}, mapErr(err, p)
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, b.max()+1))
	if err != nil {
		return nil, Entry{}, mapErr(err, p)
	}
	if int64(len(data)) > b.max() {
		return nil, Entry{}, errf(CodeTooLarge, p, "the file grew past the %d byte limit", b.max())
	}
	return data, Entry{Name: path.Base(t.rel), Path: t.out(), Kind: KindFile, Size: int64(len(data)), ModTime: st.ModTime().UnixMilli(), Mode: uint32(st.Mode().Perm())}, nil
}

// Read is ReadBytes shaped for the page.
func (b *Bridge) Read(rootID, p string) (ReadResult, error) {
	data, e, err := b.ReadBytes(rootID, p)
	if err != nil {
		return ReadResult{}, err
	}
	res := ReadResult{Path: e.Path, Size: e.Size, ModTime: e.ModTime}
	if utf8.Valid(data) {
		res.Encoding, res.Content = "utf8", string(data)
	} else {
		res.Encoding, res.Content = "base64", base64.StdEncoding.EncodeToString(data)
	}
	return res, nil
}

func tempName(rel string) string {
	var rnd [6]byte
	_, _ = rand.Read(rnd[:])
	d, base := path.Split(rel)
	return d + ".wpmu-" + hex.EncodeToString(rnd[:]) + "-" + base + ".tmp"
}

// Write replaces (or creates) a file atomically: the bytes go to a temp file in the same folder,
// which is synced, given the old file's permissions and renamed over it. A crash leaves the old
// content (and possibly a ".wpmu-*.tmp" file). A link inside the root is written through.
func (b *Bridge) Write(w WriteRequest) (Entry, error) {
	if err := b.writable(w.Path); err != nil {
		return Entry{}, err
	}
	var data []byte
	switch w.Encoding {
	case "", "utf8":
		data = []byte(w.Content)
	case "base64":
		d, err := base64.StdEncoding.DecodeString(w.Content)
		if err != nil {
			return Entry{}, errf(CodeBadRequest, w.Path, "content is not base64")
		}
		data = d
	default:
		return Entry{}, errf(CodeBadRequest, w.Path, "unknown encoding %q", w.Encoding)
	}
	if int64(len(data)) > b.max() {
		return Entry{}, errf(CodeTooLarge, w.Path, "%d bytes is over the %d byte limit", len(data), b.max())
	}
	t, err := b.resolve(w.Root, w.Path, true)
	if err != nil {
		return Entry{}, err
	}
	if t.rel == "." {
		return Entry{}, errf(CodeOutsideRoot, w.Path, "the granted folder itself cannot be written")
	}
	return b.writeAt(t, data, w)
}

func (b *Bridge) writeAt(t target, data []byte, w WriteRequest) (Entry, error) {
	r, err := openRoot(t)
	if err != nil {
		return Entry{}, err
	}
	defer r.Close()
	rel := relOf(t)
	perm := fs.FileMode(0o644)
	if st, err := r.Stat(rel); err == nil {
		if !st.Mode().IsRegular() {
			return Entry{}, errf(CodeInvalidPath, w.Path, "not a regular file")
		}
		if w.ExpectModTime != 0 && st.ModTime().UnixMilli() != w.ExpectModTime {
			return Entry{}, errf(CodeConflict, w.Path, "the file changed on disk")
		}
		perm = st.Mode().Perm()
	} else if !errors.Is(err, os.ErrNotExist) {
		return Entry{}, mapErr(err, w.Path)
	} else if w.ExpectModTime != 0 {
		return Entry{}, errf(CodeConflict, w.Path, "the file is gone from disk")
	}
	if dir := filepath.Dir(rel); w.Parents && dir != "." {
		if err := r.MkdirAll(dir, 0o755); err != nil {
			return Entry{}, mapErr(err, w.Path)
		}
	}
	tmp := tempName(t.rel)
	f, err := r.OpenFile(filepath.FromSlash(tmp), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return Entry{}, mapErr(err, w.Path)
	}
	// Explicit cleanup instead of a defer: a panic (a simulated crash in tests) leaves the temp file, as a real one would.
	fail := func(err error) (Entry, error) {
		f.Close()
		_ = r.Remove(filepath.FromSlash(tmp))
		return Entry{}, mapErr(err, w.Path)
	}
	if _, err := f.Write(data); err != nil {
		return fail(err)
	}
	if err := f.Chmod(perm); err != nil {
		return fail(err)
	}
	if err := f.Sync(); err != nil {
		return fail(err)
	}
	if err := f.Close(); err != nil {
		_ = r.Remove(filepath.FromSlash(tmp))
		return Entry{}, mapErr(err, w.Path)
	}
	if b.beforeRename != nil {
		b.beforeRename()
	}
	if err := r.Rename(filepath.FromSlash(tmp), rel); err != nil {
		_ = r.Remove(filepath.FromSlash(tmp))
		return Entry{}, mapErr(err, w.Path)
	}
	e, err := entry(r, t.rel, t.out(), t.follow)
	if err != nil {
		return Entry{}, mapErr(err, w.Path)
	}
	e.Path = t.out()
	return e, nil
}

// CreateNew creates a file that must not exist (gmpp's apply writes temp names that way).
func (b *Bridge) CreateNew(rootID, p string, data []byte, perm fs.FileMode) error {
	if err := b.writable(p); err != nil {
		return err
	}
	if int64(len(data)) > b.max() {
		return errf(CodeTooLarge, p, "%d bytes is over the %d byte limit", len(data), b.max())
	}
	t, err := b.resolve(rootID, p, false)
	if err != nil {
		return err
	}
	if t.rel == "." {
		return errf(CodeOutsideRoot, p, "the granted folder itself cannot be written")
	}
	r, err := openRoot(t)
	if err != nil {
		return err
	}
	defer r.Close()
	f, err := r.OpenFile(relOf(t), os.O_WRONLY|os.O_CREATE|os.O_EXCL, perm.Perm())
	if err != nil {
		return mapErr(err, p)
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		_ = r.Remove(relOf(t))
		return mapErr(err, p)
	}
	if err := f.Close(); err != nil {
		_ = r.Remove(relOf(t))
		return mapErr(err, p)
	}
	return nil
}

// Mkdir makes a folder (with its parents when asked; then an existing folder is not an error).
func (b *Bridge) Mkdir(rootID, p string, parents bool) (Entry, error) {
	if err := b.writable(p); err != nil {
		return Entry{}, err
	}
	t, err := b.resolve(rootID, p, false)
	if err != nil {
		return Entry{}, err
	}
	if t.rel == "." {
		return Entry{}, errf(CodeExists, p, "the granted folder itself")
	}
	r, err := openRoot(t)
	if err != nil {
		return Entry{}, err
	}
	defer r.Close()
	if parents {
		err = r.MkdirAll(relOf(t), 0o755)
	} else {
		err = r.Mkdir(relOf(t), 0o755)
	}
	if err != nil {
		return Entry{}, mapErr(err, p)
	}
	e, err := entry(r, t.rel, t.out(), t.follow)
	if err != nil {
		return Entry{}, mapErr(err, p)
	}
	e.Path = t.out()
	return e, nil
}

// Rename moves a file or folder inside one root. It does not replace anything (CodeExists), except
// that renaming a name to another spelling of itself (a case change) is allowed: names are
// case-preserving, and a case-insensitive file system sees both spellings as one file.
func (b *Bridge) Rename(rootID, from, to string) (Entry, error) {
	return b.move(rootID, from, to, false)
}

// Replace is Rename that may replace an existing regular file (the library adapter's atomic apply).
func (b *Bridge) Replace(rootID, from, to string) error {
	_, err := b.move(rootID, from, to, true)
	return err
}

func (b *Bridge) move(rootID, from, to string, over bool) (Entry, error) {
	if err := b.writable(from); err != nil {
		return Entry{}, err
	}
	src, err := b.resolve(rootID, from, false)
	if err != nil {
		return Entry{}, err
	}
	dst, err := b.resolve(rootID, to, false)
	if err != nil {
		return Entry{}, err
	}
	if src.rel == "." || dst.rel == "." {
		return Entry{}, errf(CodeOutsideRoot, from, "the granted folder itself cannot be moved or replaced")
	}
	r, err := openRoot(src)
	if err != nil {
		return Entry{}, err
	}
	defer r.Close()
	sst, err := r.Lstat(relOf(src))
	if err != nil {
		return Entry{}, mapErr(err, from)
	}
	if dst0, err := r.Lstat(relOf(dst)); err == nil && !os.SameFile(sst, dst0) {
		if !over || !dst0.Mode().IsRegular() {
			return Entry{}, errf(CodeExists, to, "already exists")
		}
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return Entry{}, mapErr(err, to)
	}
	if err := r.Rename(relOf(src), relOf(dst)); err != nil {
		return Entry{}, mapErr(err, to)
	}
	e, err := entry(r, dst.rel, dst.out(), dst.follow)
	if err != nil {
		return Entry{}, mapErr(err, to)
	}
	e.Path = pagePath(dst.rel)
	return e, nil
}

// Remove deletes a file, a link (not what it points to), an empty folder, or with recursive a whole
// folder. It cannot remove the granted folder itself.
func (b *Bridge) Remove(rootID, p string, recursive bool) error {
	if err := b.writable(p); err != nil {
		return err
	}
	if b.pol.TrashOnRemove {
		return b.Trash(rootID, p)
	}
	t, err := b.resolve(rootID, p, false)
	if err != nil {
		return err
	}
	if t.rel == "." {
		return errf(CodeOutsideRoot, p, "the granted folder itself cannot be removed")
	}
	r, err := openRoot(t)
	if err != nil {
		return err
	}
	defer r.Close()
	st, err := r.Lstat(relOf(t))
	if err != nil {
		return mapErr(err, p)
	}
	if st.IsDir() && recursive {
		return mapErr(r.RemoveAll(relOf(t)), p)
	}
	return mapErr(r.Remove(relOf(t)), p)
}

// Trash moves a file or folder to the Trash by the caller's policy (see TrashItem).
func (b *Bridge) Trash(rootID, p string) error {
	_, err := b.TrashItem(rootID, p)
	return err
}

// Reveal shows a file or folder in the system file manager.
func (b *Bridge) Reveal(rootID, p string) error {
	if b.o.Reveal == nil {
		return errf(CodeUnsupported, p, "no file manager to show it in")
	}
	t, err := b.resolve(rootID, p, true)
	if err != nil {
		return err
	}
	st, err := os.Stat(t.abs())
	if err != nil {
		return mapErr(err, p)
	}
	return mapErr(b.o.Reveal(t.abs(), !st.IsDir()), p)
}

// WalkFiles calls fn for every regular file under dir ("" is the root), by slash path relative to
// dir, skipping folders whose name starts with "." (as gmpp's own OS file system does) and never
// following links. A non-nil result of fn stops the walk with that error.
func (b *Bridge) WalkFiles(rootID, dir string, fn func(rel string, size int64) error) error {
	t, err := b.resolve(rootID, dir, true)
	if err != nil {
		return err
	}
	base := t.abs()
	return filepath.WalkDir(base, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return mapErr(err, dir)
		}
		if p != base {
			if r, err := filepath.Rel(t.abs(), p); err == nil && b.pol.denied(strings.Split(path.Join(t.out(), filepath.ToSlash(r)), "/")) {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
		}
		if d.IsDir() {
			if p != base && strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(base, p)
		if err != nil {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return mapErr(err, dir)
		}
		return fn(filepath.ToSlash(rel), info.Size())
	})
}
