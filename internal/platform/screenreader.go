package platform

import "strings"

// ScreenReaderActive reports whether the operating system says a screen reader is running. It is advisory: other
// software can set the flag a screen reader sets (and some readers never set it), and on Linux it is only what the
// desktop's accessibility settings say. The caller offers Accessibility mode; it never relies on this.
func ScreenReaderActive() bool { return screenReaderActive() }

// parseGsettingsBool reads the output of `gsettings get`: "true" or "false" (anything else is false).
func parseGsettingsBool(out string) bool {
	return strings.TrimSpace(out) == "true"
}
