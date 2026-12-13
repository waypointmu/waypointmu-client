//go:build linux

// SPDX-License-Identifier: GPL-3.0-or-later

// Package check runs the frame guard against a real Wails app (waypointmu docs/adr/0006). It needs
// a display (xvfb-run go test ./internal/frameguard/...), GTK and WebKitGTK; without a display it
// skips. FRAMEGUARD_TAGS says which WebKitGTK the build uses (webkit2_41 by default, as Ubuntu 24.04
// and the release workflow do; empty for webkit2gtk-4.0).
package check

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func build(t *testing.T, extra string) string {
	t.Helper()
	tags := "desktop production"
	webkit, ok := os.LookupEnv("FRAMEGUARD_TAGS")
	if !ok {
		webkit = "webkit2_41"
	}
	tags += " " + webkit + " " + extra
	out := filepath.Join(t.TempDir(), "check")
	cmd := exec.Command("go", "build", "-tags", strings.TrimSpace(tags), "-o", out, "./app")
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, b)
	}
	return out
}

func run(t *testing.T, bin string) (string, error) {
	t.Helper()
	cmd := exec.Command(bin)
	done := make(chan struct{})
	var out []byte
	var err error
	go func() { out, err = cmd.CombinedOutput(); close(done) }()
	select {
	case <-done:
	case <-time.After(60 * time.Second):
		_ = cmd.Process.Kill()
		<-done
		t.Fatalf("the check app did not finish:\n%s", out)
	}
	return string(out), err
}

func needDisplay(t *testing.T) {
	if os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") == "" {
		t.Skip("no display: run it with xvfb-run")
	}
}

// With the guard, a hostile sandboxed frame gets nothing from the app, and the page's own call works.
func TestGuardKeepsFrameOut(t *testing.T) {
	needDisplay(t)
	out, err := run(t, build(t, ""))
	if err != nil {
		t.Fatalf("a frame reached the app: %v\n%s", err, out)
	}
	for _, want := range []string{"ok:   the page's own call", "ok:   no frame called a bound method", "ok:   no frame made a request"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

// Without it the same frame calls a bound method and quits the program: the check sees the hole it is for.
func TestWithoutGuardFrameGetsIn(t *testing.T) {
	needDisplay(t)
	out, err := run(t, build(t, "noguard"))
	if err == nil || !strings.Contains(out, "a bound method was called by a frame: true") {
		t.Fatalf("the check did not see a frame get through without the guard (err=%v):\n%s", err, out)
	}
}
