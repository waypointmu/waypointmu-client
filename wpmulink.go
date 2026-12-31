// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"os"

	"github.com/wailsapp/wails/v2/pkg/options"

	"github.com/waypointmu/waypointmu-client/internal/app"
	"github.com/waypointmu/waypointmu-client/internal/wpmulink"
)

// linkArgs is the link this process was started to open, "" without one. A link's command line is
// cut down to the link alone, so that nothing a link smuggled onto it is read as an option.
func linkArgs() string {
	link, ok := wpmulink.FromArgs(os.Args[1:])
	if !ok {
		return ""
	}
	os.Args = os.Args[:1]
	if link != "" {
		os.Args = append(os.Args, wpmulink.Flag, link) // what a running client is sent
	}
	return link
}

// linkOptions is how the window receives links.
func linkOptions(a *app.App, o *options.App, link string) {
	if o.Mac != nil {
		o.Mac.OnUrlOpen = a.OpenLink
	}
	o.SingleInstanceLock = instanceLock(link, func(d options.SecondInstanceData) {
		next, _ := wpmulink.FromArgs(d.Args)
		a.OpenLink(next)
	})
	if app.RegistersLinks() {
		registerScheme()
	}
	if link != "" {
		a.OpenLink(link)
	}
}
