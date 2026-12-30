// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// retiredLibs are the libraries 0.5 no longer loads: a player's own copies of their files
// ($WPMU_HOME/lib/<id>, made with /override) have no effect any more.
var retiredLibs = []string{"tf-lib", "cairn-tf"}

// retiredOverrideNote says once which of the player's copies are no longer loaded. Nothing is
// deleted. The record (overrides.retired) is wpmu's too, so one of the two clients says it, and
// again only when the list of files changes.
func retiredOverrideNote(data string, say func(string)) {
	var files []string
	for _, id := range retiredLibs {
		_ = filepath.WalkDir(filepath.Join(data, "lib", id), func(p string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() && !strings.HasPrefix(d.Name(), ".") {
				files = append(files, p)
			}
			return nil
		})
	}
	if len(files) == 0 {
		return
	}
	said := filepath.Join(data, "overrides.retired")
	list := strings.Join(files, "\n") + "\n"
	if b, err := os.ReadFile(said); err == nil && string(b) == list {
		return
	}
	say("% WaypointMU no longer loads tf-lib or cairn-tf, so your own copies of their files (/override) have no effect:")
	for _, f := range files {
		say("%   " + f)
	}
	say("% They are kept. To keep a change you made, copy those definitions into ~/.wpmurc.")
	_ = os.WriteFile(said, []byte(list), 0o644)
}
