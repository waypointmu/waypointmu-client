package main

import (
	"os"
	"path/filepath"
	"testing"
)

// The working directory is kept when the app starts in a real directory; from "/" (Finder, the
// Dock, open) it is the scripts folder, else the home folder.
func TestStartDir(t *testing.T) {
	old, _ := os.Getwd()
	t.Cleanup(func() { _ = os.Chdir(old) })
	if err := os.Chdir(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	if got := startDir(""); got != "" {
		t.Fatalf("started in a real directory: %q", got)
	}
	if err := os.Chdir("/"); err != nil {
		t.Fatal(err)
	}
	scripts := filepath.Join(t.TempDir(), "scripts")
	if got := startDir(scripts); got != scripts {
		t.Fatalf("from /: scripts folder, got %q", got)
	}
	if _, err := os.Stat(scripts); err != nil {
		t.Fatal("scripts folder not made")
	}
	home, _ := os.UserHomeDir()
	if got := startDir(""); got != home {
		t.Fatalf("from / with no scripts folder: home, got %q", got)
	}
}
