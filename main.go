// SPDX-License-Identifier: GPL-3.0-or-later

// The WaypointMU Client: the desktop window (Wails v2 + React) on the waypointmu engine. It
// replaces squatClient; the terminal client is wpmu. See README.md.
package main

import (
	"embed"
	"log/slog"
	"os"
	"runtime"
	"runtime/debug"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/mac"

	"github.com/itsnotyoutoday/waypointmu-client/internal/config"
)

// The front end is built into frontend/dist (make build); a committed placeholder keeps this
// embed valid before the first build.
//
//go:embed all:frontend/dist
var assets embed.FS

// The build stamp, set by the Makefile with -ldflags.
var (
	buildCommit = "unknown"
	buildTime   = "unknown"
	version     = "dev"
)

// The window icon on Linux (Windows and macOS take theirs from the executable and the bundle).
//
//go:embed build/appicon.png
var appIcon []byte

const (
	appName = "WaypointMU"
	// bg matches --bg in frontend/src/styles/app.css (no white flash on start).
	bgR, bgG, bgB = 20, 22, 26
)

// engineVersion is the waypointmu module version this binary was built with.
func engineVersion() string {
	if bi, ok := debug.ReadBuildInfo(); ok {
		for _, d := range bi.Deps {
			if d.Path == "github.com/itsnotyoutoday/waypointmu" {
				if d.Replace != nil {
					return d.Version + " (replaced)"
				}
				return d.Version
			}
		}
	}
	return ""
}

func main() {
	if h, ok := parseHelpArgs(os.Args[1:]); ok {
		runHelpWindow(h) // the help window's own process (helpwin.go)
		return
	}
	a := NewApp()
	width, height := 1100, 720
	if dir, err := configDir(); err == nil {
		if st, err := config.Open(dir); err == nil {
			if w := st.Window(); w.Valid && w.Width >= 700 && w.Height >= 420 {
				width, height = w.Width, w.Height
			}
		}
	}
	err := wails.Run(&options.App{
		Title:            appName,
		Width:            width,
		Height:           height,
		MinWidth:         700,
		MinHeight:        420,
		BackgroundColour: &options.RGBA{R: bgR, G: bgG, B: bgB, A: 255},
		AssetServer:      &assetserver.Options{Assets: assets},
		Menu:             buildMenu(a),
		OnStartup:        a.startup,
		OnDomReady:       a.domReady,
		OnBeforeClose:    a.beforeClose,
		OnShutdown:       a.shutdown,
		Bind:             []any{a},
		Frameless:        false,
		Linux:            &linux.Options{Icon: appIcon, ProgramName: "waypointmu-client"},
		Mac: &mac.Options{
			TitleBar:             mac.TitleBarHiddenInset(),
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
		},
	})
	if err != nil {
		slog.Error("wails", "err", err, "os", runtime.GOOS)
		os.Exit(1)
	}
}
