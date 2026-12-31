// SPDX-License-Identifier: GPL-3.0-or-later

package main

import "github.com/wailsapp/wails/v2/pkg/options"

// macOS sends a link to the running app itself (Mac.OnUrlOpen) and registers the scheme from the
// bundle's Info.plist (wails.json info.protocols).
func instanceLock(string, func(options.SecondInstanceData)) *options.SingleInstanceLock { return nil }

func registerScheme() {}
