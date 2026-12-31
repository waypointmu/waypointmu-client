// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Rick Bird

// Package appupdate is how the desktop app updates itself: it looks up the newest release on GitHub, downloads
// the file for this platform, checks it (the checksum from the release, then the platform's own check of who
// signed it) and puts it beside the running program. A restart then runs the new version. It implements
// engine.AppUpdater for /update, /restart and the Updates part of Settings.
//
// It cannot carry a game connection over a restart (the process is replaced), which is why the engine's
// /restart names the games it would end.
package appupdate

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/waypointmu/waypointmu/app/engine"
)

// TeamID is the Apple developer team that signs WaypointMU releases: a downloaded app signed by anyone else is
// refused. (Public: it is in every signature.)
const TeamID = "3V2DYKP728"

// BundleID is the macOS bundle identifier a release must carry.
const BundleID = "com.itsnotyoutoday.waypointmu"

const (
	stateFile = "appupdate.json"
	// checkEvery is how often the automatic look for an update runs.
	checkEvery = 24 * time.Hour
	maxArchive = 400 << 20
	// DownloadPage is where a player gets the newest installer for any platform.
	DownloadPage = "https://waypointmu.net/downloads"
)

// platform is the part that depends on the operating system: where the program lives, which release file
// fits it, how a download is checked and put in place, and how the program starts again.
type platform interface {
	// Reason is "" when this build can replace itself, or why it cannot.
	Reason() string
	// AssetNames are the release files that fit this platform, best first, for a version (0.4.1, 0.4.1-alpha.2).
	AssetNames(version string) []string
	// Stage checks the downloaded file and puts the new version in place beside the running one.
	Stage(ctx context.Context, archive string, progress func(string)) error
	// Relaunch starts the program again once this process has ended, and asks it to end by calling quit.
	Relaunch(quit func()) error
}

// Options say where the updater lives. Only Version and DataDir are needed.
type Options struct {
	Version string // the running version, e.g. 0.4.1-alpha.2; not a version (dev): no updates
	DataDir string // holds appupdate.json (the settings) and the downloads in progress
	// Exe is the running program (default os.Executable).
	Exe string
	// Quit ends the app (the window's Quit); Restart needs it.
	Quit func()
	// HTTP, API and Repo override where releases come from (tests).
	HTTP Doer
	API  string
	Repo string
	// Platform overrides the operating system's part (tests).
	Platform platform
	Now      func() time.Time
}

type saved struct {
	Channel string `json:"channel"`
	Auto    *bool  `json:"auto,omitempty"`
	Checked int64  `json:"checked,omitempty"`
	Latest  string `json:"latest,omitempty"`
	Staged  string `json:"staged,omitempty"`
}

// Updater implements engine.AppUpdater.
type Updater struct {
	o      Options
	client *Client
	plat   platform

	mu   sync.Mutex
	st   saved
	busy string
	note string
	told string // the version CheckDue last announced
}

var _ engine.AppUpdater = (*Updater)(nil)

// New reads the saved settings and prepares an updater.
func New(o Options) *Updater {
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.Exe == "" {
		o.Exe, _ = os.Executable()
	}
	u := &Updater{o: o, client: &Client{HTTP: o.HTTP, API: o.API, Repo: o.Repo}}
	u.plat = o.Platform
	if u.plat == nil {
		u.plat = newPlatform(o.Exe)
	}
	u.st = u.load()
	return u
}

func (u *Updater) path() string { return filepath.Join(u.o.DataDir, stateFile) }

func (u *Updater) load() saved {
	var s saved
	if b, err := os.ReadFile(u.path()); err == nil {
		_ = json.Unmarshal(b, &s)
	}
	if !ValidChannel(s.Channel) {
		s.Channel = ChannelPrerelease // while WaypointMU is in alpha, the alphas are the releases
	}
	return s
}

