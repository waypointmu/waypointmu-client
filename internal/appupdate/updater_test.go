// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

package appupdate

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakePlatform records what the updater asked of the operating system.
type fakePlatform struct {
	mu       sync.Mutex
	reason   string
	staged   []string // the contents of the archives it was given
	stageErr error
	quit     bool
}

func (f *fakePlatform) Reason() string               { return f.reason }
func (f *fakePlatform) AssetNames(v string) []string { return []string{"WaypointMU-" + v + ".dmg"} }
func (f *fakePlatform) Stage(_ context.Context, path string, _ func(string)) error {
	b, _ := os.ReadFile(path)
	f.mu.Lock()
	defer f.mu.Unlock()
	f.staged = append(f.staged, string(b))
	return f.stageErr
}
func (f *fakePlatform) Relaunch(quit func()) error { f.quit = true; quit(); return nil }

// releases is a stand-in for GitHub: a releases list and the files.
type releases struct {
	srv   *httptest.Server
	files map[string]string // asset name -> body
	list  []map[string]any
	hits  map[string]int
}

func newReleases(t *testing.T, tags ...string) *releases {
	t.Helper()
	r := &releases{files: map[string]string{}, hits: map[string]int{}}
	r.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		r.hits[req.URL.Path]++
		if strings.HasSuffix(req.URL.Path, "/releases") {
			_ = json.NewEncoder(w).Encode(r.list)
			return
		}
		if body, ok := r.files[strings.TrimPrefix(req.URL.Path, "/dl/")]; ok {
			fmt.Fprint(w, body)
			return
		}
		http.NotFound(w, req)
	}))
	t.Cleanup(r.srv.Close)
	for _, tag := range tags {
		r.add(tag)
	}
	return r
}

// add publishes a release with its image and a good SHA256SUMS.
func (r *releases) add(tag string) {
	v := strings.TrimSuffix(strings.TrimPrefix(tag, "v"), "-rel")
	name := "WaypointMU-" + v + ".dmg"
	body := "image of " + v
	sum := sha256.Sum256([]byte(body))
	r.files[name] = body
	r.files[tag+"-SHA256SUMS"] = hex.EncodeToString(sum[:]) + "  " + name + "\n"
	r.list = append(r.list, map[string]any{
		"tag_name": tag, "prerelease": strings.Contains(tag, "-alpha") || strings.Contains(tag, "-beta"),
		"assets": []map[string]string{
			{"name": name, "browser_download_url": r.srv.URL + "/dl/" + name},
			{"name": "SHA256SUMS", "browser_download_url": r.srv.URL + "/dl/" + tag + "-SHA256SUMS"},
		},
	})
}

func newUpdater(t *testing.T, version string, r *releases, p *fakePlatform) *Updater {
	t.Helper()
	return New(Options{Version: version, DataDir: t.TempDir(), HTTP: r.srv.Client(), API: r.srv.URL, Repo: "x/y", Platform: p, Quit: func() {}})
}

func TestCheckFindsANewerReleaseOnTheChannel(t *testing.T) {
	r := newReleases(t, "v0.4.0-rel", "v0.4.1-alpha.2", "v0.4.1-alpha.1")
	u := newUpdater(t, "0.4.1-alpha.0", r, &fakePlatform{})
	i, err := u.Check(context.Background())
	if err != nil || !i.Available || i.Latest != "0.4.1-alpha.2" || !i.Supported {
		t.Fatalf("%+v %v", i, err)
	}
	// the stable channel ignores prereleases: 0.4.0 is older than what runs
	if err := u.SetChannel("stable"); err != nil {
		t.Fatal(err)
	}
	if i := u.Info(); i.Latest != "" || i.Available {
		t.Fatalf("a channel change keeps no old answer: %+v", i)
	}
	i, err = u.Check(context.Background())
	if err != nil || i.Available || i.Latest != "0.4.0" {
		t.Fatalf("%+v %v", i, err)
	}
	if err := u.SetChannel("nightly"); err == nil {
		t.Fatal("a channel nobody publishes was accepted")
	}
}

func TestInstallDownloadsChecksAndStages(t *testing.T) {
	r := newReleases(t, "v0.4.1-alpha.2")
	p := &fakePlatform{}
	u := newUpdater(t, "0.4.1-alpha.0", r, p)
	var said []string
	i, err := u.Install(context.Background(), func(s string) { said = append(said, s) })
	if err != nil {
		t.Fatal(err)
	}
	if i.Staged != "0.4.1-alpha.2" || len(p.staged) != 1 || p.staged[0] != "image of 0.4.1-alpha.2" {
		t.Fatalf("staged %+v, platform got %q", i, p.staged)
	}
	if len(said) < 2 || !strings.HasPrefix(said[0], "Downloading WaypointMU-0.4.1-alpha.2.dmg") {
		t.Fatalf("progress %q", said)
	}
	// the staged version is remembered across a restart of the program, until that version is the one running
	again := New(Options{Version: "0.4.1-alpha.0", DataDir: u.o.DataDir, Platform: p})
	if again.Info().Staged != "0.4.1-alpha.2" {
		t.Fatal("staged forgotten")
	}
	running := New(Options{Version: "0.4.1-alpha.2", DataDir: u.o.DataDir, Platform: p})
	if running.Info().Staged != "" {
		t.Fatal("the running version is still called staged")
	}
}

