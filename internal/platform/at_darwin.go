//go:build darwin

package platform

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa
#include "at_darwin.h"
*/
import "C"

// collectRaw: VoiceOver, reduce motion, increase contrast, Voice Control and Switch Control. macOS Zoom has no
// verified on/off preference (closeViewHotkeysEnabled only says the zoom shortcuts are allowed), so it is not
// detected; text scale is not reported by macOS.
func collectRaw() rawAT {
	var vo, rm, hc, vc, sw C.int
	C.wpmuATState(&vo, &rm, &hc, &vc, &sw)
	return rawAT{
		Platform:         "darwin",
		ScreenReaderFlag: vo != 0,
		ReduceMotion:     rm != 0,
		HighContrast:     hc != 0,
		VoiceControlFlag: vc != 0,
		SwitchFlag:       sw != 0,
	}
}
