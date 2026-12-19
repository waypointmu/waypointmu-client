// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

package depscheck

import (
	"os/exec"
	"strings"
	"testing"
)

// What the desktop app must never link: the terminal UI belongs to wpmu, the database driver to servers.
func TestDesktopDoesNotLinkOtherFronts(t *testing.T) {
	out, err := exec.Command("go", "list", "-deps", "../..").Output()
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range strings.Fields(string(out)) {
		for _, b := range []string{"github.com/waypointmu/waypointmu/front/tui", "github.com/jackc/pgx"} {
			if strings.HasPrefix(p, b) {
				t.Errorf("the desktop app now links %s", p)
			}
		}
	}
}
