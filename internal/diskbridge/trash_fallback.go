// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !(darwin && cgo) && !linux && !windows

package diskbridge

import (
	"os"
	"path/filepath"
	"runtime"
)

// systemTrashSupported: the Trash is the OS one on a Mac only (here: without the macOS API).
const systemTrashSupported = runtime.GOOS == "darwin"

// osTrash without the macOS API: on a Mac built without cgo the file is renamed into ~/.Trash (no
// "Put Back" information); on other systems there is no Trash support yet and the page gets
// CodeUnsupported, so it can offer a permanent delete instead.
func osTrash(abs string) error {
	_, err := osTrashResult(abs)
	return err
}

// osTrashResult is osTrash that also says where the item ended up.
func osTrashResult(abs string) (string, error) {
	if runtime.GOOS != "darwin" {
		return "", errf(CodeUnsupported, "", "moving to the Trash is not supported on %s yet", runtime.GOOS)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return trashByRenameTo(abs, filepath.Join(home, ".Trash"))
}
