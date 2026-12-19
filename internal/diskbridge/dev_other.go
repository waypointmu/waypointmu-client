// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !unix

package diskbridge

import "os"

// deviceOf: without a device id, volumes are told apart by their drive letter (see sameVolume).
func deviceOf(os.FileInfo) (uint64, bool) { return 0, false }

func userID() string { return "user" }
