package platform

import "strings"

// Announce asks the operating system's screen reader to speak text, through the system's own announcement call, where
// there is one (macOS: NSAccessibilityAnnouncementRequestedNotification, so VoiceOver speaks it without a live region).
// priority is "high", "normal" or "low"; anything else is "normal". It returns whether the request was handed to the
// system: false means the caller must speak another way (the hidden live region). It speaks nothing when no screen
// reader is running. PRIVACY: the text is spoken on this computer and goes nowhere else; it is never logged or stored
// (waypointmu-ui-common docs/accessibility-privacy.md).
func Announce(text, priority string) bool {
	if strings.TrimSpace(text) == "" {
		return false
	}
	return announce(text, announcePriority(priority))
}

// AnnounceAvailable says whether this build can speak through the system (the UI shows its setting only then).
func AnnounceAvailable() bool { return announceAvailable() }

// announcePriority maps the UI's word to the number the native side takes: 2 high, 1 normal (medium), 0 low.
func announcePriority(p string) int {
	switch strings.ToLower(strings.TrimSpace(p)) {
	case "high":
		return 2
	case "low":
		return 0
	}
	return 1
}
