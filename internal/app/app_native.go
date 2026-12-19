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

// AssistiveTechnologies reports which assistive technologies seem to be in use on this computer (screen reader
// kind, voice control, switch access, high contrast, reduced motion, text scale), best effort and advisory. The
// UI calls it at start and again on window focus; the result is cached for a few seconds, so that is cheap.
// PRIVACY: the answer is for the local UI only. It is never sent to a game, relay or server, never written to a
// log, bug report or diagnostics, and never stored in a world or project file (waypointmu-ui-common
// docs/accessibility-privacy.md). The only thing a game may learn is the MTTS screen-reader bit. Do not log it.
func (a *App) AssistiveTechnologies() platform.AssistiveTech { return platform.AssistiveTechnologies() }
