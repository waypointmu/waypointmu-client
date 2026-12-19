// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// The app's own trash: a store the File Manager manages itself, for systems without a usable
// system Trash (a bare Linux window manager) and as the fallback of Policy.Trash "auto".
//
// Layout of a store (S):
//
//	S/files/<id>/<name>   the item, moved there with ONE rename
//	S/info/<id>.json      what it was (TrashItem), written atomically (temp file + rename)
//
// The store of the settings folder (Options.TrashDir, ~/.wpmu/trash) holds items from its own volume.
// An item from another volume goes to that volume's own store, <volume top>/.wpmu-trash-<uid>, when
// that can be made: a move across volumes would be copy and delete, which is never done silently, so
// otherwise the answer is "unsupported". The stores of other volumes are remembered in
// S/volumes.json so that the list finds them.
//
// Order of a trash: info first, then the move. A crash between them leaves an info file with no item
// (ignored and removed by the next list); a crash cannot leave an item without info, but if one is
// ever found (files/<id> with no info) the list shows it as an orphan, restorable with an explicit
// target: nothing is lost.

// TrashItem is one thing in the app trash.
type TrashItem struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	OriginalRoot string `json:"originalRoot"` // the root id it was trashed from ("" for an orphan)
	OriginalPath string `json:"originalPath"` // its absolute path then ("" for an orphan)
	DeletedAt    int64  `json:"deletedAt"`    // Unix ms
	Size         int64  `json:"size"`
	Kind         string `json:"kind"` // file | dir | link
	Caller       string `json:"caller,omitempty"`
	Orphan       bool   `json:"orphan,omitempty"`

	store string // the store folder it is in
}

// TrashResult says where a trash went.
type TrashResult struct {
	Where string `json:"where"` // "system" or "app"
	ID    string `json:"id,omitempty"`
}

// DefaultTrashMaxBytes is the app trash's size cap when the policy names none.
const DefaultTrashMaxBytes = 2 << 30

// Trash modes of a Policy.
const (
	TrashAuto   = "auto"   // the system Trash when it works for the path, else the app trash
	TrashSystem = "system" // only the system Trash; "unsupported" when it cannot
	TrashApp    = "app"    // only the app trash
)

func (p Policy) trashMode() string {
	switch p.Trash {
	case TrashSystem, TrashApp:
		return p.Trash
	}
	return TrashAuto
}

func (p Policy) trashMax() int64 {
	if p.TrashMaxBytes > 0 {
		return p.TrashMaxBytes
	}
	return DefaultTrashMaxBytes
}

// TrashInfo is what caps reports about the Trash.
type TrashInfo struct {
	Mode      string   `json:"mode"`      // the policy's: auto | system | app
	Effective string   `json:"effective"` // where a trash goes first: system | app
	Methods   []string `json:"methods"`   // trash.list/restore/purge/empty when the app trash exists
	MaxBytes  int64    `json:"maxBytes,omitempty"`
}

// TrashCaps describes the Trash as this caller's policy sees it.
func (b *Bridge) TrashCaps() TrashInfo {
	m := b.pol.trashMode()
	ti := TrashInfo{Mode: m, Methods: []string{}}
	switch {
	case m == TrashApp, m == TrashAuto && !b.sysTrash:
		ti.Effective = TrashApp
	default:
		ti.Effective = TrashSystem
	}
	if m != TrashSystem && b.o.TrashDir != "" {
		ti.Methods = []string{"trash.list", "trash.restore", "trash.purge", "trash.empty"}
		ti.MaxBytes = b.pol.trashMax()
	}
	return ti
}

func (b *Bridge) appTrashOn() error {
	if b.pol.trashMode() == TrashSystem || b.o.TrashDir == "" {
		return errf(CodeUnsupported, "", "there is no app trash")
	}
	return nil
}

// ---- stores

