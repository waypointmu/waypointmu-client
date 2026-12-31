// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !devbuild

package app

// DevDefaults is for development builds (devdefaults_dev.go).
func DevDefaults() {}

// RegistersLinks says whether this build registers wpmu:// for itself where that is done at start.
func RegistersLinks() bool { return true }
