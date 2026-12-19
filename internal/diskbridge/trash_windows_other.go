// SPDX-License-Identifier: GPL-3.0-or-later

//go:build windows && !amd64 && !arm64

package diskbridge

// systemTrashSupported: SHFILEOPSTRUCTW is packed differently on 32-bit Windows; not implemented there.
const systemTrashSupported = false

func osTrash(abs string) error {
	_, err := osTrashResult(abs)
	return err
}

func osTrashResult(abs string) (string, error) {
	return "", errf(CodeUnsupported, "", "the Recycle Bin is not supported on this Windows architecture")
}
