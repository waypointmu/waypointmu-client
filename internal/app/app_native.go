package app

import (
	"github.com/waypointmu/waypointmu-client/internal/platform"
	"sync"
)

// SetBadge shows the unread count on the app's icon: the Windows taskbar button gets a red number, the macOS Dock icon a
// badge. 0 clears it. There is nothing for it on Linux.
func (a *App) SetBadge(n int) { platform.SetBadge(n) }

// Notify shows a native desktop notification (Notification Center on macOS, a toast on Windows, the desktop's notification
// service on Linux). When it is clicked on macOS the window comes forward and the UI is told (event "notify-click") which
// session it was for.
func (a *App) Notify(title, body, session string) {
	notifyMu.Lock()
	notifyClick = a.emitNotifyClick
	notifyMu.Unlock()
	platform.Notify(title, body, session)
}

var (
	notifyMu    sync.Mutex
	notifyClick func(session string)
)

func clickedNotification(session string) {
	notifyMu.Lock()
	f := notifyClick
	notifyMu.Unlock()
	if f != nil {
		f(session)
	}
}

// ScreenReaderActive says whether the operating system reports a screen reader running (VoiceOver, NVDA, JAWS and
// Narrator, Orca). Advisory only: the UI offers Accessibility mode on it (waypointmu-ui-common docs/accessibility-mode.md).
func (a *App) ScreenReaderActive() bool { return platform.ScreenReaderActive() }
