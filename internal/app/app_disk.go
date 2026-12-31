// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"encoding/json"
	"log/slog"
	"path/filepath"
	"sync"

	"github.com/waypointmu/waypointmu-client/internal/diskbridge"
	"github.com/waypointmu/waypointmu-client/internal/gmppsvc"
)

// The File Manager's backend (capability diskFiles; projectFolder and revealFile are served by the
// same calls: granting a folder through the native panel, showing a file in Finder/Explorer).
//
// The page makes every call through one binding, window.go.main.App.DiskCall(method, params), whose
// methods and JSON shapes are documented in internal/diskbridge (contract.go) and, for the compiled-in
// gmpp library, internal/gmppsvc. Change events come as the Wails event "disk:change".
//
// Threading: Wails runs each bound call on its own goroutine, never on the window's UI thread, so a
// slow call (opening a big project, a file panel) only holds its own goroutine; the page sees a Promise.

// DiskEventChange is the Wails event that carries diskbridge.Change.
const DiskEventChange = "disk:change"

// diskHost builds the bridge on first use (it needs the settings folder, which exists after startup).
type diskHost struct {
	mu   sync.Mutex
	disp *diskbridge.Dispatcher
	br   *diskbridge.Bridge
	err  error
}

func (a *App) diskDispatcher() (*diskbridge.Dispatcher, error) {
	a.disk.mu.Lock()
	defer a.disk.mu.Unlock()
	if a.disk.disp != nil || a.disk.err != nil {
		return a.disk.disp, a.disk.err
	}
	cfg, err := a.config()
	if err != nil {
		return nil, err // not cached: the engine may still be starting
	}
	roots, err := diskbridge.OpenRoots(cfg.Dir())
	if err != nil {
		a.disk.err = err
		return nil, err
	}
	br := diskbridge.New(diskbridge.Options{
		Roots:   roots,
		DataDir: cfg.Dir(),
		Emit: func(c diskbridge.Change) {
			a.mu.RLock()
			ctx := a.ctx
			a.mu.RUnlock()
			if ctx != nil {
				eventsEmit(ctx, DiskEventChange, c)
			}
		},
		Reveal: func(abs string, selectFile bool) error { return startShell(abs, selectFile) },
		// the app's own trash (for systems with no usable system Trash, and as the fallback of "auto")
		TrashDir: filepath.Join(cfg.Dir(), "trash"),
	})
	d := diskbridge.NewDispatcher()
	d.OnPanic = func(method string, v any, stack []byte) {
		slog.Error("disk bridge call panicked", "method", method, "panic", v, "stack", string(stack))
	}
	br.Register(d, func() (string, error) {
		// granting happens only here, after the player chose a folder in the native panel
		return a.PickFolder("Choose a folder to open in the File Manager", "~")
	})
	gs := gmppsvc.New(br)
	a.enableGmppLive(gs)
	// derived data (the last check of a project against a game): outside the project, disposable
	gs.SetCacheDir(filepath.Join(cfg.Dir(), "cache"))
	gs.Register(d)
	a.disk.br, a.disk.disp = br, d
	return d, nil
}

// DiskCall runs one File Manager call (see internal/diskbridge/contract.go). It never returns a Go
// error: failures are in the reply as {ok:false, error:{code, message, path}}.
func (a *App) DiskCall(method string, params json.RawMessage) diskbridge.Reply {
	d, err := a.diskDispatcher()
	if err != nil {
		return diskbridge.Reply{Error: diskbridge.AsError(err)}
	}
	return d.CallAs(fileManagerCaller, method, params)
}

// fileManagerCaller is who the bound DiskCall is: the app's own File Manager window, which runs on
// the player's own computer, so the operating system's permissions are the limit (ModeOS). The
// policy is chosen here, by the host; no parameter of the page's call can change it.
var fileManagerCaller = diskbridge.Caller{ID: "filemanager", Policy: diskbridge.FileManagerPolicy()}

// packageDiskCaller is the HOOK for a package's file calls (wpmu.fs / dialog:files with manifest
// permissions). The call path does not carry a caller identity today: Wails binds only to the app's
// own window, and a package's wpmu.fs runs inside the engine (waypointmu lang/js), not through
// DiskCall. When a package gets to this backend, its host code (which knows the package and what the
// player allowed) must call diskDispatcher().CallAs(packageDiskCaller(...), ...). The grants are the
// shell grants clirun.FilesRoot reads: "fs:read:<dir>", "fs:write:<dir>".
func packageDiskCaller(pkg, cwd string, grants []string) diskbridge.Caller {
	return diskbridge.Caller{ID: "pkg:" + pkg, Policy: diskbridge.PolicyFromGrants(cwd, grants)}
}

// DiskCapabilities lists the capabilities this app declares for the File Manager.
func (a *App) DiskCapabilities() []string {
	return []string{diskbridge.CapDiskFiles, diskbridge.CapProjectFolder, diskbridge.CapRevealFile}
}
