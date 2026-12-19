// SPDX-License-Identifier: GPL-3.0-or-later

package platform

// MenuTip is the hover text of a native menu item, found by its path of titles (macOS draws the
// world menus natively and Wails sets no tooltips).
type MenuTip struct {
	Path []string
	Text string
}

// WinMenuItem is one item of the Window menu's window list.
type WinMenuItem struct {
	Title    string `json:"title"`
	ID       string `json:"id"`
	Checked  bool   `json:"checked"`  // this process's own window
	Shortcut string `json:"shortcut"` // Cmd-` and Cmd-Shift-` items
	Action   string `json:"action"`   // "next", "prev" or "raise"
}

// The native layers call back into the app through these. The app sets them once at start, before
// any window exists; each is called from the platform's UI thread, so a hook hands over to its own
// goroutine where it needs to.
var (
	// OnNotifyClicked is called with the session id of a clicked desktop notification.
	OnNotifyClicked func(session string)
	// OnWindowCycle is Cmd-` (dir 1) and Cmd-Shift-` (dir -1) on macOS.
	OnWindowCycle func(dir int)
	// OnWindowChoose is a click on item i of the last window list given to SetNativeWindowMenu.
	OnWindowChoose func(i int)
)
