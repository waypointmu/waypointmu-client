//go:build linux

// SPDX-License-Identifier: GPL-3.0-or-later

package platform

import "github.com/waypointmu/waypointmu-client/internal/frameguard"

// ScreenIsolation reports that the web view takes nothing from a frame inside the page, so a
// package's screen may be shown (internal/frameguard; waypointmu docs/adr/0006).
func ScreenIsolation() bool { return frameguard.Ready() }