func (u *Updater) save() {
	if u.o.DataDir == "" {
		return
	}
	_ = os.MkdirAll(u.o.DataDir, 0o755)
	b, _ := json.MarshalIndent(u.st, "", "  ")
	_ = os.WriteFile(u.path(), append(b, '\n'), 0o644)
}

func (u *Updater) auto() bool { return u.st.Auto == nil || *u.st.Auto }

// Info implements engine.AppUpdater.
func (u *Updater) Info() engine.UpdateInfo {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.infoLocked()
}

func (u *Updater) infoLocked() engine.UpdateInfo {
	i := engine.UpdateInfo{Version: u.o.Version, Channel: u.st.Channel, Auto: u.auto(), Latest: u.st.Latest, Checked: u.st.Checked, Busy: u.busy, Note: u.note}
	if _, err := ParseVersion(u.o.Version); err != nil {
		i.Note = "This is a development build (" + u.o.Version + "), which does not update itself."
		return i
	}
	if r := u.plat.Reason(); r != "" {
		i.Note = r
	} else {
		i.Supported = true
	}
	if i.Latest != "" {
		i.Available = Newer(u.o.Version, i.Latest)
	}
	// a version that was staged and is now the running one is done with
	if u.st.Staged != "" && !Newer(u.o.Version, u.st.Staged) {
		u.st.Staged = ""
		u.save()
	}
	i.Staged = u.st.Staged
	return i
}

func (u *Updater) begin(what string) error {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.busy != "" {
		return fmt.Errorf("already %s", u.busy)
	}
	u.busy, u.note = what, ""
	return nil
}

func (u *Updater) end(err error) {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.busy = ""
	if err != nil {
		u.note = err.Error()
	}
}

// Check implements engine.AppUpdater.
func (u *Updater) Check(ctx context.Context) (engine.UpdateInfo, error) {
	if err := u.begin("checking"); err != nil {
		return u.Info(), err
	}
	_, err := u.latest(ctx)
	u.end(err)
	return u.Info(), err
}

// latest asks GitHub and remembers the answer.
func (u *Updater) latest(ctx context.Context) (Release, error) {
	u.mu.Lock()
	ch := u.st.Channel
	u.mu.Unlock()
	rel, err := u.client.Latest(ctx, ch)
	u.mu.Lock()
	defer u.mu.Unlock()
	u.st.Checked = u.o.Now().Unix()
	switch {
	case errors.Is(err, ErrNoRelease):
		u.st.Latest, err = "", nil // nothing published for the channel is not a failure
	case err != nil:
		err = fmt.Errorf("looking for an update: %w", err)
	default:
		u.st.Latest = rel.Version()
	}
	u.save()
	return rel, err
}

// Install implements engine.AppUpdater.
func (u *Updater) Install(ctx context.Context, progress func(string)) (engine.UpdateInfo, error) {
	if r := u.plat.Reason(); r != "" {
		return u.Info(), errors.New(r)
	}
	if err := u.begin("checking"); err != nil {
		return u.Info(), err
	}
	err := u.install(ctx, progress)
	u.end(err)
	return u.Info(), err
}

