// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !darwin

package platform

import (
	"context"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// ShowQuietly puts this process's hidden window back.
func ShowQuietly(ctx context.Context) { wailsruntime.WindowShow(ctx) }
