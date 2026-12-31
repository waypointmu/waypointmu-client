// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strings"
)

// Modes of a Policy.
const (
	// ModeRoots confines a caller to granted folders (the web client's jail, and what a package
	// with fs:read/fs:write grants gets). It is the default (the zero Policy).
	ModeRoots = "roots"
	// ModeOS lets the operating system decide: the folder restriction is gone, and the OS's own
	// permissions (a 'permission' error) are the only limit. Root ids stay the contract's shape:
	// "home" is the user's home folder and "fs" is the top of the file system ("/"; the volume's top
	// on Windows), so any path the OS allows is "fs" plus a root-relative path
	// ("Users/me/x.txt"). Granted folders remain valid ids (bookmarks).
	ModeOS = "os"
)

// Symlink handling of a Policy.
const (
	// SymFollowInside follows links that stay inside the root and refuses any that leave it
	// (the default in ModeRoots).
	SymFollowInside = "follow-inside"
	// SymRefuse follows no link in a path (a link can still be removed or renamed as a name).
	SymRefuse = "refuse"
	// SymOS follows links wherever they lead, as the OS does (the default in ModeOS).
	SymOS = "os"
)

// Policy is what a caller may do. THE HOST CHOOSES IT PER CALLER; nothing the page sends can change
// it (the dispatcher ignores any such field). The page may read the effective policy with "caps".
type Policy struct {
	Mode string `json:"mode"` // ModeRoots (default) or ModeOS
	// ReadOnly refuses every change (write, mkdir, rename, remove, trash): code "read-only".
	ReadOnly bool `json:"readOnly"`
	// MaxBytes caps one read and one write for this caller (the bridge's cap when 0).
	MaxBytes int64 `json:"maxBytes,omitempty"`
	// Deny are globs matched on the root-relative path ("/" separated, path.Match syntax). A pattern
	// without "/" matches any one name at any depth (".git", "*.key"); one with "/" matches the whole
	// path or any leading part of it ("secrets", "a/*/private"). A denied path is "denied" for every
	// call and is left out of listings and change events.
	Deny []string `json:"deny,omitempty"`
	// TrashOnRemove makes remove move to the Trash instead of deleting for good.
	TrashOnRemove bool `json:"trashOnRemove"`
	// Symlinks is SymFollowInside, SymRefuse or SymOS ("" is SymFollowInside in ModeRoots, SymOS in ModeOS).
	Symlinks string `json:"symlinks"`
	// Trash is TrashAuto (default: the system Trash when it works for the path, else the app trash),
	// TrashSystem (never falls back; "unsupported" when it cannot) or TrashApp (the app trash only).
	Trash string `json:"trash"`
	// TrashMaxBytes caps the app trash (DefaultTrashMaxBytes, 2 GiB, when 0); a trash that would
	// pass it is "trash-full". TrashMaxAgeDays, when above 0, purges items older than that on trash and list.
	TrashMaxBytes   int64 `json:"trashMaxBytes,omitempty"`
	TrashMaxAgeDays int   `json:"trashMaxAgeDays,omitempty"`
	// Folders, in ModeRoots, are the only roots this caller sees (absolute folders; a package's
	// fs:read:<dir>/fs:write:<dir> grants). nil: the folders the player granted in the File Manager.
	// Such a caller cannot grant or forget folders.
	Folders []string `json:"-"`
}

// Caller is who is calling: an id for logs and for keeping watchers apart, and its policy.
type Caller struct {
	ID     string
	Policy Policy
}

// FileManagerPolicy is the built-in File Manager's: the OS decides.
func FileManagerPolicy() Policy { return Policy{Mode: ModeOS} }

// RootsPolicy is the confined default.
func RootsPolicy() Policy { return Policy{Mode: ModeRoots} }

func (p Policy) mode() string {
	if p.Mode == ModeOS {
		return ModeOS
	}
	return ModeRoots
}

func (p Policy) symlinks() string {
	switch p.Symlinks {
	case SymRefuse, SymOS, SymFollowInside:
		return p.Symlinks
	}
	if p.mode() == ModeOS {
		return SymOS
	}
	return SymFollowInside
}

// Effective is the policy with its defaults filled in (what "caps" reports).
func (p Policy) Effective() Policy {
	p.Mode, p.Symlinks, p.Trash = p.mode(), p.symlinks(), p.trashMode()
	return p
}

