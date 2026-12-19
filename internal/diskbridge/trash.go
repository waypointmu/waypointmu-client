// SPDX-License-Identifier: GPL-3.0-or-later

package diskbridge

import (
	"os"
	"path/filepath"
	"strconv"
)

// trashByRename moves abs into the folder trashDir under a free name ("x", "x 2", "x 3"...). It is
// the fallback of the macOS Trash and what the tests exercise (with a folder of their own).
func trashByRename(abs, trashDir string) error {
	_, err := trashByRenameTo(abs, trashDir)
	return err
}

// trashByRenameTo is trashByRename that also says where the item ended up.
func trashByRenameTo(abs, trashDir string) (string, error) {
	if err := os.MkdirAll(trashDir, 0o700); err != nil {
		return "", err
	}
	base := filepath.Base(abs)
	ext := filepath.Ext(base)
	stem := base[:len(base)-len(ext)]
	name := base
	for i := 2; ; i++ {
		if _, err := os.Lstat(filepath.Join(trashDir, name)); os.IsNotExist(err) {
			break
		}
		name = stem + " " + strconv.Itoa(i) + ext
	}
	dst := filepath.Join(trashDir, name)
	return dst, os.Rename(abs, dst)
}
