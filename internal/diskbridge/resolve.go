// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
)

// splitPath turns a root-relative path from the page into its segments. It refuses what can never
// be a path inside a root: NUL, a backslash (the page speaks "/"), an absolute path or a volume
// prefix ("C:"), and any ".." segment (the page never needs one: it names paths from the root).
// "" and "." are the root itself (no segments); empty and "." segments are dropped.
func itoa(n int) string { return strconv.Itoa(n) }

func splitPath(p string) ([]string, *Error) {
	if strings.ContainsRune(p, 0) {
		return nil, errf(CodeInvalidPath, "", "the path has a NUL character")
	}
	if strings.ContainsRune(p, '\\') {
		return nil, errf(CodeInvalidPath, p, "use / in paths")
	}
	if strings.HasPrefix(p, "/") || (len(p) >= 2 && p[1] == ':' && (p[0]|0x20 >= 'a' && p[0]|0x20 <= 'z')) {
		return nil, errf(CodeOutsideRoot, p, "paths are relative to the granted folder")
	}
	var segs []string
	for _, s := range strings.Split(p, "/") {
		switch s {
		case "", ".":
		case "..":
			return nil, errf(CodeOutsideRoot, p, "'..' leaves the granted folder")
		default:
			segs = append(segs, s)
		}
	}
	return segs, nil
}

// target is a checked path: the root, and where the path really is.
type target struct {
	root    Root
	real    string   // what rel is relative to: the root's real path (symbolic links resolved), or the file system's top with SymOS
	rel     string   // path inside real, "/" separated, links resolved; "." is real itself
	segs    []string // the page's segments
	page    string   // the page's path (for messages)
	osLinks bool     // SymOS: links are followed by the OS, so operations use plain paths
	follow  bool     // links are followed when describing entries (false with SymRefuse)
}

func (t target) abs() string { return filepath.Join(t.real, filepath.FromSlash(t.rel)) }

// out is the path the page sees: root-relative, "" for the root. Inside the jail it is the resolved
// path (a link inside the root is shown as where it leads); with SymOS it is the page's own spelling,
// because a followed link may lead outside the root.
func (t target) out() string {
	if t.osLinks {
		return strings.Join(t.segs, "/")
	}
	if t.rel == "." {
		return ""
	}
	return t.rel
}

// resolve checks a page path under a root the caller's policy gives it. With followLast a symbolic
// link in the last place is followed (reading, writing through it); without it the link itself is
// the target (remove, rename, trash). Links in the middle follow the policy's Symlinks mode:
// SymFollowInside (default in ModeRoots) refuses any that resolves outside the root or cannot be
// resolved, SymRefuse refuses all, SymOS follows them wherever they lead. The check is by name, so
// it is advisory against a racing process: with SymFollowInside the operations then go through
// os.Root, which refuses an escape at the time of use.
func (b *Bridge) resolve(rootID, page string, followLast bool) (target, error) {
	rt, err := b.root(rootID)
	if err != nil {
		return target{}, err
	}
	segs, perr := splitPath(page)
	if perr != nil {
		return target{}, perr
	}
	if b.pol.denied(segs) {
		return target{}, errf(CodeDenied, page, "this path is not available to the caller")
	}
	mode := b.pol.symlinks()
	real, err := filepath.EvalSymlinks(rt.Path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return target{}, errf(CodeNotFound, page, "the folder %q is gone", rt.Name)
		}
		return target{}, mapErr(err, page)
	}
	rst, err := os.Stat(real)
	if err != nil || !rst.IsDir() {
		return target{}, errf(CodeNotFound, page, "the folder %q is gone", rt.Name)
	}
	cur := real
	for i, s := range segs {
		next := filepath.Join(cur, s)
		li, err := os.Lstat(next)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				// nothing from here on exists, so no link can lead out through it
				cur = filepath.Join(append([]string{cur}, segs[i:]...)...)
				break
			}
			if errors.Is(err, syscall.ENOTDIR) {
				return target{}, errf(CodeInvalidPath, page, "%q is not a folder", s)
			}
			return target{}, mapErr(err, page)
		}
		last := i == len(segs)-1
		if li.Mode()&os.ModeSymlink != 0 && (!last || followLast) {
			switch mode {
			case SymRefuse:
				return target{}, errf(CodeInvalidPath, page, "links are not followed for this caller")
			case SymOS:
				r, err := filepath.EvalSymlinks(next)
				if err != nil {
					if errors.Is(err, os.ErrNotExist) {
						return target{}, errf(CodeNotFound, page, "a link in the path leads nowhere")
					}
					return target{}, mapErr(err, page)
				}
				cur = r
				continue
			}
			r, err := filepath.EvalSymlinks(next)
			if err != nil {
				return target{}, errf(CodeOutsideRoot, page, "a link in the path cannot be followed")
			}
			if !within(rst, r) {
				return target{}, errf(CodeOutsideRoot, page, "a link in the path leads outside the granted folder")
			}
			cur = r
			continue
		}
		cur = next
	}
	t := target{root: rt, real: real, segs: segs, page: page, follow: mode != SymRefuse}
	if mode == SymOS {
		t.osLinks = true
		t.real = fsTop(real)
		if runtime.GOOS == "windows" {
			t.real = filepath.VolumeName(real) + `\`
		}
	}
	rel, err := filepath.Rel(t.real, cur)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return target{}, errf(CodeOutsideRoot, page, "the path does not stay inside the granted folder")
	}
	t.rel = filepath.ToSlash(rel)
	if t.rel != "." && b.pol.denied(strings.Split(t.rel, "/")) && !t.osLinks {
		return target{}, errf(CodeDenied, page, "this path is not available to the caller")
	}
	return t, nil
}

// within reports whether p is the folder root or inside it. It compares by identity (os.SameFile)
// up the parents, so a link whose text differs in case or form from the root's own spelling is
// still recognised on a case-insensitive file system.
func within(root os.FileInfo, p string) bool {
	for {
		if st, err := os.Lstat(p); err == nil && os.SameFile(st, root) {
			return true
		}
		parent := filepath.Dir(p)
		if parent == p {
			return false
		}
		p = parent
	}
}

// mapErr turns an OS error into a typed one.
func mapErr(err error, page string) error {
	if err == nil {
		return nil
	}
	var te *Error
	if errors.As(err, &te) {
		return te
	}
	switch {
	case errors.Is(err, os.ErrPermission):
		return errf(CodePermission, page, "the system does not allow it")
	case strings.Contains(err.Error(), "path escapes from parent"):
		return errf(CodeOutsideRoot, page, "the path leaves the granted folder")
	case errors.Is(err, os.ErrNotExist):
		return errf(CodeNotFound, page, "no such file or folder")
	case errors.Is(err, syscall.ENOTEMPTY): // before ErrExist: ENOTEMPTY satisfies it too
		return errf(CodeNotEmpty, page, "the folder is not empty")
	case errors.Is(err, os.ErrExist):
		return errf(CodeExists, page, "already exists")
	case errors.Is(err, syscall.ENOTDIR), errors.Is(err, syscall.EISDIR):
		return errf(CodeInvalidPath, page, "wrong kind of path: %v", err)
	}
	return errf(CodeIO, page, "%v", err)
}

// CleanPath checks a page path the way every call does and returns it cleaned ("a/b", "" for the root).
func CleanPath(p string) (string, error) {
	segs, err := splitPath(p)
	if err != nil {
		return "", err
	}
	return strings.Join(segs, "/"), nil
}
