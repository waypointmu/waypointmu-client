// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

//go:build !darwin

package appupdate

import (
	"context"
	"errors"
	"runtime"
)

// otherPlatform is every system without an installer of its own yet: the lookup works, the install says where
// to get the new version.
type otherPlatform struct{}

func newPlatform(string) platform { return otherPlatform{} }

func (otherPlatform) Reason() string {
	return "Installing an update from inside the program is built for macOS first; on " + runtime.GOOS +
		" download the new version from the releases page (https://github.com/waypointmu/waypointmu-client/releases)."
}
func (otherPlatform) AssetNames(string) []string { return nil }
func (otherPlatform) Stage(context.Context, string, func(string)) error {
	return errors.New("not built for this system yet")
}
func (otherPlatform) Relaunch(func()) error { return errors.New("not built for this system yet") }
