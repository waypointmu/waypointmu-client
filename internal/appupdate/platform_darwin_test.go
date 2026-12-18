// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

//go:build darwin

package appupdate

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBundleOf(t *testing.T) {
	d := t.TempDir()
	exe := filepath.Join(d, "Apps", "WaypointMU.app", "Contents", "MacOS", "WaypointMU")
	if err := os.MkdirAll(filepath.Dir(exe), 0o755); err != nil {
		t.Fatal(err)
	}
	os.WriteFile(exe, []byte("x"), 0o755)
	want, _ := filepath.EvalSymlinks(filepath.Join(d, "Apps", "WaypointMU.app"))
	if got := bundleOf(exe); got != want {
		t.Fatalf("bundleOf = %q, want %q", got, want)
	}
	if got := bundleOf(filepath.Join(d, "go-build", "client")); got != "" {
		t.Fatalf("a plain binary is not a bundle: %q", got)
	}
	if r := (macPlatform{}).Reason(); !strings.Contains(r, "development build") {
		t.Fatalf("no bundle: %q", r)
	}
	if r := (macPlatform{app: "/private/var/folders/x/AppTranslocation/ABC/d/WaypointMU.app"}).Reason(); !strings.Contains(r, "Applications folder") {
		t.Fatalf("translocated: %q", r)
	}
	if got := (macPlatform{}).AssetNames("0.4.1"); len(got) != 1 || got[0] != "WaypointMU-0.4.1.dmg" {
		t.Fatalf("asset names %q", got)
	}
}

// The real install: a signed, notarized disk image made by make dmg replaces a stand-in app. Run with
// WPMU_TEST_DMG=/path/WaypointMU-<version>.dmg (it needs the file, hdiutil and Apple's checks, so it is not part of the
// default run).
func TestInstallARealDiskImage(t *testing.T) {
	dmg := os.Getenv("WPMU_TEST_DMG")
	if dmg == "" {
		t.Skip("WPMU_TEST_DMG names a real disk image to install")
	}
	body, err := os.ReadFile(dmg)
	if err != nil {
		t.Fatal(err)
	}
	version := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(dmg), "WaypointMU-"), ".dmg")

	// a stand-in for the installed, running app, in a folder the test owns
	apps := t.TempDir()
	app := filepath.Join(apps, "WaypointMU.app")
	exe := filepath.Join(app, "Contents", "MacOS", "WaypointMU")
	os.MkdirAll(filepath.Dir(exe), 0o755)
	os.WriteFile(exe, []byte("the old program"), 0o755)

	r := newReleases(t)
	r.files[filepath.Base(dmg)] = string(body)
	sum := sha256.Sum256(body)
	r.files["v"+version+"-SHA256SUMS"] = hex.EncodeToString(sum[:]) + "  " + filepath.Base(dmg) + "\n"
	r.list = append(r.list, map[string]any{"tag_name": "v" + version, "prerelease": true, "assets": []map[string]string{
		{"name": filepath.Base(dmg), "browser_download_url": r.srv.URL + "/dl/" + filepath.Base(dmg)},
		{"name": "SHA256SUMS", "browser_download_url": r.srv.URL + "/dl/v" + version + "-SHA256SUMS"},
	}})

	u := New(Options{Version: "0.3.0", DataDir: t.TempDir(), HTTP: r.srv.Client(), API: r.srv.URL, Repo: "x/y", Exe: exe, Quit: func() {}})
	if reason := u.Info().Note; reason != "" {
		t.Fatalf("the stand-in app cannot be replaced: %s", reason)
	}
	var said []string
	i, err := u.Install(context.Background(), func(s string) { said = append(said, s) })
	if err != nil {
		t.Fatalf("install: %v (said %q)", err, said)
	}
	if i.Staged != version {
		t.Fatalf("staged %q, want %q", i.Staged, version)
	}
	// the new app is in place, whole, ours and notarized; the old one is kept beside it
	if err := checkApp(context.Background(), app); err != nil {
		t.Fatalf("the installed app does not check out: %v", err)
	}
	old, err := os.ReadFile(filepath.Join(apps, "WaypointMU-previous.app", "Contents", "MacOS", "WaypointMU"))
	if err != nil || string(old) != "the old program" {
		t.Fatalf("the old app was not kept: %v %q", err, old)
	}
	if left, _ := filepath.Glob(filepath.Join(apps, ".WaypointMU-update-*")); len(left) != 0 {
		t.Fatalf("staging left behind: %v", left)
	}
}

func TestCheckAppRefusesWhatIsNotOurs(t *testing.T) {
	// an unsigned app (here: a folder that is not even one) fails the signature check and nothing is installed
	d := filepath.Join(t.TempDir(), "WaypointMU.app")
	os.MkdirAll(filepath.Join(d, "Contents", "MacOS"), 0o755)
	os.WriteFile(filepath.Join(d, "Contents", "MacOS", "WaypointMU"), []byte("x"), 0o755)
	if err := checkApp(context.Background(), d); err == nil {
		t.Fatal("an unsigned app passed")
	}
}
