// SPDX-License-Identifier: GPL-3.0-or-later

// The WaypointMU Client: the desktop window (Wails v2 + React) on the waypointmu engine. It
// replaces squatClient; the terminal client is wpmu. See README.md.
package main

import (
	"context"
	"embed"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	"github.com/waypointmu/waypointmu/remotecontrol"
	"github.com/waypointmu/waypointmu/ui/mud3d"

	"github.com/waypointmu/waypointmu-client/internal/config"
)

// The front end is built into frontend/dist (make build); a committed placeholder keeps this
// embed valid before the first build.
//
//go:embed all:frontend/dist
var assets embed.FS

// The build stamp, set by the Makefile with -ldflags.
var (
	buildCommit  = "unknown"
	buildTime    = "unknown"
	version      = "dev"
	buildSource  = "" // "main:abc1234*"
	engineSource = "" // the same of a local engine checkout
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

func main() {
	if isPreviewHost(os.Args[1:]) { // no window: the client served to an editor's preview (previewhost.go)
		os.Exit(runPreviewHost())
	}
	if len(os.Args) > 1 && os.Args[1] == "--remote-bridge" { // what Claude Code starts: no window
		os.Exit(remotecontrol.BridgeMain(remoteSocket()))
	}
	if d, ok := parseDevtoolsArgs(os.Args[1:]); ok {
		runDevtoolsWindow(d) // the popped-out Developer Tools window's own process (devtoolswin.go)
		return
	}
	if p, ok := parsePanelArgs(os.Args[1:]); ok {
		runPanelWindow(p) // a world's panel popped out into its own window (panelwin.go)
		return
	}
	if h, ok := parseHelpArgs(os.Args[1:]); ok {
		runHelpWindow(h) // the help window's own process (helpwin.go)
		return
	}
	// --remote-inspect, --remote-act, --remote-port (remotecontrol.go); other arguments are left
	remoteOpts, _, rerr := remotecontrol.ParseArgs(os.Args[1:])
	if rerr != nil {
		slog.Error("remote control stays off", "err", rerr)
		remoteOpts = remotecontrol.Options{}
	}
	a := NewApp()
	width, height := 1100, 720
	tbSetting, theme, themesDir := "", "", ""
	if dir, err := configDir(); err == nil {
		if st, err := config.Open(dir); err == nil {
			if w := st.Window(); w.Valid && w.Width >= 700 && w.Height >= 420 {
				width, height = w.Width, w.Height
			}
			tbSetting, theme = st.Settings().TitleBar, st.Settings().Theme
			if themesDir = config.ExpandPath(st.Settings().ThemesDir); themesDir == "" {
				themesDir = filepath.Join(st.Dir(), "themes")
			}
		}
	}
	// the title bar is chosen when the window is made (titlebar.go); its colours follow the theme later
	activeTitleBar = effectiveTitleBar(tbSetting, runtime.GOOS, windowsBuildNumber())
	tbColours := startTitleBarColours(themesDir, theme)
	bg := options.RGBA{R: bgR, G: bgG, B: bgB, A: 255}
	if r, g, b, ok := rgbOf(tbColours.Caption); ok && activeTitleBar != titleBarSystem {
		bg = options.RGBA{R: r, G: g, B: b, A: 255}
	}
	err := wails.Run(&options.App{
		Title:            appName,
		Width:            width,
		Height:           height,
		MinWidth:         700,
		MinHeight:        420,
		BackgroundColour: &bg,
		AssetServer:      &assetserver.Options{Assets: assets, Middleware: modelPictures(mud3d.Shared.Request)},
		Menu:             buildMenu(a),
		OnStartup: func(ctx context.Context) {
			a.startup(ctx)
			a.startRemote(remoteOpts)
		},
		OnDomReady:    a.domReady,
		OnBeforeClose: a.beforeClose,
		OnShutdown:    a.shutdown,
		Bind:          []any{a},
		Frameless:     activeTitleBar == titleBarIntegrated && runtime.GOOS != "darwin",
		Linux:         &linux.Options{Icon: appIcon, ProgramName: "waypointmu-client"},
		Windows: &windows.Options{
			Theme: windowsTheme(activeTitleBar, tbColours),
			// the class the frame code finds the window by is Wails' own; the page draws the caption
			// buttons in integrated mode, with the native frame's edges, shadow and snapping kept
			DisableFramelessWindowDecorations: false,
		},
		Mac: &mac.Options{
			TitleBar:             macTitleBar(activeTitleBar),
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
		},
	})
	if err != nil {
		slog.Error("wails", "err", err, "os", runtime.GOOS)
		os.Exit(1)
	}
}