func atomicJSON(p string, v any) error {
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp := p + ".tmp" + strconv.Itoa(os.Getpid())
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, p); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func (b *Bridge) volumes() []string {
	var v struct{ Stores []string }
	if data, err := os.ReadFile(filepath.Join(b.o.TrashDir, "volumes.json")); err == nil {
		_ = json.Unmarshal(data, &v)
	}
	return v.Stores
}

func (b *Bridge) addVolume(dir string) error {
	cur := b.volumes()
	for _, s := range cur {
		if s == dir {
			return nil
		}
	}
	return atomicJSON(filepath.Join(b.o.TrashDir, "volumes.json"), map[string]any{"Stores": append(cur, dir)})
}

func (b *Bridge) stores() []string {
	out := []string{b.o.TrashDir}
	for _, s := range b.volumes() {
		if st, err := os.Stat(s); err == nil && st.IsDir() {
			out = append(out, s)
		}
	}
	return out
}

func sameVolume(a, b string, ai, bi os.FileInfo) bool {
	if da, ok := deviceOf(ai); ok {
		if db, ok := deviceOf(bi); ok {
			return da == db
		}
	}
	return strings.EqualFold(filepath.VolumeName(a), filepath.VolumeName(b))
}

// volumeTopDir is the top folder of the volume abs is on.
func volumeTopDir(abs string, ai os.FileInfo) string {
	da, ok := deviceOf(ai)
	if !ok {
		if v := filepath.VolumeName(abs); v != "" {
			return v + string(filepath.Separator)
		}
		return string(filepath.Separator)
	}
	cur := filepath.Dir(abs)
	for {
		parent := filepath.Dir(cur)
		if parent == cur {
			return cur
		}
		ps, err := os.Stat(parent)
		if err != nil {
			return cur
		}
		if d, ok := deviceOf(ps); !ok || d != da {
			return cur
		}
		cur = parent
	}
}

// storeFor picks the store an item at abs goes to.
func (b *Bridge) storeFor(abs string, ai os.FileInfo) (string, error) {
	if err := os.MkdirAll(b.o.TrashDir, 0o700); err != nil {
		return "", errf(CodeIO, "", "the trash folder: %v", err)
	}
	if hs, err := os.Stat(b.o.TrashDir); err == nil && sameVolume(abs, b.o.TrashDir, ai, hs) {
		return b.o.TrashDir, nil
	}
	dir := filepath.Join(volumeTopDir(abs, ai), ".wpmu-trash-"+userID())
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", errf(CodeUnsupported, "", "this volume has no folder for a trash and the item would have to be copied")
	}
	if err := b.addVolume(dir); err != nil {
		return "", errf(CodeUnsupported, "", "the volume's trash could not be registered")
	}
	return dir, nil
}

func infoPath(store, id string) string { return filepath.Join(store, "info", id+".json") }
func itemDir(store, id string) string  { return filepath.Join(store, "files", id) }

func firstEntry(dir string) (string, bool) {
	es, err := os.ReadDir(dir)
	if err != nil || len(es) == 0 {
		return "", false
	}
	return es[0].Name(), true
}

func sizeOf(p string) int64 {
	var n int64
	_ = filepath.WalkDir(p, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			if i, err := d.Info(); err == nil {
				n += i.Size()
			}
		}
		return nil
	})
	return n
}

func kindName(m fs.FileMode) string {
	switch {
	case m&fs.ModeSymlink != 0:
		return "link"
	case m.IsDir():
		return KindDir
	}
	return KindFile
}

