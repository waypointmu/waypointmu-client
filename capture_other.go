// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !darwin && !windows

package main

import "errors"

// errCaptureUnsupported: WebKitGTK's snapshot call has to run on the GTK thread Wails owns, which
// this build does not reach yet (waypointmu docs/design/20-bug-reports.md).
var errCaptureUnsupported = errors.New("screenshots of the window are not available on this system yet")

func captureWindowPNG() ([]byte, error) { return nil, errCaptureUnsupported }
