// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"slices"
	"testing"

	"github.com/waypointmu/waypointmu-client/internal/attach"
)

func TestRemoteDialogsIncludeTheManagers(t *testing.T) {
	for _, n := range []string{"widget-manager", "file-manager", "packages", "worlds"} {
		if !slices.Contains(remoteDialogs, n) {
			t.Errorf("open_dialog cannot open %s", n)
		}
	}
}

func TestControlInfoSaysWhoControls(t *testing.T) {
	mine := controlInfo("@relay/s1", attach.ControlView{Supported: true, Who: attach.WhoYou, CanRelease: true})
	if !mine.Mine || !mine.CanRelease || mine.World != "@relay/s1" {
		t.Fatalf("%+v", mine)
	}
	other := controlInfo("@relay/s1", attach.ControlView{Supported: true, Who: attach.WhoClient, CanTake: true})
	if other.Mine || !other.CanTake {
		t.Fatalf("%+v", other)
	}
}
