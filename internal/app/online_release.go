// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !devbuild

package app

import (
	"os"

	"github.com/waypointmu/waypointmu-client/internal/online"
	"github.com/waypointmu/waypointmu-client/internal/secrets"
)

// onlineSetup: a release build talks to the live service only, and nothing outside it can say
// otherwise.
func onlineSetup(sec secrets.Store) (online.Config, secrets.Store) { return online.Production, sec }

// newSecrets: a release build keeps passwords and keys in the OS keychain, nowhere else.
func newSecrets() secrets.Store { return secrets.Keychain{} }

// syncHome is where cloud sync finds ~/.wpmurc.
func syncHome(string) (string, error) { return os.UserHomeDir() }