func TestInstallRefusesAWrongOrMissingChecksum(t *testing.T) {
	r := newReleases(t, "v0.4.1-alpha.2")
	r.files["v0.4.1-alpha.2-SHA256SUMS"] = strings.Repeat("0", 64) + "  WaypointMU-0.4.1-alpha.2.dmg\n"
	p := &fakePlatform{}
	u := newUpdater(t, "0.4.1-alpha.0", r, p)
	if _, err := u.Install(context.Background(), func(string) {}); err == nil || !strings.Contains(err.Error(), "damaged") {
		t.Fatalf("a wrong checksum: %v", err)
	}
	r.files["v0.4.1-alpha.2-SHA256SUMS"] = strings.Repeat("a", 64) + "  something-else.dmg\n"
	if _, err := u.Install(context.Background(), func(string) {}); err == nil || !strings.Contains(err.Error(), "no entry") {
		t.Fatalf("no entry for the file: %v", err)
	}
	// no checksum file at all
	r.list[0]["assets"] = r.list[0]["assets"].([]map[string]string)[:1]
	if _, err := u.Install(context.Background(), func(string) {}); err == nil || !strings.Contains(err.Error(), "SHA256SUMS") {
		t.Fatalf("no SHA256SUMS: %v", err)
	}
	if len(p.staged) != 0 || u.Info().Staged != "" {
		t.Fatalf("something was installed: %q %+v", p.staged, u.Info())
	}
}

func TestInstallWhenNothingIsNewerOrThePlatformRefuses(t *testing.T) {
	r := newReleases(t, "v0.4.1-alpha.2")
	p := &fakePlatform{}
	u := newUpdater(t, "0.4.1-alpha.2", r, p)
	if i, err := u.Install(context.Background(), func(string) {}); err != nil || i.Staged != "" || len(p.staged) != 0 {
		t.Fatalf("the newest is installed already: %+v %v", i, err)
	}
	p.reason = "cannot write there"
	u = newUpdater(t, "0.4.1-alpha.0", r, p)
	if _, err := u.Install(context.Background(), func(string) {}); err == nil || err.Error() != "cannot write there" {
		t.Fatalf("%v", err)
	}
	if u.Info().Supported {
		t.Fatal("supported with a reason not to be")
	}
	p.reason = ""
	p.stageErr = errors.New("the signature is not valid")
	u = newUpdater(t, "0.4.1-alpha.0", r, p)
	if i, err := u.Install(context.Background(), func(string) {}); err == nil || i.Staged != "" {
		t.Fatalf("a failed check still staged: %+v %v", i, err)
	}
}

func TestADevelopmentBuildDoesNotUpdate(t *testing.T) {
	u := newUpdater(t, "dev", newReleases(t, "v0.4.1-alpha.2"), &fakePlatform{})
	if i := u.Info(); i.Supported || !strings.Contains(i.Note, "development build") {
		t.Fatalf("%+v", i)
	}
}

func TestTheDailyLookIsOnceADayAndCanBeOff(t *testing.T) {
	r := newReleases(t, "v0.4.1-alpha.2")
	now := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)
	u := newUpdater(t, "0.4.1-alpha.0", r, &fakePlatform{})
	u.o.Now = func() time.Time { return now }
	var notes []string
	notify := func(s string) { notes = append(notes, s) }

	u.CheckDue(context.Background(), notify)
	if len(notes) != 1 || !strings.Contains(notes[0], "0.4.1-alpha.0 -> 0.4.1-alpha.2") {
		t.Fatalf("first look: %q", notes)
	}
	hits := r.hits["/repos/x/y/releases"]
	now = now.Add(2 * time.Hour)
	u.CheckDue(context.Background(), notify)
	if r.hits["/repos/x/y/releases"] != hits {
		t.Fatal("looked again within a day")
	}
	now = now.Add(25 * time.Hour)
	_ = u.SetAuto(false)
	u.CheckDue(context.Background(), notify)
	if r.hits["/repos/x/y/releases"] != hits {
		t.Fatal("looked with auto off")
	}
	_ = u.SetAuto(true)
	u.CheckDue(context.Background(), notify)
	if r.hits["/repos/x/y/releases"] != hits+1 {
		t.Fatal("did not look when due")
	}
}

func TestRestartAsksThePlatformAndEndsTheProgram(t *testing.T) {
	p := &fakePlatform{}
	quit := false
	u := New(Options{Version: "0.4.1", DataDir: t.TempDir(), Platform: p, Quit: func() { quit = true }})
	if err := u.Restart(); err != nil || !p.quit || !quit {
		t.Fatalf("%v %v %v", err, p.quit, quit)
	}
	p.reason = "no"
	if err := u.Restart(); err == nil {
		t.Fatal("restarted though the platform said no")
	}
}
