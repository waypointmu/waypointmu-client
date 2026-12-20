package app

import "github.com/waypointmu/waypointmu-client/internal/platform"

// AnnounceNative speaks text through the operating system's own announcement call (macOS VoiceOver), where there is one.
// priority is "high", "normal" or "low". It returns false when the system call is not available or refused the text, and
// the UI then speaks through its live region instead. PRIVACY: the text stays on this computer; it is not logged.
func (a *App) AnnounceNative(text, priority string) bool { return platform.Announce(text, priority) }

// AnnounceNativeAvailable says whether this build can speak through the system call; the UI shows its setting only then.
func (a *App) AnnounceNativeAvailable() bool { return platform.AnnounceAvailable() }
