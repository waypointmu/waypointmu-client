// SPDX-License-Identifier: GPL-3.0-or-later

package engine

// panels.go: the player's layout of a world's window-manager panels in the WaypointMU Client
// (waypointmu docs/design/19-window-management.md): the GUI head's profile, loaded from
// panel-layouts/<world>.json (its "gui" lists; wpmu writes the "tui" ones) when the world's window
// manager is made, changed by the player's moves (dock, float, tab, hide, size) and saved at once.

import (
	"fmt"
	"strconv"
	"time"

	"github.com/itsnotyoutoday/waypointmu/ui/wm"
)

// layoutsPath is a world's panel-layouts file in the shared data folder.
func (e *Engine) layoutsPath(world string) string { return wm.LayoutPath(e.data, world) }

// loadPanelProfile gives a new window manager the player's GUI layout for its world.
func (e *Engine) loadPanelProfile(world string, m *wm.WM) {
	m.SetProfile(guiHead, wm.LoadProfile(e.layoutsPath(world), wm.DefaultProfile, "gui"))
}

// savePanelProfile writes the GUI head's layout of a world.
func (e *Engine) savePanelProfile(world string, m *wm.WM) error {
	return wm.SaveProfile(e.layoutsPath(world), world, wm.DefaultProfile, "gui", m.Profile(guiHead), nil, time.Now())
}

// PanelPlace applies one of the player's layout moves to a window of a world: dock (arg left,
// right, top or bottom), float, tab (arg the other window), untab, hide, show, reset, depth (arg
// cells), cycle (arg on or off). It pins the window and saves the layout.
func (e *Engine) PanelPlace(world, window, op, arg string) error {
	var err error
	derr := e.Do(func() {
		m := e.scr().wms[world]
		if m == nil {
			err = fmt.Errorf("no window manager for %s", world)
			return
		}
		var a any = arg
		switch op {
		case "depth":
			n, perr := strconv.ParseFloat(arg, 64)
			if perr != nil {
				err = fmt.Errorf("depth %q", arg)
				return
			}
			a = n
		case "cycle":
			a = arg == "on" || arg == "true"
		case "float":
			a = nil
		}
		if err = m.UserPlace(guiHead, window, op, a); err != nil {
			return
		}
		err = e.savePanelProfile(world, m)
		e.postLayout(world)
	})
	if derr != nil {
		return derr
	}
	return err
}