func (u *Updater) install(ctx context.Context, progress func(string)) error {
	rel, err := u.latest(ctx)
	if err != nil {
		return err
	}
	if rel.Tag == "" || !Newer(u.o.Version, rel.Version()) {
		return nil // the caller reports "this is the newest"
	}
	var asset Asset
	for _, n := range u.plat.AssetNames(rel.Version()) {
		if a, ok := rel.FindAsset(n); ok {
			asset = a
			break
		}
	}
	if asset.Name == "" {
		return fmt.Errorf("version %s has no file for this computer yet", rel.Version())
	}
	sums, ok := rel.FindAsset(checksumFile)
	if !ok {
		return fmt.Errorf("version %s has no %s; refusing to install what cannot be checked", rel.Version(), checksumFile)
	}
	u.mu.Lock()
	u.busy = "downloading"
	u.mu.Unlock()

	dir, err := os.MkdirTemp(u.o.DataDir, "update-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	progress("Downloading " + asset.Name + "...")
	archive := filepath.Join(dir, asset.Name)
	got, err := u.download(ctx, asset.URL, archive)
	if err != nil {
		return err
	}
	body, err := u.fetch(ctx, sums.URL, 1<<20)
	if err != nil {
		return err
	}
	m, err := ParseChecksums(strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	want, ok := m[asset.Name]
	if !ok {
		return fmt.Errorf("%s has no entry for %s; refusing to install", checksumFile, asset.Name)
	}
	if got != want {
		return fmt.Errorf("the download is damaged (checksum mismatch for %s); nothing was installed", asset.Name)
	}
	progress("Checking it and putting it in place...")
	if err := u.plat.Stage(ctx, archive, progress); err != nil {
		return err
	}
	u.mu.Lock()
	u.st.Staged = rel.Version()
	u.save()
	u.mu.Unlock()
	return nil
}

// download fetches url into path and returns the SHA-256 of what arrived.
func (u *Updater) download(ctx context.Context, url, path string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	resp, err := u.doer().Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("GET %s: %s", url, resp.Status)
	}
	f, err := os.Create(path)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(resp.Body, maxArchive+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return "", err
	}
	if n > maxArchive {
		return "", errors.New("the download is larger than any release should be")
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func (u *Updater) fetch(ctx context.Context, url string, limit int64) ([]byte, error) {
	return u.client.get(ctx, url, limit)
}

func (u *Updater) doer() Doer {
	if u.o.HTTP != nil {
		return u.o.HTTP
	}
	return http.DefaultClient
}

// Restart implements engine.AppUpdater.
func (u *Updater) Restart() error {
	if r := u.plat.Reason(); r != "" {
		return errors.New(r)
	}
	if u.o.Quit == nil {
		return errors.New("this window cannot end the program")
	}
	return u.plat.Relaunch(u.o.Quit)
}

// SetChannel implements engine.AppUpdater.
func (u *Updater) SetChannel(channel string) error {
	if !ValidChannel(channel) {
		return errors.New("the channel is stable or prerelease")
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.st.Channel != channel {
		u.st.Channel, u.st.Latest = channel, "" // what was found belongs to the other channel
	}
	u.save()
	return nil
}

// SetAuto implements engine.AppUpdater.
func (u *Updater) SetAuto(auto bool) error {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.st.Auto = &auto
	u.save()
	return nil
}

// CheckDue looks for an update if the daily look is on and a day has passed, and says so through notify
// when there is one. Every platform looks, also one that cannot install for itself. A build whose version
// is not a release (a development build) never looks by itself.
func (u *Updater) CheckDue(ctx context.Context, notify func(string)) {
	u.checkAfter(ctx, checkEvery, notify)
}

// CheckAtStart is CheckDue for the program's start: it looks again unless it did within the last hour.
func (u *Updater) CheckAtStart(ctx context.Context, notify func(string)) {
	u.checkAfter(ctx, time.Hour, notify)
}

func (u *Updater) checkAfter(ctx context.Context, gap time.Duration, notify func(string)) {
	if _, err := ParseVersion(u.o.Version); err != nil {
		return
	}
	u.mu.Lock()
	due := u.auto() && u.o.Now().Sub(time.Unix(u.st.Checked, 0)) >= gap && u.busy == ""
	u.mu.Unlock()
	if !due {
		return
	}
	i, err := u.Check(ctx)
	if err != nil || !i.Available || notify == nil {
		return
	}
	u.mu.Lock()
	told := u.told == i.Latest
	u.told = i.Latest
	u.mu.Unlock()
	if told {
		return
	}
	how := "/update install installs it (Settings > General > Updates too)."
	if u.plat.Reason() != "" {
		how = "Download it from " + DownloadPage
	}
	notify(fmt.Sprintf("Update available: %s -> %s. %s", i.Version, i.Latest, how))
}

// OS is the operating system the build runs on (named so a test can tell which platform part it gets).
const OS = runtime.GOOS
