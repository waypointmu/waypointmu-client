//go:build linux

// SPDX-License-Identifier: GPL-3.0-or-later

package main

import "github.com/waypointmu/waypointmu-client/internal/frameguard"

// screenIsolation reports that the web view takes nothing from a frame inside the page, so a
// package's screen may be shown (internal/frameguard; waypointmu docs/adr/0006).
func screenIsolation() bool { return frameguard.Ready() }
