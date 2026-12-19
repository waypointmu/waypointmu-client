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

// systemTrashSupported: the OS has a Trash this package can use.
const systemTrashSupported = true

// osTrash moves abs to the Trash with NSFileManager trashItemAtURL:, the call Finder's "Move to
// Trash" uses: the item keeps "Put Back" information and a name clash is resolved by the system. If
// that fails (a volume without a Trash, for instance) the item is renamed into ~/.Trash.
func osTrash(abs string) error {
	_, err := osTrashResult(abs)
	return err
}

// osTrashResult is osTrash that also says where the item ended up (the URL the system returns).
func osTrashResult(abs string) (string, error) {
	c := C.CString(abs)
	defer C.free(unsafe.Pointer(c))
	var out [4096]C.char
	if C.wpmuTrashItem(c, &out[0], C.int(len(out))) == 1 {
		return C.GoString(&out[0]), nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", errf(CodeIO, "", "the Trash could not be used")
	}
	return trashByRenameTo(abs, filepath.Join(home, ".Trash"))
}
