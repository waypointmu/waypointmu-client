// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"context"
	"sync"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"github.com/waypointmu/waypointmu-client/internal/wpmulink"
)

// wpmu:// links (internal/wpmulink). The system hands a link to this process; it waits here until
// the page takes it and asks the player. Nothing happens to a link without that answer.

// WpmuLink is a link waiting for the page: what it names, or why it cannot be opened.
type WpmuLink struct {
	wpmulink.Link
	Error string `json:"error,omitempty"`
}

// pendingLink holds the newest link not yet taken: one question at a time.
var pendingLink struct {
	sync.Mutex
	link *WpmuLink
}

// OpenLink takes a link from the system: a click on macOS, the command line elsewhere. It may be
// called before the window exists. An empty raw only brings the window forward.
func (a *App) OpenLink(raw string) {
	if raw != "" {
		l, err := wpmulink.Parse(raw)
		w := &WpmuLink{Link: l}
		if err != nil {
			w.Error = err.Error()
		}
		pendingLink.Lock()
		pendingLink.link = w
		pendingLink.Unlock()
	}
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx != nil {
		wailsruntime.WindowUnminimise(ctx)
		wailsruntime.WindowShow(ctx)
		a.emit("wpmulink", nil)
	}
}

// TakeWpmuLink is the waiting link, once; nil when there is none.
func (a *App) TakeWpmuLink() *WpmuLink {
	a.waitStarted()
	pendingLink.Lock()
	defer pendingLink.Unlock()
	l := pendingLink.link
	pendingLink.link = nil
	return l
}

// WpmuLinkGame is the catalog id of the game a world link names.
func (a *App) WpmuLinkGame(slug string) (string, error) {
	c, _, err := a.onlineSvc()
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), onlineTimeout)
	defer cancel()
	return c.GameID(ctx, slug)
}