// scanStore reads a store: its items by info, stale infos removed, orphans added. Caller holds tmu.
func scanStore(store string) []TrashItem {
	var out []TrashItem
	seen := map[string]bool{}
	if es, err := os.ReadDir(filepath.Join(store, "info")); err == nil {
		for _, e := range es {
			if !strings.HasSuffix(e.Name(), ".json") {
				continue
			}
			data, err := os.ReadFile(filepath.Join(store, "info", e.Name()))
			var it TrashItem
			if err != nil || json.Unmarshal(data, &it) != nil || it.ID == "" || it.ID+".json" != e.Name() {
				continue
			}
			it.store = store
			if _, ok := firstEntry(itemDir(store, it.ID)); !ok {
				_ = os.Remove(infoPath(store, it.ID)) // never moved (a crash after the info): no item
				_ = os.Remove(itemDir(store, it.ID))
				continue
			}
			seen[it.ID] = true
			out = append(out, it)
		}
	}
	if es, err := os.ReadDir(filepath.Join(store, "files")); err == nil {
		for _, e := range es {
			if seen[e.Name()] || !e.IsDir() {
				continue
			}
			name, ok := firstEntry(filepath.Join(store, "files", e.Name()))
			if !ok {
				continue
			}
			it := TrashItem{ID: e.Name(), Name: name, Orphan: true, store: store}
			if li, err := os.Lstat(filepath.Join(itemDir(store, it.ID), name)); err == nil {
				it.Kind, it.DeletedAt = kindName(li.Mode()), li.ModTime().UnixMilli()
				it.Size = sizeOf(filepath.Join(itemDir(store, it.ID), name))
			}
			out = append(out, it)
		}
	}
	return out
}

// allItems lists every store's items (caller holds tmu), oldest first.
func (b *Bridge) allItems() []TrashItem {
	var all []TrashItem
	for _, s := range b.stores() {
		all = append(all, scanStore(s)...)
	}
	sort.Slice(all, func(i, j int) bool {
		return all[i].DeletedAt < all[j].DeletedAt || all[i].DeletedAt == all[j].DeletedAt && all[i].ID < all[j].ID
	})
	return all
}

// locate finds the granted root this caller sees an absolute path through.
func (b *Bridge) locate(abs string) (rootID, rel string, err error) {
	best := -1
	for _, r := range b.Roots() {
		real, e := filepath.EvalSymlinks(r.Path)
		if e != nil {
			continue
		}
		rl, e := filepath.Rel(real, abs)
		if e != nil || rl == ".." || strings.HasPrefix(rl, ".."+string(filepath.Separator)) {
			continue
		}
		if len(real) > best {
			best, rootID, rel = len(real), r.ID, filepath.ToSlash(rl)
		}
	}
	if best < 0 {
		return "", "", errf(CodeOutsideRoot, "", "that place is not inside a folder this caller can use")
	}
	if rel == "." {
		rel = ""
	}
	return rootID, rel, nil
}

// visible: the caller may see (and so restore or purge) the item.
func (b *Bridge) visible(it TrashItem) bool {
	if it.Orphan || it.OriginalPath == "" {
		return b.pol.Folders == nil && b.pol.mode() == ModeOS
	}
	_, rel, err := b.locate(it.OriginalPath)
	return err == nil && !b.pol.denied(strings.Split(rel, "/"))
}

func (b *Bridge) expireLocked() {
	days := b.pol.TrashMaxAgeDays
	if days <= 0 {
		return
	}
	cut := time.Now().Add(-time.Duration(days) * 24 * time.Hour).UnixMilli()
	for _, it := range b.allItems() {
		if !it.Orphan && it.DeletedAt < cut {
			b.purgeLocked(it)
		}
	}
}

func (b *Bridge) purgeLocked(it TrashItem) error {
	_ = os.Remove(infoPath(it.store, it.ID)) // info first: a crash leaves a listed orphan, never a lost item
	if err := os.RemoveAll(itemDir(it.store, it.ID)); err != nil {
		return mapErr(err, "")
	}
	return nil
}

// ---- trash

