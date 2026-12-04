// SPDX-License-Identifier: GPL-3.0-or-later

package main

// devtools.go: the Developer Tools panel (waypointmu docs/design/17-devtools.md) in the main window:
// its bound methods and the "devtools" event that carries the engine hub's messages. The pop-out
// window (devtoolswin.go) serves the same methods to its own page over a socket.

import (
	"os"
	"path/filepath"
	"sync"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/itsnotyoutoday/waypointmu/devtools"
)

// devtoolsView is the main window's attachment to the hub: messages batched every 50 ms into one
// "devtools" event (a busy game sends hundreds of frames a second).
type devtoolsView struct {
	mu      sync.Mutex
	detach  func()
	pending []devtools.Msg
	timer   *time.Timer
	pop     *devtoolsPop // the pop-out window's process, when DevTools is popped out
}

// DevToolsAttach starts (or keeps) the stream of DevTools messages to this window and returns what
// the hub holds now.
//
// Only this window's own engine reports here: a world attached from another engine (a `wpmu
// --headless`, internal/attach) has its connection and its scripts on that engine, and its traffic
// is not in this hub (remote DevTools over ext.head is a later phase of 17-devtools.md). The panel
// says so for such a world instead of showing empty panes.
func (a *App) DevToolsAttach() (devtools.Snapshot, error) {
	e, err := a.engine()
	if err != nil {
		return devtools.Snapshot{}, err
	}
	h := e.DevTools()
	a.dtAttach(h, func(batch []devtools.Msg) { a.emit("devtools", batch) })
	return dtSnapshot(h), nil
}

// dtSnapshot is the hub's snapshot as a view shows it: Recording is the "Record always" setting
// (the hub's own field says whether it records now, which is always true while a view is attached,
// so the checkbox showed ticked whatever the setting was).
func dtSnapshot(h *devtools.Hub) devtools.Snapshot {
	s := h.Snapshot("")
	s.Recording = h.Recording()
	return s
}

// dtFixState gives a "state" message the "Record always" setting, as dtSnapshot does.
func dtFixState(h *devtools.Hub, m devtools.Msg) devtools.Msg {
	if m.T == "state" && m.Recording != nil {
		on := h.Recording()
		m.Recording = &on
	}
	return m
}

// dtAttach attaches send to the hub (once), batching.
func (a *App) dtAttach(h *devtools.Hub, send func([]devtools.Msg)) {
	v := &a.dtv
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.detach != nil {
		return
	}
	v.detach = h.Attach(func(m devtools.Msg) {
		m = dtFixState(h, m)
		v.mu.Lock()
		v.pending = append(v.pending, m)
		if v.timer == nil {
			v.timer = time.AfterFunc(50*time.Millisecond, func() {
				v.mu.Lock()
				batch := v.pending
				v.pending, v.timer = nil, nil
				v.mu.Unlock()
				send(batch)
			})
		}
		v.mu.Unlock()
	})
}

// DevToolsDetach stops the stream (the panel closed): with nothing attached the taps record nothing.
func (a *App) DevToolsDetach() {
	v := &a.dtv
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.detach != nil {
		v.detach()
		v.detach = nil
	}
	if v.timer != nil {
		v.timer.Stop()
		v.timer, v.pending = nil, nil
	}
}

// DevToolsEval evaluates code typed in the Console, as the user, in a world's TF, Lua or JS.
func (a *App) DevToolsEval(lang, session, code string) devtools.Result {
	e, err := a.engine()
	if err != nil {
		return devtools.Result{Lang: lang, Session: session, Code: code, Error: &devtools.ScriptError{Message: err.Error()}}
	}
	return e.DevTools().Eval(lang, session, code)
}

// DevToolsClear empties a panel's ring ("net", "events", "console", "" for all).
func (a *App) DevToolsClear(panel string) {
	if e, err := a.engine(); err == nil {
		e.DevTools().Clear(panel)
	}
}

// DevToolsSetRecording keeps recording while DevTools is closed (true), or only while it is open.
func (a *App) DevToolsSetRecording(on bool) {
	if e, err := a.engine(); err == nil {
		e.DevTools().SetRecording(on)
	}
}

// DevToolsWorlds lists the worlds the Console can evaluate in, the one in front first.
func (a *App) DevToolsWorlds() []string {
	if e, err := a.engine(); err == nil {
		return e.DevToolsWorlds()
	}
	return nil
}

// DevToolsExport asks where to save a capture of session ("" = every world) and writes it. It
// returns the path, or "" when the user cancelled.
func (a *App) DevToolsExport(session string) (string, error) {
	e, err := a.engine()
	if err != nil {
		return "", err
	}
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	path, err := wailsruntime.SaveFileDialog(ctx, wailsruntime.SaveDialogOptions{
		Title:           "Export capture",
		DefaultFilename: devtools.CaptureName(session, time.Now()),
		Filters:         []wailsruntime.FileFilter{{DisplayName: "WaypointMU captures (*.wpcap.zst)", Pattern: "*.wpcap.zst"}},
	})
	if err != nil || path == "" {
		return "", err
	}
	return path, writeCapture(path, func(f *os.File) error { return e.DevToolsExport(f, session) })
}

func writeCapture(path string, write func(*os.File) error) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if err := write(f); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}
