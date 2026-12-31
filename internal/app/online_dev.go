// SPDX-License-Identifier: GPL-3.0-or-later

//go:build devbuild

package app

import (
	"encoding/json"
	"log/slog"
	"os"

	"github.com/waypointmu/waypointmu-client/internal/online"
	"github.com/waypointmu/waypointmu-client/internal/secrets"
)

// onlineSetup: a development build may be pointed at a local web stack with WPMU_ONLINE, a JSON
// file {"site","play","rest","auth","relay","apikey"}; plain http and ws are fine on this computer.
// Nothing then reaches the keychain (newSecrets, devsecrets_dev.go). "relay" (used
// instead of the one the database would pick) and "apikey" (sent with the calls to auth and rest)
// are optional. What is left out, no WPMU_ONLINE, or a file that cannot be read, goes nowhere rather
// than to the live service.
func onlineSetup(sec secrets.Store) (online.Config, secrets.Store) {
	at := os.Getenv("WPMU_ONLINE")
	const nowhere = "http://127.0.0.1:1"
	dead := online.Config{Site: nowhere, Play: nowhere, Rest: nowhere, Auth: nowhere}
	c := dead
	raw, err := os.ReadFile(at)
	if err == nil {
		err = json.Unmarshal(raw, &c)
	}
	if err != nil {
		slog.Error("WPMU_ONLINE", "err", err)
		c = dead
	}
	return c, sec
}