func (b *Bridge) trashApp(t target) (TrashResult, error) {
	if err := b.appTrashOn(); err != nil {
		return TrashResult{}, err
	}
	b.tmu.Lock()
	defer b.tmu.Unlock()
	b.expireLocked()
	abs := t.abs()
	li, err := os.Lstat(abs)
	if err != nil {
		return TrashResult{}, mapErr(err, t.page)
	}
	size := sizeOf(abs)
	var total int64
	for _, it := range b.allItems() {
		total += it.Size
	}
	if total+size > b.pol.trashMax() {
		return TrashResult{}, errf(CodeTrashFull, t.page, "the trash holds %d of its %d bytes; empty it first", total, b.pol.trashMax())
	}
	store, err := b.storeFor(abs, li)
	if err != nil {
		return TrashResult{}, err
	}
	now := time.Now()
	it := TrashItem{ID: newItemID(now), Name: filepath.Base(abs), OriginalRoot: t.root.ID, OriginalPath: abs,
		DeletedAt: now.UnixMilli(), Size: size, Kind: kindName(li.Mode()), Caller: b.who}
	for _, d := range []string{filepath.Join(store, "info"), itemDir(store, it.ID)} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return TrashResult{}, mapErr(err, t.page)
		}
	}
	if err := atomicJSON(infoPath(store, it.ID), it); err != nil {
		_ = os.Remove(itemDir(store, it.ID))
		return TrashResult{}, mapErr(err, t.page)
	}
	if b.beforeMove != nil {
		b.beforeMove()
	}
	if err := os.Rename(abs, filepath.Join(itemDir(store, it.ID), it.Name)); err != nil {
		_ = os.Remove(infoPath(store, it.ID))
		_ = os.Remove(itemDir(store, it.ID))
		if errors.Is(err, syscall.EXDEV) {
			return TrashResult{}, errf(CodeUnsupported, t.page, "the item would have to be copied to a trash on another volume")
		}
		return TrashResult{}, mapErr(err, t.page)
	}
	return TrashResult{Where: TrashApp, ID: it.ID}, nil
}

// TrashItem moves a file or folder to the Trash by the caller's policy: the system Trash, the app
// trash, or (auto) the system one with the app one as the fallback. It never deletes for good and
// never copies.
func (b *Bridge) TrashItem(rootID, p string) (TrashResult, error) {
	if err := b.writable(p); err != nil {
		return TrashResult{}, err
	}
	t, err := b.resolve(rootID, p, false)
	if err != nil {
		return TrashResult{}, err
	}
	if t.rel == "." {
		return TrashResult{}, errf(CodeOutsideRoot, p, "the granted folder itself cannot be trashed")
	}
	if _, err := os.Lstat(t.abs()); err != nil {
		return TrashResult{}, mapErr(err, p)
	}
	mode := b.pol.trashMode()
	if mode == TrashApp || (mode == TrashAuto && !b.sysTrash) {
		return b.trashApp(t)
	}
	err = b.o.Trash(t.abs())
	if err == nil {
		return TrashResult{Where: "system"}, nil
	}
	var te *Error
	if !errors.As(err, &te) {
		te = errf(CodeIO, p, "%v", err)
	}
	te.Path = p
	if mode == TrashAuto && (te.Code == CodeUnsupported || te.Code == CodeIO) && b.o.TrashDir != "" {
		return b.trashApp(t)
	}
	return TrashResult{}, te
}

// ---- list, restore, purge, empty

// TrashList lists the items in the app trash this caller may see.
func (b *Bridge) TrashList() ([]TrashItem, error) {
	if err := b.appTrashOn(); err != nil {
		return nil, err
	}
	b.tmu.Lock()
	defer b.tmu.Unlock()
	b.expireLocked()
	out := []TrashItem{}
	for _, it := range b.allItems() {
		if b.visible(it) {
			out = append(out, it)
		}
	}
	return out, nil
}

func (b *Bridge) findLocked(id string) (TrashItem, error) {
	for _, it := range b.allItems() {
		if it.ID == id {
			if !b.visible(it) {
				break
			}
			return it, nil
		}
	}
	return TrashItem{}, errf(CodeNotFound, "", "no item %q in the trash", id)
}

// RestoreRequest is the trash.restore call.
type RestoreRequest struct {
	ID string `json:"id"`
	// To is where to put it (a root id and a root-relative path); nil: where it was.
	To *RootPath `json:"to,omitempty"`
	// Rename restores under "name (restored N)" when the place is taken, instead of failing with exists.
	Rename bool `json:"rename,omitempty"`
}

