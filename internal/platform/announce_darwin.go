//go:build darwin

package platform

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa
#include <stdlib.h>
#include "announce_darwin.h"
*/
import "C"

import "unsafe"

func announce(text string, priority int) bool {
	c := C.CString(text)
	defer C.free(unsafe.Pointer(c))
	return C.wpmuAnnounce(c, C.int(priority)) != 0
}

func announceAvailable() bool { return true }
