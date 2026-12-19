// SPDX-License-Identifier: GPL-3.0-or-later

//go:build windows && (amd64 || arm64)

package diskbridge

import (
	"errors"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

// systemTrashSupported: the Recycle Bin, through shell32's SHFileOperationW.
const systemTrashSupported = true

const (
	foDelete           = 0x3
	fofSilent          = 0x4
	fofNoConfirmation  = 0x10
	fofAllowUndo       = 0x40 // recycle instead of delete
	fofNoErrorUI       = 0x400
	fofWantNukeWarning = 0x4000 // ask before an item would be destroyed instead of recycled

	driveRemovable = 2
	driveFixed     = 3
)

// shFileOpStruct is SHFILEOPSTRUCTW; on 64-bit Windows it has the natural alignment Go uses.
type shFileOpStruct struct {
	Hwnd                 uintptr
	Func                 uint32
	From                 *uint16
	To                   *uint16
	Flags                uint16
	AnyOperationsAborted int32
	NameMappings         uintptr
	ProgressTitle        *uint16
}

var procSHFileOperation = windows.NewLazySystemDLL("shell32.dll").NewProc("SHFileOperationW")

func osTrash(abs string) error {
	_, err := osTrashResult(abs)
	return err
}

// osTrashResult moves abs to the Recycle Bin, and only ever there: it fails closed. It is refused
// as unsupported (nothing is deleted) when the path is longer than MAX_PATH, when its drive is not a
// fixed local one (network and most removable drives have no Recycle Bin, and SHFileOperation would
// delete for good), and when the shell reports that the item would be destroyed rather than recycled
// (FOF_WANTNUKEWARNINGS) and the operation was aborted. The result path is not known ("").
func osTrashResult(abs string) (string, error) {
	abs = filepath.Clean(abs)
	from, err := recycleBuffer(abs)
	if err != nil {
		if errors.Is(err, errPathTooLong) {
			return "", errf(CodeUnsupported, "", "the path is too long for the Recycle Bin")
		}
		return "", errf(CodeInvalidPath, "", "%v", err)
	}
	if vol := filepath.VolumeName(abs); vol == "" || filepath.IsAbs(abs) == false {
		return "", errf(CodeInvalidPath, "", "the Recycle Bin needs an absolute path with a drive")
	} else if root, err := windows.UTF16PtrFromString(vol + `\`); err == nil {
		if t := windows.GetDriveType(root); t != driveFixed {
			return "", errf(CodeUnsupported, "", "this drive has no Recycle Bin")
		}
	}
	op := shFileOpStruct{
		Func:  foDelete,
		From:  &from[0],
		Flags: fofAllowUndo | fofNoConfirmation | fofNoErrorUI | fofSilent | fofWantNukeWarning,
	}
	r, _, _ := procSHFileOperation.Call(uintptr(unsafe.Pointer(&op)))
	if r != 0 {
		return "", mapShellErr(uint32(r))
	}
	if op.AnyOperationsAborted != 0 {
		return "", errf(CodeUnsupported, "", "the Recycle Bin could not take the item (it was not deleted)")
	}
	return "", nil
}

// mapShellErr maps SHFileOperation's own return codes to the typed ones.
func mapShellErr(r uint32) error {
	switch r {
	case 0x2, 0x3, 0x402, 0x74, 0x76, 0x7C: // file/path not found, invalid source
		return errf(CodeNotFound, "", "no such file or folder")
	case 0x5, 0x78, 0x79, 0x7A, 0x7B, 0x10000, 0x20:
		return errf(CodePermission, "", "the system does not allow it")
	case 0x75: // DE_OPCANCELLED
		return errf(CodeUnsupported, "", "the Recycle Bin did not take the item (it was not deleted)")
	}
	return errf(CodeIO, "", "the Recycle Bin failed (code 0x%X)", r)
}
