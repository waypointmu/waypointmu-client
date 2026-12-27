// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

//go:build !devbuild

package app

// updaterVersion is the version the updater compares releases against: the build's own.
func updaterVersion() string { return version }

// testHome is the home folder the engine reads startup files from: "" is the player's own.
func testHome() string { return "" }