// PolicyFromGrants is the policy of a package that holds the shell grants "fs:read:<dir>" and
// "fs:write:<dir>" (as clirun.FilesRoot reads them; relative folders are taken from cwd): roots
// mode, only those folders, read-only unless some grant is fs:write. A grant without a folder
// gives no access.
func PolicyFromGrants(cwd string, granted []string) Policy {
	p := Policy{Mode: ModeRoots, ReadOnly: true, Folders: []string{}}
	for _, g := range granted {
		var dir string
		switch {
		case strings.HasPrefix(g, "fs:read:"):
			dir = strings.TrimPrefix(g, "fs:read:")
		case strings.HasPrefix(g, "fs:write:"):
			dir = strings.TrimPrefix(g, "fs:write:")
			p.ReadOnly = false
		default:
			continue
		}
		if !filepath.IsAbs(dir) {
			dir = filepath.Join(cwd, dir)
		}
		p.Folders = append(p.Folders, filepath.Clean(dir))
	}
	return p
}

// denied reports whether the root-relative segments match a Deny glob.
func (p Policy) denied(segs []string) bool {
	for _, pat := range p.Deny {
		if pat == "" {
			continue
		}
		if !strings.Contains(pat, "/") {
			for _, s := range segs {
				if ok, _ := path.Match(pat, s); ok {
					return true
				}
			}
			continue
		}
		pat = strings.Trim(pat, "/")
		for i := 1; i <= len(segs); i++ {
			if ok, _ := path.Match(pat, strings.Join(segs[:i], "/")); ok {
				return true
			}
		}
	}
	return false
}

// fsTop is the top of the file system "fs" names.
func fsTop(home string) string {
	if runtime.GOOS == "windows" {
		return filepath.VolumeName(home) + `\`
	}
	return "/"
}

// root finds a root for this caller's policy.
func (b *Bridge) root(id string) (Root, error) {
	if b.pol.Folders != nil {
		for _, f := range b.pol.Folders {
			if c, err := cleanRootPath(f); err == nil {
				if r := makeRoot(c); r.ID == id {
					return r, nil
				}
			}
		}
		return Root{}, errf(CodeNotGranted, "", "no folder %q for this caller", id)
	}
	if b.pol.mode() == ModeOS {
		if r, ok := b.data(); ok && id == r.ID {
			return r, nil
		}
		if home, err := b.home(); err == nil {
			switch id {
			case "home":
				return Root{ID: "home", Name: "Home", Path: home}, nil
			case "fs":
				return Root{ID: "fs", Name: "Computer", Path: fsTop(home)}, nil
			}
		}
	}
	return b.o.Roots.Get(id)
}

// data is the app's own folder as a root, when the host named one that is there.
func (b *Bridge) data() (Root, bool) {
	if b.o.DataDir == "" {
		return Root{}, false
	}
	dir, err := cleanRootPath(b.o.DataDir)
	if err != nil {
		return Root{}, false
	}
	return Root{ID: "data", Name: "WaypointMU folder", Path: dir}, true
}

func (b *Bridge) home() (string, error) {
	if b.o.Home != "" {
		return b.o.Home, nil
	}
	return os.UserHomeDir()
}

func (b *Bridge) max() int64 {
	if b.pol.MaxBytes > 0 {
		return b.pol.MaxBytes
	}
	return b.o.MaxBytes
}

func (b *Bridge) writable(page string) error {
	if b.pol.ReadOnly {
		return errf(CodeReadOnly, page, "this folder is read-only for the caller")
	}
	return nil
}

// View returns the bridge as one caller sees it: the same roots, watchers and limits, that
// caller's policy. who names the caller (it keeps two callers' watchers apart).
func (b *Bridge) View(who string, p Policy) *Bridge {
	v := *b
	v.who, v.pol = who, p
	return &v
}

// Policy is the effective policy of this view.
func (b *Bridge) Policy() Policy { return b.pol.Effective() }

// RootInfo finds a root as this caller's policy sees it.
func (b *Bridge) RootInfo(id string) (Root, error) { return b.root(id) }

// AbsPath is the absolute path of root-relative page under the caller's policy (denied paths, links
// that leave the root and, with forWrite, a read-only caller are refused). It is for the one file
// the library opens by path rather than through the Bridge: a store (a pack file). The file need not
// exist. The path is for the host's own use and is never returned to the page.
func (b *Bridge) AbsPath(rootID, page string, forWrite bool) (string, error) {
	if forWrite {
		if err := b.writable(page); err != nil {
			return "", err
		}
	}
	t, err := b.resolve(rootID, page, true)
	if err != nil {
		return "", err
	}
	return t.abs(), nil
}
