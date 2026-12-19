//go:build windows

package platform

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

const spiGetScreenReader = 0x0046

var procSystemParametersInfoW = windows.NewLazySystemDLL("user32.dll").NewProc("SystemParametersInfoW")

// screenReaderActive is SystemParametersInfo(SPI_GETSCREENREADER): NVDA, JAWS and Narrator set it while they run.
func screenReaderActive() bool {
	var on int32
	r, _, _ := procSystemParametersInfoW.Call(spiGetScreenReader, 0, uintptr(unsafe.Pointer(&on)), 0)
	return r != 0 && on != 0
}
