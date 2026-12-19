//go:build linux

package platform

import (
	"log/slog"
	"os/exec"
	"sync"

	"github.com/waypointmu/waypointmu-client/internal/desktop"
)

// desktopID is the .desktop file the app installs (build/linux/waypointmu-client.desktop): the icon, the name and the launcher badge
// all hang off it.
const desktopID = "waypointmu-client"

var (
	deskOnce sync.Once
	desk     *desktop.Desktop
)

// LinuxDesk connects to the session bus once. nil = no bus (a headless box): every feature then does nothing.
func LinuxDesk() *desktop.Desktop { return startDesk(nil) }

func startDesk(onLook func(desktop.Look)) *desktop.Desktop {
	deskOnce.Do(func() {
		bus, err := desktop.Connect()
		if err != nil {
			slog.Info("no D-Bus session bus: desktop notifications, badge and appearance are off", "err", err)
			return
		}
		desk = desktop.New(bus, desktopID, func(session string) {
			if OnNotifyClicked != nil {
				OnNotifyClicked(session)
			}
		})
		bus.Watch(desk, onLook)
		if onLook != nil {
			if l := desk.Appearance(); l.Known {
				onLook(l)
			}
		}
	})
	return desk
}

// StartDesktop starts listening to the desktop: notification clicks. The window does NOT follow the desktop's colour scheme
// or contrast preference; it uses the theme the player picked (see Settings.migrate).
func StartDesktop(func(string, any)) { startDesk(nil) }

// SetBadge shows the unread count on the launcher entry (KDE, the Ubuntu dock, Dash to Dock, Plank; others ignore it).
func SetBadge(n int) {
	if d := LinuxDesk(); d != nil {
		_ = d.Badge(n)
	}
}

// Notify shows a desktop notification through the freedesktop notification service; with no service answering, notify-send.
func Notify(title, body, session string) {
	if d := LinuxDesk(); d != nil && d.Notify(title, body, session) {
		return
	}
	if p, err := exec.LookPath("notify-send"); err == nil {
		_ = exec.Command(p, "--app-name=WaypointMU", title, body).Start()
	}
}

// HelpProcessAccessory: only macOS gives every process a Dock icon.
func HelpProcessAccessory() {}

// ActivateProcess: the window system raises a shown window here.
func ActivateProcess() {}
