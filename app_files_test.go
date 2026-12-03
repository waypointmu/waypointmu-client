// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"path/filepath"
	"slices"
	"testing"
)

func TestShellCommand(t *testing.T) {
	zip := filepath.Join("d", "x.zip")
	cases := []struct {
		goos   string
		sel    bool
		name   string
		args   []string
		reason string
	}{
		{"darwin", false, "open", []string{"d"}, "Finder opens the folder"},
		{"darwin", true, "open", []string{"-R", zip}, "Finder selects the file"},
		{"windows", false, "explorer", []string{"d"}, "Explorer opens the folder"},
		{"windows", true, "explorer", []string{"/select," + zip}, "Explorer selects the file"},
		{"linux", false, "xdg-open", []string{"d"}, "xdg-open opens the folder"},
		{"linux", true, "xdg-open", []string{"d"}, "xdg-open cannot select: the folder"},
		{"freebsd", true, "xdg-open", []string{"d"}, "other Unix: as Linux"},
	}
	for _, c := range cases {
		p := "d"
		if c.sel {
			p = zip
		}
		name, args := shellCommand(c.goos, p, c.sel)
		if name != c.name || !slices.Equal(args, c.args) {
			t.Errorf("%s: %s %v, want %s %v", c.reason, name, args, c.name, c.args)
		}
	}
}

func TestOpenFolderRefusesNonFolders(t *testing.T) {
	a := &App{}
	if err := a.OpenFolder(filepath.Join(t.TempDir(), "missing")); err == nil {
		t.Fatal("a missing folder was opened")
	}
	if err := a.DiagLogReveal("/etc/passwd"); err == nil {
		t.Fatal("a non-zip was revealed")
	}
	if err := a.DiagLogReveal(filepath.Join(t.TempDir(), "gone.zip")); err == nil {
		t.Fatal("a missing zip was revealed")
	}
}
