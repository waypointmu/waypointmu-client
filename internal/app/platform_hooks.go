// SPDX-License-Identifier: GPL-3.0-or-later

package app

import "github.com/waypointmu/waypointmu-client/internal/platform"

// titleBarColours are the colours a themed frame takes from a theme (platform/titlebar.go).
type titleBarColours = platform.TitleBarColours

// The native layers (internal/platform) call back into the app through these hooks.
func init() {
	platform.OnNotifyClicked = clickedNotification
	platform.OnWindowCycle = func(dir int) {
		if h := currentWinHandler(); h != nil {
			h.cycleWindow(dir)
		}
	}
	platform.OnWindowChoose = chooseWindowItem
}
