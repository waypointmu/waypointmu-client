//go:build darwin

package platform

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa
void wpmuRequestAttention(int on);
*/
import "C"

// RequestAttention bounces the Dock icon once (on) or cancels the request (off).
func RequestAttention(on bool) {
	if on {
		C.wpmuRequestAttention(1)
	} else {
		C.wpmuRequestAttention(0)
	}
}
