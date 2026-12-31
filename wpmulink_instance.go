// SPDX-License-Identifier: GPL-3.0-or-later

//go:build windows || linux

package main

import (
	"crypto/sha256"
	"encoding/hex"

	"github.com/wailsapp/wails/v2/pkg/options"

	"github.com/waypointmu/waypointmu-client/internal/app"
)

// instanceLock hands a link to the client already running on the same data folder. A start without
// a link is left alone when such a client runs: a second window opens, as before.
func instanceLock(link string, second func(options.SecondInstanceData)) *options.SingleInstanceLock {
	dir, err := app.ConfigDir()
	if err != nil {
		return nil
	}
	sum := sha256.Sum256([]byte(dir))
	id := "waypointmu" + hex.EncodeToString(sum[:8])
	if link == "" && instanceRunning(id) {
		return nil
	}
	return &options.SingleInstanceLock{UniqueId: id, OnSecondInstanceLaunch: second}
}
