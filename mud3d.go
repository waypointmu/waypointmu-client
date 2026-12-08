// SPDX-License-Identifier: GPL-3.0-or-later

package main

// mud3d.go: the pictures of 3D ships (experimental; waypointmu ui/mud3d). The window asks for
// "mud3d/<name>" and the engine's process draws it, on the request's own goroutine. A popped-out
// panel is another process with no engine: it asks the main window over its socket (panelwin.go).

import (
	"net/http"
	"strings"

	"github.com/wailsapp/wails/v2/pkg/options/assetserver"

	"github.com/waypointmu/waypointmu/ui/mud3d"
)

// modelPictures answers requests for pictures with draw, ahead of the app's own files.
func modelPictures(draw func(name string) ([]byte, error)) assetserver.Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, mud3d.Prefix) {
				mud3d.Serve(w, r, draw)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
