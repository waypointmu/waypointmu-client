// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"context"
	"github.com/waypointmu/waypointmu-client/internal/platform"
	"runtime"
	"sync"

	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/menu/keys"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// childMenu is the native menu of a child window's process (help, DevTools, a panel) on macOS: the
// application menu with Close Window (Cmd-W), and the Window menu the window list goes in
// (winlist.go). The process is an accessory app (no Dock icon), which macOS gives no menu bar of
// its own: while its window is in front the menu bar stays the app's that was active before (the
// main window's, as a rule, which has the same list). Its key equivalents work all the same.
func childMenu(ctxOf func() context.Context) *menu.Menu {
	if runtime.GOOS != "darwin" {
		return nil
	}
	m := menu.NewMenu()
	app := m.AddSubmenu(appName)
	app.AddText("Close Window", keys.CmdOrCtrl("w"), func(*menu.CallbackData) {
		if ctx := ctxOf(); ctx != nil {
			go wailsruntime.Quit(ctx)
		}
	})
	m.Append(menu.WindowMenu())
	return m
}

// frontChild brings a child process's window to the front (the window list's raise).
func frontChild(ctx context.Context) {
	wailsruntime.WindowUnminimise(ctx)
	wailsruntime.WindowShow(ctx)
	platform.ActivateProcess()
}

// ctxGetter reads a context set under mu.
func ctxGetter(mu *sync.Mutex, ctx *context.Context) func() context.Context {
	return func() context.Context {
		mu.Lock()
		defer mu.Unlock()
		return *ctx
	}
}