// RootPath is a root id and a root-relative path.
type RootPath struct {
	Root string `json:"root"`
	Path string `json:"path"`
}

// TrashRestore moves an item back. The target is checked like any other path of the caller's
// policy, missing parent folders are made, and an existing name is "exists" (or renamed when asked).
func (b *Bridge) TrashRestore(rq RestoreRequest) (Entry, error) {
	if err := b.appTrashOn(); err != nil {
		return Entry{}, err
	}
	if err := b.writable(""); err != nil {
		return Entry{}, err
	}
	b.tmu.Lock()
	defer b.tmu.Unlock()
	it, err := b.findLocked(rq.ID)
	if err != nil {
		return Entry{}, err
	}
	var rootID, rel string
	switch {
	case rq.To != nil:
		rootID, rel = rq.To.Root, rq.To.Path
	case it.Orphan:
		return Entry{}, errf(CodeBadRequest, "", "an item without its record needs a target (to)")
	default:
		if rootID, rel, err = b.locate(it.OriginalPath); err != nil {
			return Entry{}, err
		}
	}
	t, err := b.resolve(rootID, rel, false)
	if err != nil {
		return Entry{}, err
	}
	if t.rel == "." {
		return Entry{}, errf(CodeExists, rel, "the granted folder itself")
	}
	r, err := openRoot(t)
	if err != nil {
		return Entry{}, err
	}
	defer r.Close()
	target := t.rel
	if _, err := r.Lstat(filepath.FromSlash(target)); err == nil {
		if !rq.Rename {
			return Entry{}, errf(CodeExists, rel, "something is already there")
		}
		dir := path.Dir(target)
		target = path.Join(dir, restoredName(path.Base(target), func(n string) bool {
			_, e := r.Lstat(filepath.FromSlash(path.Join(dir, n)))
			return e == nil
		}))
	} else if !errors.Is(err, fs.ErrNotExist) {
		return Entry{}, mapErr(err, rel)
	}
	if dir := path.Dir(target); dir != "." {
		if err := r.MkdirAll(filepath.FromSlash(dir), 0o755); err != nil {
			return Entry{}, mapErr(err, rel)
		}
	}
	src := filepath.Join(itemDir(it.store, it.ID), it.Name)
	if err := os.Rename(src, filepath.Join(t.real, filepath.FromSlash(target))); err != nil {
		if errors.Is(err, syscall.EXDEV) {
			return Entry{}, errf(CodeUnsupported, rel, "the item is on another volume; it is not copied")
		}
		return Entry{}, mapErr(err, rel)
	}
	_ = os.Remove(infoPath(it.store, it.ID)) // a crash before this leaves an info with no item: ignored
	_ = os.Remove(itemDir(it.store, it.ID))
	tt := t
	tt.rel = target
	e, err := entry(r, target, tt.out(), tt.follow)
	if err != nil {
		return Entry{}, mapErr(err, rel)
	}
	return e, nil
}

// TrashPurge deletes one item for good.
func (b *Bridge) TrashPurge(id string) error {
	if err := b.appTrashOn(); err != nil {
		return err
	}
	if err := b.writable(""); err != nil {
		return err
	}
	b.tmu.Lock()
	defer b.tmu.Unlock()
	it, err := b.findLocked(id)
	if err != nil {
		return err
	}
	return b.purgeLocked(it)
}

// TrashEmpty deletes the items this caller can see (only those older than olderThanDays when it is above 0)
// and says how many.
func (b *Bridge) TrashEmpty(olderThanDays int) (int, error) {
	if err := b.appTrashOn(); err != nil {
		return 0, err
	}
	if err := b.writable(""); err != nil {
		return 0, err
	}
	b.tmu.Lock()
	defer b.tmu.Unlock()
	cut := time.Now().Add(-time.Duration(olderThanDays) * 24 * time.Hour).UnixMilli()
	n := 0
	for _, it := range b.allItems() {
		if !b.visible(it) || (olderThanDays > 0 && it.DeletedAt >= cut) {
			continue
		}
		if err := b.purgeLocked(it); err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}
