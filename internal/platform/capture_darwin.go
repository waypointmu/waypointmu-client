// SPDX-License-Identifier: GPL-3.0-or-later

//go:build darwin

package platform

/*
#cgo LDFLAGS: -framework Cocoa -framework WebKit
#include <stdlib.h>
#include "capture_darwin.h"
*/
import "C"

import (
	"errors"
	"unsafe"
)

// CaptureWindowPNG renders the window's web view (capture_darwin.m): what the user sees, at the
// screen's pixel density, without the Screen Recording permission (it is the app's own view).
func CaptureWindowPNG() ([]byte, error) {
	var png unsafe.Pointer
	var cerr *C.char
	n := C.wpmuCaptureWindow(&png, &cerr)
	if n < 0 {
		msg := "capture failed"
		if cerr != nil {
			msg = C.GoString(cerr)
			C.free(unsafe.Pointer(cerr))
		}
		return nil, errors.New(msg)
	}
	defer C.free(png)
	return C.GoBytes(png, n), nil
}
