// SPDX-License-Identifier: GPL-3.0-or-later

//go:build unix

package diskbridge

import (
	"os"
	"syscall"
)

// deviceOf is the id of the volume a file is on.
func deviceOf(fi os.FileInfo) (uint64, bool) {
	st, ok := fi.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, false
	}
	return uint64(st.Dev), true
}

func userID() string { return itoa(os.Getuid()) }
