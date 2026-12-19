// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !(darwin && cgo)

package diskbridge

import (
	"os"
	"path/filepath"
	"runtime"
)

// osTrash without the macOS API: on a Mac built without cgo the file is renamed into ~/.Trash (no
// "Put Back" information); on other systems there is no Trash support yet and the page gets
// CodeUnsupported, so it can offer a permanent delete instead.
func osTrash(abs string) error {
	if runtime.GOOS != "darwin" {
		return errf(CodeUnsupported, "", "moving to the Trash is not supported on %s yet", runtime.GOOS)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	return trashByRename(abs, filepath.Join(home, ".Trash"))
}
