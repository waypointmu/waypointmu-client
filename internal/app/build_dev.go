// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

//go:build devbuild

package app

import "os"

// A test build (make build DEV=1) never updates itself and never reads the player's startup files.
func updaterVersion() string { return "dev" }

func testHome() string { return os.Getenv("WPMU_HOME") }
