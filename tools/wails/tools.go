//go:build tools

// Package wails pins the Wails CLI the Makefile builds: v2.10.2, compiled with this Go and a current
// golang.org/x/tools (a CLI built with an older Go cannot load Go 1.27 packages and fails with
// "package ... without types").
package wails

import _ "github.com/wailsapp/wails/v2/cmd/wails"
