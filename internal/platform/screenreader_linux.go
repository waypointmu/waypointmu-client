//go:build linux

package platform

import (
	"context"
	"os/exec"
	"time"
)

// screenReaderActive asks the desktop's settings (GNOME and the desktops that follow its schema): Orca sets
// org.gnome.desktop.a11y.applications screen-reader-enabled while it runs. A missing gsettings (KDE without the
// schema, a minimal system) answers false.
func screenReaderActive() bool {
	path, err := exec.LookPath("gsettings")
	if err != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	out, err := exec.CommandContext(ctx, path, "get", "org.gnome.desktop.a11y.applications", "screen-reader-enabled").Output()
	if err != nil {
		return false
	}
	return parseGsettingsBool(string(out))
}
