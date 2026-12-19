// SPDX-License-Identifier: GPL-3.0-or-later

package platform

import (
	"os"
	"strings"
	"testing"
)

// TestFramePolicy keeps what Windows relies on to stop a package's screen navigating (frameguard_windows.go:
// WebView2 is not hooked, so the page's own policy is the only guard) and what every platform relies on
// to keep the frame apart from the app (waypointmu docs/adr/0006).
func TestFramePolicy(t *testing.T) {
	idx, err := os.ReadFile("../../../waypointmu-ui-desktop/index.html")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(idx), `http-equiv="Content-Security-Policy" content="frame-src 'none'"`) {
		t.Error("frontend/index.html must carry the policy frame-src 'none'")
	}
	fr, err := os.ReadFile("../../../waypointmu-ui-common/src/screens/frame.ts")
	if err != nil {
		t.Fatal(err)
	}
	src := string(fr)
	for _, bad := range []string{"allow-same-origin", "allow-top-navigation", "allow-popups", "allow-modals", "allow-downloads"} {
		if strings.Contains(sandboxLine(src), bad) {
			t.Errorf("the frame sandbox must not include %s", bad)
		}
	}
	for _, need := range []string{"frame-src 'none'", "form-action 'none'", "connect-src 'none'", "base-uri 'none'"} {
		if !strings.Contains(src, need) {
			t.Errorf("the frame policy must include %s", need)
		}
	}
}

func sandboxLine(src string) string {
	for _, l := range strings.Split(src, "\n") {
		if strings.HasPrefix(l, "export const FRAME_SANDBOX") {
			return l
		}
	}
	return ""
}
