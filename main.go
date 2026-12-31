// SPDX-License-Identifier: GPL-3.0-or-later

// The WaypointMU Client: the desktop window (Wails v2 + React) on the waypointmu engine. The
// terminal client is wpmu. See README.md.
package main

import (
	"embed"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	"github.com/waypointmu/waypointmu/remotecontrol"
	"github.com/waypointmu/waypointmu/ui/mud3d"

	"github.com/waypointmu/waypointmu-client/internal/app"
	"github.com/waypointmu/waypointmu-client/internal/platform"

	"github.com/waypointmu/waypointmu/app/config"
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

func main() {
	app.DevDefaults() // first: a development build must not reach the player's folders or live services
	app.Stamp(app.Build{Version: version, Commit: buildCommit, Time: buildTime, Source: buildSource, EngineSource: engineSource}, assets, appIcon)
	app.BindWrap = bound
	// a wpmu:// link (wpmulink.go), before anything else reads the command line
	link := linkArgs()
	if code, ok := app.RunChild(os.Args[1:]); ok { // the preview host, the remote bridge, a pop-out window
		os.Exit(code)
	}
	// --remote-inspect, --remote-act, --remote-port (remotecontrol.go); other arguments are left
	remoteOpts, _, rerr := remotecontrol.ParseArgs(os.Args[1:])
	if rerr != nil {
		slog.Error("remote control stays off", "err", rerr)
		remoteOpts = remotecontrol.Options{}
	}
	a := app.NewApp()
	width, height := 1100, 720
	tbSetting, theme, themesDir := "", "", ""
	if dir, err := app.ConfigDir(); err == nil {
		if st, err := config.Open(dir); err == nil {
			if w := st.Window(); w.Valid && !app.ResetWindowRequested(os.Args[1:]) && w.Width >= 700 && w.Height >= 420 {
				width, height = w.Width, w.Height
			}
			tbSetting, theme = st.Settings().TitleBar, st.Settings().Theme
			if themesDir = config.ExpandPath(st.Settings().ThemesDir); themesDir == "" {
				themesDir = filepath.Join(st.Dir(), "themes")
			}
		}
	}
	// the title bar is chosen when the window is made (titlebar.go); its colours follow the theme later
	platform.ActiveTitleBar = platform.EffectiveTitleBar(tbSetting, runtime.GOOS, platform.WindowsBuildNumber())
	tbColours := platform.StartTitleBarColours(themesDir, theme)
	bg := options.RGBA{R: app.BackgroundR, G: app.BackgroundG, B: app.BackgroundB, A: 255}
	if r, g, b, ok := platform.RGBOf(tbColours.Caption); ok && platform.ActiveTitleBar != platform.TitleBarSystem {
		bg = options.RGBA{R: r, G: g, B: b, A: 255}
	}
	// cloud features (the data layer's stored history) are hidden and inert until the cloud services
	// exist: nothing is bound to the page and no data layer is read unless asked for explicitly
	binds := []any{app.Bound(a)}
	if app.CloudFeaturesRequested() {
		app.EnableCloudHistory(a, true)
		binds = append(binds, app.BoundCloud(a))
	}
	life := app.LifecycleOf(a, remoteOpts)
	opts := &options.App{
		Title:            app.Name,
		Width:            width,
		Height:           height,
		MinWidth:         700,
		MinHeight:        420,
		BackgroundColour: &bg,
		AssetServer:      &assetserver.Options{Assets: assets, Middleware: app.ModelPictures(mud3d.Shared.Request)},
		Menu:             app.BuildMenu(a),
		OnStartup:        life.Startup,
		OnDomReady:       life.DomReady,
		OnBeforeClose:    life.BeforeClose,
		OnShutdown:       life.Shutdown,
		Bind:             binds,
		Frameless:        platform.ActiveTitleBar == platform.TitleBarIntegrated && runtime.GOOS != "darwin",
		Linux:            &linux.Options{Icon: appIcon, ProgramName: "waypointmu-client"},
		Windows: &windows.Options{
			Theme: platform.WindowsTheme(platform.ActiveTitleBar, tbColours),
			// the class the frame code finds the window by is Wails' own; the page draws the caption
			// buttons in integrated mode, with the native frame's edges, shadow and snapping kept
			DisableFramelessWindowDecorations: false,
		},
		Mac: &mac.Options{
			TitleBar:             platform.MacTitleBar(platform.ActiveTitleBar),
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
		},
	}
	linkOptions(a, opts, link)
	err := wails.Run(opts)
	if err != nil {
		slog.Error("wails", "err", err, "os", runtime.GOOS)
		os.Exit(1)
	}
}
