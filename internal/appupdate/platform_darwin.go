// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

//go:build darwin

package appupdate

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

// macPlatform replaces WaypointMU.app from a release's disk image (WaypointMU-<version>.dmg: signed, notarized
// and stapled by make sign and make dmg).
type macPlatform struct {
	app string // the running bundle, "" when not run from one (go run, a test)
}

func newPlatform(exe string) platform { return macPlatform{app: bundleOf(exe)} }

// bundleOf is the .app folder holding exe (Foo.app/Contents/MacOS/Foo), or "".
func bundleOf(exe string) string {
	exe, _ = filepath.EvalSymlinks(exe)
	d := filepath.Dir(filepath.Dir(filepath.Dir(exe)))
	if strings.HasSuffix(d, ".app") && filepath.Base(filepath.Dir(exe)) == "MacOS" {
		return d
	}
	return ""
}

func (m macPlatform) Reason() string {
	switch {
	case m.app == "":
		return "This is not running from WaypointMU.app (a development build), which does not update itself."
	case strings.Contains(m.app, "/AppTranslocation/"):
		return "WaypointMU is running from where it was downloaded (macOS keeps it read-only there). Drag it to the Applications folder, open it from there, and update again."
	}
	if err := writable(filepath.Dir(m.app)); err != nil {
		return fmt.Sprintf("WaypointMU cannot replace itself in %s (%v). Download the new version from the releases page and drag it over the old one.", filepath.Dir(m.app), err)
	}
	return ""
}

func writable(dir string) error {
	f, err := os.CreateTemp(dir, ".wpmu-write-test-")
	if err != nil {
		return err
	}
	f.Close()
	return os.Remove(f.Name())
}

func (macPlatform) AssetNames(version string) []string {
	return []string{"WaypointMU-" + version + ".dmg"}
}

// run runs a program and returns its combined output, or an error that carries it.
func run(ctx context.Context, name string, args ...string) (string, error) {
	var out bytes.Buffer
	c := exec.CommandContext(ctx, name, args...)
	c.Stdout, c.Stderr = &out, &out
	if err := c.Run(); err != nil {
		return out.String(), fmt.Errorf("%s: %w: %s", name, err, strings.TrimSpace(out.String()))
	}
	return out.String(), nil
}

// Stage mounts the image, copies the app out next to the running one, checks it, and swaps it in: the running app
// becomes WaypointMU-previous.app (kept until the next update), the new one takes its place. A running app
// survives its folder being renamed. Anything that goes wrong leaves the running app where it was.
func (m macPlatform) Stage(ctx context.Context, dmg string, progress func(string)) error {
	parent := filepath.Dir(m.app)
	stage, err := os.MkdirTemp(parent, ".WaypointMU-update-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)

	mnt, err := os.MkdirTemp("", "wpmu-dmg-")
	if err != nil {
		return err
	}
	defer os.Remove(mnt)
	if _, err := run(ctx, "/usr/bin/hdiutil", "attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mnt, dmg); err != nil {
		return fmt.Errorf("opening the disk image: %w", err)
	}
	defer run(context.Background(), "/usr/bin/hdiutil", "detach", "-force", mnt)

	apps, _ := filepath.Glob(filepath.Join(mnt, "*.app"))
	if len(apps) != 1 {
		return fmt.Errorf("the disk image holds %d apps, not one", len(apps))
	}
	next := filepath.Join(stage, "WaypointMU.app")
	if _, err := run(ctx, "/usr/bin/ditto", apps[0], next); err != nil {
		return fmt.Errorf("copying the app: %w", err)
	}
	if err := checkApp(ctx, next); err != nil {
		return err
	}
	progress("Replacing the app...")
	prev := filepath.Join(parent, "WaypointMU-previous.app")
	if err := os.RemoveAll(prev); err != nil {
		return err
	}
	if err := os.Rename(m.app, prev); err != nil {
		return err
	}
	if err := os.Rename(next, m.app); err != nil {
		_ = os.Rename(prev, m.app) // put the old one back
		return err
	}
	return nil
}

// checkApp is what makes a download trustworthy: the signature is whole, Apple has notarized it, and it was
// signed by our developer team under our bundle id.
func checkApp(ctx context.Context, app string) error {
	if _, err := run(ctx, "/usr/bin/codesign", "--verify", "--deep", "--strict", app); err != nil {
		return fmt.Errorf("the app's signature is not valid: %w", err)
	}
	info, err := run(ctx, "/usr/bin/codesign", "-dv", "--verbose=4", app)
	if err != nil {
		return err
	}
	if !strings.Contains(info, "TeamIdentifier="+TeamID+"\n") {
		return errors.New("the app was not signed by WaypointMU's developer; it is not installed")
	}
	if !strings.Contains(info, "Identifier="+BundleID+"\n") {
		return errors.New("the app is not WaypointMU; it is not installed")
	}
	if out, err := run(ctx, "/usr/sbin/spctl", "--assess", "--type", "execute", app); err != nil {
		return fmt.Errorf("macOS does not accept the app (it is not notarized): %s", strings.TrimSpace(out))
	}
	return nil
}

// Relaunch opens the app again after this process has ended: a helper waits for this process to go, then runs
// `open` (a second copy cannot start while this one lives, and macOS restores the window from the bundle).
func (m macPlatform) Relaunch(quit func()) error {
	c := exec.Command("/bin/sh", "-c", `while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; exec /usr/bin/open "$2"`, "sh", fmt.Sprint(os.Getpid()), m.app)
	c.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := c.Start(); err != nil {
		return err
	}
	_ = c.Process.Release()
	quit()
	return nil
}
