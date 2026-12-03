// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"errors"
	"os"
	"strings"
)

// The OS part of squatClient's diagnostics-log contract (app_dlog.go). The rest of that contract
// (logging, the redacted zip, the issue form) comes with the diagnostics log itself; until then
// the page reports the log as unavailable and hides its menu entries.

// diagLogAvailable says whether this build has the diagnostics log (squatClient: DIAG_MODE other
// than "off"). Not yet, so the native Help menu leaves out "Send Diagnostics Log...", as the
// in-window menu does while the page reports the log unavailable.
const diagLogAvailable = false

// DiagLogReveal shows a saved diagnostics zip in Finder (selected), Explorer (selected) or the
// freedesktop file manager (its folder).
func (a *App) DiagLogReveal(path string) error {
	if !strings.HasSuffix(strings.ToLower(path), ".zip") {
		return errors.New("not a diagnostics zip")
	}
	if st, err := os.Stat(path); err != nil || st.IsDir() {
		return errors.New("the diagnostics zip is no longer there")
	}
	return startShell(path, true)
}
