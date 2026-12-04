// SPDX-License-Identifier: GPL-3.0-or-later

package main

// debugger.go: DevTools as a client of the debug protocol (waypointmu
// docs/design/24-execution-contexts.md, sections 3 and 5). The page sends protocol commands with
// DebugSend(target, json): target "" is this window's own engine, a squatter id an attached engine
// (over its ext.head link, feature devtools). Answers and events come back as the "debug" event,
// {target, msg}. internal/debugroute does the routing and the renaming of a host's world names.

import (
	"sync"

	"github.com/itsnotyoutoday/waypointmu/debug"

	"github.com/itsnotyoutoday/waypointmu-client/internal/debugroute"
)

type debugState struct {
	once sync.Once
	r    *debugroute.Router
	mu   sync.Mutex
	main *debugroute.View // the docked panel's view
}

// debugRouter is the window's router, made on first use.
func (a *App) debugRouter() *debugroute.Router {
	a.dbg.once.Do(func() {
		a.dbg.r = debugroute.New(
			func(name string, send func(debug.Message)) (*debug.Session, error) {
				e, err := a.engine()
				if err != nil {
					return nil, err
				}
				return e.DebugConnect(name, send)
			},
			func() debugroute.Remote {
				if s, err := a.attachSvc(); err == nil {
					return s
				}
				return nil
			})
	})
	return a.dbg.r
}

// DebugSend sends one debug protocol command (JSON) from the docked DevTools to target ("" = this
// window's engine, else a squatter id). It returns at once; the answer is a "debug" event.
func (a *App) DebugSend(target, raw string) {
	a.dbg.mu.Lock()
	v := a.dbg.main
	if v == nil {
		v = a.debugRouter().View("WaypointMU Client", func(o debugroute.Out) { a.emit("debug", o) })
		a.dbg.main = v
	}
	a.dbg.mu.Unlock()
	v.Send(target, []byte(raw))
}

// debugFromRemote is the attach service's OnDevtools.
func (a *App) debugFromRemote(squatter string, m debug.Message) {
	a.debugRouter().FromRemote(squatter, m)
}

// debugLinkDown is the attach service's OnLinkDown.
func (a *App) debugLinkDown(squatter string) { a.debugRouter().LinkLost(squatter) }

func (a *App) closeDebug() {
	a.dbg.mu.Lock()
	v := a.dbg.main
	a.dbg.main = nil
	a.dbg.mu.Unlock()
	if v != nil {
		v.Close()
	}
}
