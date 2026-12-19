// SPDX-License-Identifier: GPL-3.0-or-later

//go:build darwin && cgo

package diskbridge

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Foundation
#include <stdlib.h>
#include "trash_darwin.h"
*/
import "C"

import (
	"os"
	"path/filepath"
	"unsafe"
)

// osTrash moves abs to the Trash with NSFileManager trashItemAtURL:, the call Finder's "Move to
// Trash" uses: the item keeps "Put Back" information and a name clash is resolved by the system. If
// that fails (a volume without a Trash, for instance) the item is renamed into ~/.Trash.
func osTrash(abs string) error {
	c := C.CString(abs)
	defer C.free(unsafe.Pointer(c))
	if C.wpmuTrashItem(c) == 1 {
		return nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return errf(CodeIO, "", "the Trash could not be used")
	}
	return trashByRename(abs, filepath.Join(home, ".Trash"))
}
