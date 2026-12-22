// SPDX-License-Identifier: GPL-3.0-or-later

package main

import "github.com/waypointmu/waypointmu-client/internal/app"

// Wails names a binding after the Go package and type it is made from, and the page calls
// window.go.main.App.* (and HelpApp, PanelApp, DevToolsApp). The windows' code lives in
// internal/app, so each of its types is bound through a type of the same name here that embeds
// it: the methods are promoted, the page's names stay what they were and no binding changes.
type (
	App         struct{ *app.App }
	HelpApp     struct{ *app.HelpApp }
	PanelApp    struct{ *app.PanelApp }
	DevToolsApp struct{ *app.DevToolsApp }
	// CloudHistory is bound only when cloud features are on (app.BoundCloud); window.go.main.CloudHistory
	CloudHistory struct{ *app.CloudHistory }
)

// bound is app.BindWrap.
func bound(v any) any {
	switch x := v.(type) {
	case *app.App:
		return &App{x}
	case *app.HelpApp:
		return &HelpApp{x}
	case *app.PanelApp:
		return &PanelApp{x}
	case *app.DevToolsApp:
		return &DevToolsApp{x}
	case *app.CloudHistory:
		return &CloudHistory{x}
	}
	return v
}
