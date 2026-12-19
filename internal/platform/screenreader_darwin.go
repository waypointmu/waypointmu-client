//go:build darwin

package platform

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa
#include "screenreader_darwin.h"
*/
import "C"

func screenReaderActive() bool { return C.wpmuVoiceOverEnabled() != 0 }
