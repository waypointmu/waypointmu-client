// SPDX-License-Identifier: GPL-3.0-or-later

//go:build windows

package main

import (
	"bytes"
	"errors"
	"image"
	"image/png"
	"unsafe"
)

var (
	procGetClientRect          = user32.NewProc("GetClientRect")
	procGetDC                  = user32.NewProc("GetDC")
	procReleaseDC              = user32.NewProc("ReleaseDC")
	procPrintWindow            = user32.NewProc("PrintWindow")
	procCreateCompatibleDC     = gdi32.NewProc("CreateCompatibleDC")
	procCreateCompatibleBitmap = gdi32.NewProc("CreateCompatibleBitmap")
	procSelectObject           = gdi32.NewProc("SelectObject")
	procDeleteDC               = gdi32.NewProc("DeleteDC")
	procGetDIBits              = gdi32.NewProc("GetDIBits")
)

const (
	pwClientOnly        = 0x1
	pwRenderFullContent = 0x2 // includes DirectComposition content: the WebView2 page
	dibRGBColors        = 0
)

type captureRect struct{ Left, Top, Right, Bottom int32 }

type bitmapInfoHeader struct {
	Size          uint32
	Width         int32
	Height        int32
	Planes        uint16
	BitCount      uint16
	Compression   uint32
	SizeImage     uint32
	XPelsPerMeter int32
	YPelsPerMeter int32
	ClrUsed       uint32
	ClrImportant  uint32
}

// captureWindowPNG draws the main window's client area (the page) into a bitmap with PrintWindow
// and PW_RENDERFULLCONTENT, which includes the composited WebView2 content, and encodes it as PNG.
func captureWindowPNG() ([]byte, error) {
	hwnd := mainWindow()
	if hwnd == 0 {
		return nil, errors.New("no window")
	}
	var r captureRect
	if ok, _, _ := procGetClientRect.Call(hwnd, uintptr(unsafe.Pointer(&r))); ok == 0 {
		return nil, errors.New("GetClientRect failed")
	}
	w, h := int(r.Right-r.Left), int(r.Bottom-r.Top)
	if w <= 0 || h <= 0 {
		return nil, errors.New("the window has no size (minimised?)")
	}
	screen, _, _ := procGetDC.Call(0)
	if screen == 0 {
		return nil, errors.New("GetDC failed")
	}
	defer procReleaseDC.Call(0, screen)
	mem, _, _ := procCreateCompatibleDC.Call(screen)
	if mem == 0 {
		return nil, errors.New("CreateCompatibleDC failed")
	}
	defer procDeleteDC.Call(mem)
	bmp, _, _ := procCreateCompatibleBitmap.Call(screen, uintptr(w), uintptr(h))
	if bmp == 0 {
		return nil, errors.New("CreateCompatibleBitmap failed")
	}
	defer procDeleteObject.Call(bmp)
	old, _, _ := procSelectObject.Call(mem, bmp)
	if ok, _, _ := procPrintWindow.Call(hwnd, mem, pwClientOnly|pwRenderFullContent); ok == 0 {
		procSelectObject.Call(mem, old)
		return nil, errors.New("PrintWindow failed")
	}
	procSelectObject.Call(mem, old) // GetDIBits wants the bitmap not selected into a DC
	hdr := bitmapInfoHeader{Width: int32(w), Height: -int32(h), Planes: 1, BitCount: 32} // negative height: top-down rows
	hdr.Size = uint32(unsafe.Sizeof(hdr))
	buf := make([]byte, w*h*4)
	// a BITMAPINFO is the header followed by colour masks; for 32-bit BI_RGB none are read, but leave room
	bmi := struct {
		H     bitmapInfoHeader
		Masks [4]uint32
	}{H: hdr}
	if n, _, _ := procGetDIBits.Call(mem, bmp, 0, uintptr(h), uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&bmi)), dibRGBColors); n == 0 {
		return nil, errors.New("GetDIBits failed")
	}
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for i := 0; i < w*h; i++ { // BGRA (alpha undefined) to RGBA, opaque
		img.Pix[i*4+0] = buf[i*4+2]
		img.Pix[i*4+1] = buf[i*4+1]
		img.Pix[i*4+2] = buf[i*4+0]
		img.Pix[i*4+3] = 0xff
	}
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
