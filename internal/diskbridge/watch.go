// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// The watcher POLLS. fsnotify is not a dependency of this app (go.mod), and adding a native
// notification layer per OS is a larger piece than the File Manager needs first. Cost: once per
// WatchInterval (1 s by default, never below 50 ms) the watched tree is walked and every entry's
// size and modification time compared with the last walk: O(entries) lstat calls per tick, for
// each watched root, and only while a root is watched (the page calls watch/unwatch around the
// folders it shows). The walk gives up past MaxWatchEntries (then Change.Overflow tells the page to
// rescan on its own) and skips ".git" and "node_modules" folders. Limits of polling: a change that
// leaves size and mtime the same is not seen, and nothing is reported faster than one tick.
//
// Coalescing: the changes of a tick go into one pending set (a path changed twice is one entry,
// create+remove cancels); the set is sent when a tick finds nothing new (the burst is over) or
// after settleTicks ticks of continuous change, in one Change of at most MaxChangesPerBatch paths,
// else with Overflow.

const settleTicks = 3

type stamp struct {
	size int64
	mod  int64 // UnixNano
	dir  bool
}

type watcher struct {
	stop chan struct{}
	done chan struct{}
}

func (b *Bridge) interval() time.Duration {
	d := b.o.WatchInterval
	if d == 0 {
		d = time.Second
	}
	return min(max(d, 50*time.Millisecond), 30*time.Second)
}

// Watch starts change events (the "disk:change" event) for a root. Watching twice is one watch.
func (b *Bridge) Watch(rootID string) error {
	if b.o.Emit == nil {
		return errf(CodeUnsupported, "", "watching is not available")
	}
	rt, err := b.root(rootID)
	if err != nil {
		return err
	}
	k := b.who + "\x00" + rootID
	b.mu.Lock()
	defer b.mu.Unlock()
	if _, ok := b.w[k]; ok {
		return nil
	}
	w := &watcher{stop: make(chan struct{}), done: make(chan struct{})}
	b.w[k] = w
	go b.poll(rt, w, k)
	return nil
}

// Unwatch stops a root's events.
func (b *Bridge) Unwatch(rootID string) error {
	if _, err := b.root(rootID); err != nil {
		return err
	}
	b.stopKey(b.who + "\x00" + rootID)
	return nil
}

func (b *Bridge) stopKey(k string) {
	b.mu.Lock()
	w := b.w[k]
	delete(b.w, k)
	b.mu.Unlock()
	if w != nil {
		close(w.stop)
		<-w.done
	}
}

// stopWatch stops every caller's watcher of a root (its grant was removed).
func (b *Bridge) stopWatch(id string) {
	b.mu.Lock()
	var keys []string
	for k := range b.w {
		if strings.HasSuffix(k, "\x00"+id) {
			keys = append(keys, k)
		}
	}
	b.mu.Unlock()
	for _, k := range keys {
		b.stopKey(k)
	}
}

// Close stops every watcher.
func (b *Bridge) Close() {
	b.mu.Lock()
	ids := make([]string, 0, len(b.w))
	for id := range b.w {
		ids = append(ids, id)
	}
	b.mu.Unlock()
	for _, id := range ids {
		b.stopKey(id)
	}
}

func scan(base string, skip func(rel string) bool) (map[string]stamp, bool, error) {
	m := map[string]stamp{}
	over := false
	err := filepath.WalkDir(base, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if p == base {
				return err
			}
			return nil // a file that vanished mid-walk
		}
		if p == base {
			return nil
		}
		if d.IsDir() && (d.Name() == ".git" || d.Name() == "node_modules") {
			return filepath.SkipDir
		}
		if skip != nil {
			if rel, _ := filepath.Rel(base, p); skip(filepath.ToSlash(rel)) {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
		}
		if len(m) >= MaxWatchEntries {
			over = true
			return filepath.SkipAll
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(base, p)
		m[filepath.ToSlash(rel)] = stamp{size: info.Size(), mod: info.ModTime().UnixNano(), dir: d.IsDir()}
		return nil
	})
	return m, over, err
}

func (b *Bridge) poll(rt Root, w *watcher, key string) {
	defer close(w.done)
	tick := time.NewTicker(b.interval())
	defer tick.Stop()
	base := func() (string, error) { return filepath.EvalSymlinks(rt.Path) }
	real, err := base()
	skip := func(rel string) bool { return b.pol.denied(strings.Split(rel, "/")) }
	var last map[string]stamp
	if err == nil {
		last, _, err = scan(real, skip)
	}
	if err != nil {
		b.o.Emit(Change{Root: rt.ID, Gone: true, Who: b.who})
		b.dropSelf(key, w)
		return
	}
	pending := map[string]string{}
	ticks := 0
	overflowed := false
	for {
		select {
		case <-w.stop:
			return
		case <-tick.C:
		}
		cur, over, err := scan(real, skip)
		if err != nil {
			if _, serr := os.Stat(real); serr != nil {
				b.o.Emit(Change{Root: rt.ID, Gone: true, Who: b.who})
				b.dropSelf(key, w)
				return
			}
			continue
		}
		fresh := diff(last, cur, pending)
		last = cur
		if over {
			if !overflowed { // once, not every tick
				b.o.Emit(Change{Root: rt.ID, Overflow: true, Who: b.who})
			}
			overflowed = true
			pending = map[string]string{}
			ticks = 0
			continue
		}
		overflowed = false
		if len(pending) == 0 {
			ticks = 0
			continue
		}
		ticks++
		if fresh && ticks < settleTicks {
			continue // still changing: wait for a quiet tick
		}
		b.o.Emit(batch(rt.ID, b.who, pending))
		pending = map[string]string{}
		ticks = 0
	}
}

// dropSelf removes w from the table when the watcher ends by itself (the root is gone).
func (b *Bridge) dropSelf(id string, w *watcher) {
	b.mu.Lock()
	if b.w[id] == w {
		delete(b.w, id)
	}
	b.mu.Unlock()
}

// diff folds the differences between two scans into pending (path -> op) and says whether there were any.
func diff(old, cur map[string]stamp, pending map[string]string) bool {
	changed := false
	note := func(p, op string) {
		changed = true
		prev, had := pending[p]
		switch {
		case !had:
			pending[p] = op
		case prev == OpCreate && op == OpRemove:
			delete(pending, p) // made and gone again
		case prev == OpRemove && op == OpCreate:
			pending[p] = OpModify
		case prev == OpCreate:
			// still a create
		default:
			pending[p] = op
		}
	}
	for p, s := range cur {
		o, ok := old[p]
		switch {
		case !ok:
			note(p, OpCreate)
		case o != s:
			note(p, OpModify)
		}
	}
	for p := range old {
		if _, ok := cur[p]; !ok {
			note(p, OpRemove)
		}
	}
	return changed
}

func batch(root, who string, pending map[string]string) Change {
	paths := make([]string, 0, len(pending))
	for p := range pending {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	c := Change{Root: root, Who: who}
	if len(paths) > MaxChangesPerBatch {
		c.Overflow = true
		return c
	}
	for _, p := range paths {
		if strings.HasPrefix(p, "/") {
			continue
		}
		c.Changes = append(c.Changes, PathChange{Path: p, Op: pending[p]})
	}
	return c
}
