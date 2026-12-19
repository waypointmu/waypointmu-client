// SPDX-License-Identifier: GPL-3.0-or-later

//go:build linux

package diskbridge

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"syscall"
	"time"
)

// systemTrashSupported: the freedesktop.org Trash specification is implemented here.
const systemTrashSupported = true

func osTrash(abs string) error {
	_, err := osTrashResult(abs)
	return err
}

// osTrashResult moves abs to the freedesktop Trash. The home trash ($XDG_DATA_HOME/Trash, default
// ~/.local/share/Trash) is used when abs is on the same volume as it. Otherwise the volume's own
// trash is used: $topdir/.Trash/$uid when $topdir/.Trash is a real sticky directory, else
// $topdir/.Trash-$uid, created if it can be. If neither can be made, the answer is unsupported:
// nothing is copied or deleted.
func osTrashResult(abs string) (string, error) {
	st, err := os.Lstat(abs)
	if err != nil {
		return "", err
	}
	now := time.Now()
	home, err := homeTrashDir()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(home, 0o700); err == nil && sameDevice(st, home) {
		return trashFreedesktop(home, abs, abs, now)
	}
	top, err := volumeTop(abs, st)
	if err != nil {
		return "", errf(CodeUnsupported, "", "no Trash for this volume")
	}
	uid := strconv.Itoa(os.Getuid())
	rel, err := filepath.Rel(top, abs)
	if err != nil {
		return "", errf(CodeUnsupported, "", "no Trash for this volume")
	}
	if shared := filepath.Join(top, ".Trash"); usableSharedTrash(shared) {
		if dir := filepath.Join(shared, uid); os.MkdirAll(dir, 0o700) == nil {
			if dst, err := trashFreedesktop(dir, abs, rel, now); err == nil || !errors.Is(err, os.ErrPermission) {
				return dst, mapTrashErr(err)
			}
		}
	}
	dir := filepath.Join(top, ".Trash-"+uid)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", errf(CodeUnsupported, "", "this volume has no usable Trash folder")
	}
	dst, err := trashFreedesktop(dir, abs, rel, now)
	return dst, mapTrashErr(err)
}

func mapTrashErr(err error) error {
	if errors.Is(err, syscall.EXDEV) {
		return errf(CodeUnsupported, "", "the file is on another volume than its Trash")
	}
	return err
}

func homeTrashDir() (string, error) {
	if x := os.Getenv("XDG_DATA_HOME"); filepath.IsAbs(x) {
		return filepath.Join(x, "Trash"), nil
	}
	h, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(h, ".local", "share", "Trash"), nil
}

func sameDevice(st os.FileInfo, dir string) bool {
	d, err := os.Stat(dir)
	if err != nil {
		return false
	}
	a, ok1 := st.Sys().(*syscall.Stat_t)
	b, ok2 := d.Sys().(*syscall.Stat_t)
	return ok1 && ok2 && uint64(a.Dev) == uint64(b.Dev)
}

// volumeTop is the highest folder above abs that is still on abs's device (the mount point).
func volumeTop(abs string, st os.FileInfo) (string, error) {
	a, ok := st.Sys().(*syscall.Stat_t)
	if !ok {
		return "", errors.New("no device")
	}
	cur := filepath.Dir(abs)
	for {
		parent := filepath.Dir(cur)
		if parent == cur {
			return cur, nil
		}
		ps, err := os.Stat(parent)
		if err != nil {
			return "", err
		}
		if b, ok := ps.Sys().(*syscall.Stat_t); !ok || uint64(b.Dev) != uint64(a.Dev) {
			return cur, nil
		}
		cur = parent
	}
}

// usableSharedTrash: $topdir/.Trash exists, is a directory, is not a symbolic link, and has the sticky bit.
func usableSharedTrash(p string) bool {
	st, err := os.Lstat(p)
	return err == nil && st.IsDir() && st.Mode()&os.ModeSticky != 0 && st.Mode()&os.ModeSymlink == 0
}
