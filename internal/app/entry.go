// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"context"
	"io/fs"
	"runtime/debug"

	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/waypointmu/waypointmu/remotecontrol"
)

// This file is what package main (the Wails entry in the repository root) uses: the build stamp
// and embedded files it hands over, and the pieces of the window it builds from here.

// Name is the application's name.
const Name = appName

// The window's background before the page paints (it matches --bg in the page's app.css: no white flash on start).
const (
	BackgroundR, BackgroundG, BackgroundB = bgR, bgG, bgB
)

// Build is the stamp the Makefile sets with -ldflags into package main.
type Build struct {
	Version      string
	Commit       string
	Time         string
	Source       string // "main:abc1234*"
	EngineSource string // the same of a local engine checkout
}

// Stamp records the build stamp, the embedded front end (the dist folder, rooted at frontend/dist's
// parent) and the window icon; main calls it first.
func Stamp(b Build, frontend fs.FS, icon []byte) {
	version, buildCommit, buildTime = b.Version, b.Commit, b.Time
	buildSource, engineSource = b.Source, b.EngineSource
	assets, appIcon = frontend, icon
}

// BindWrap turns a value this package would bind to the window into the type main binds. Wails names
// a binding after the Go package and type (window.go.main.App), so main wraps each of ours in
// its own type of the same name (bind.go); nil binds the value itself.
var BindWrap func(any) any

// Bound is what the window binds for v (*App, *HelpApp, *PanelApp or *DevToolsApp).
func Bound(v any) any {
	if BindWrap != nil {
		return BindWrap(v)
	}
	return v
}

// Lifecycle is the window's hooks, in the form the Wails options take.
type Lifecycle struct {
	Startup     func(context.Context)
	DomReady    func(context.Context)
	BeforeClose func(context.Context) bool
	Shutdown    func(context.Context)
}

// LifecycleOf is the main window's hooks for a; the remote control starts with the window.
func LifecycleOf(a *App, remote remotecontrol.Options) Lifecycle {
	return Lifecycle{
		Startup: func(ctx context.Context) {
			a.startup(ctx)
			a.startRemote(remote)
		},
		DomReady:    a.domReady,
		BeforeClose: a.beforeClose,
		Shutdown:    a.shutdown,
	}
}

// BuildMenu is the native application menu (menu.go).
func BuildMenu(a *App) *menu.Menu { return buildMenu(a) }

// ConfigDir is the data folder shared with wpmu.
func ConfigDir() (string, error) { return configDir() }

// ModelPictures is the asset-server middleware answering requests for 3D model pictures (mud3d.go).
var ModelPictures = modelPictures

// RunChild runs the processes that are not the main window: the preview host, the remote-control
// bridge and the pop-out windows (Developer Tools, a panel, Help). ok is false for the main window.
func RunChild(args []string) (code int, ok bool) {
	if isPreviewHost(args) { // no window: the client served to an editor's preview (previewhost.go)
		return runPreviewHost(), true
	}
	if len(args) > 0 && args[0] == "--remote-bridge" { // what Claude Code starts: no window
		return remotecontrol.BridgeMain(remoteSocket()), true
	}
	if d, ok := parseDevtoolsArgs(args); ok {
		runDevtoolsWindow(d) // the popped-out Developer Tools window's own process (devtoolswin.go)
		return 0, true
	}
	if p, ok := parsePanelArgs(args); ok {
		runPanelWindow(p) // a world's panel popped out into its own window (panelwin.go)
		return 0, true
	}
	if h, ok := parseHelpArgs(args); ok {
		runHelpWindow(h) // the help window's own process (helpwin.go)
		return 0, true
	}
	return 0, false
}

var (
	buildCommit  = "unknown"
	buildTime    = "unknown"
	version      = "dev"
	buildSource  = ""
	engineSource = ""
	assets       fs.FS
	appIcon      []byte
)

// engineVersion is the waypointmu module version this binary was built with.
func engineVersion() string {
	if bi, ok := debug.ReadBuildInfo(); ok {
		for _, d := range bi.Deps {
			if d.Path == "github.com/waypointmu/waypointmu" {
				if d.Replace != nil {
					return d.Version + " (replaced)"
				}
				return d.Version
			}
		}
	}
	return ""
}

const (
	appName       = "WaypointMU"
	bgR, bgG, bgB = 20, 22, 26
)
