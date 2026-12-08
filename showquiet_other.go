// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !darwin

package main

import (
	"context"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// showQuietly puts this process's hidden window back.
func showQuietly(ctx context.Context) { wailsruntime.WindowShow(ctx) }
