// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

//go:build devbuild

package app

import (
	"os"
	"strings"

	"github.com/waypointmu/waypointmu/app/engine"
)

// A test build (make build DEV=1) never updates itself and never reads the player's startup files.
func updaterVersion() string { return "dev" }

func testHome() string { return os.Getenv("WPMU_HOME") }

// pretendUpdate shows the update bar without a newer release and without asking any server:
// WPMU_FAKE_UPDATE=9.9.9 (as on macOS) or 9.9.9:download (as where the app cannot install for itself).
func pretendUpdate(i engine.UpdateInfo) (engine.UpdateInfo, bool) {
	v, how, _ := strings.Cut(os.Getenv("WPMU_FAKE_UPDATE"), ":")
	if v == "" {
		return i, false
	}
	i.Latest, i.Available, i.Supported, i.Auto, i.Note = v, true, how != "download", true, ""
	return i, true
}
