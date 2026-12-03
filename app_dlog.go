// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"archive/zip"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
	"github.com/itsnotyoutoday/waypointmu/diaglog"
)

// The diagnostics log (waypointmu docs/design/20-bug-reports.md, "The diagnostics log"):
// gui-YYYYMMDD.log in the data folder's diagnostics folder, written by the engine's diaglog
// package. The app opens it before the engine, tees its slog output into it, takes the page's
// errors (DiagLog), and serves Help > Send Diagnostics Log... (DiagLogDialog.tsx) and the bug
// report's attachment (bugreport.go).

// diagLogAvailable says whether this build has the diagnostics log: the Help menu shows "Send
// Diagnostics Log...".
const diagLogAvailable = true

// The private route for a report that should not be public, as squatClient offered it (the page
// builds the sentence from these: lib/diaglog.ts privateDeliveryText).
const (
	contactName = "Nveid"
	contactHost = "startrekkin.net"
	contactPort = 1701
)

// openDiagLog opens and starts the log for the data folder dir: an earlier crash goes in, this
// run's crash report is caught, and slog's records are kept too.
func openDiagLog(dir string) *diaglog.Log {
	l := diaglog.Open(diaglog.Config{
		Dir:     diaglog.Dir(dir),
		Front:   engine.DiagFront,
		Level:   diaglog.StartLevel(dir, engine.DiagFront, os.Getenv("WPMU_DIAGLOG")),
		Version: version,
	})
	l.Begin()
	slog.SetDefault(slog.New(diaglog.Handler(slog.NewTextHandler(os.Stderr, nil), l, "app")))
	return l
}

func (a *App) diagLog() *diaglog.Log {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.dlog
}

// DiagInfo is what the dialog and the bug report need to know about the log and this build.
type DiagInfo struct {
	Mode        string `json:"mode"` // "always": the log is on unless the level is off
	Available   bool   `json:"available"`
	Enabled     bool   `json:"enabled"`
	Level       string `json:"level"`
	Build       string `json:"build"`
	Version     string `json:"version"`
	OS          string `json:"os"`
	Arch        string `json:"arch"`
	RepoSlug    string `json:"repoSlug"`
	ContactName string `json:"contactName"`
	ContactHost string `json:"contactHost"`
	ContactPort int    `json:"contactPort"`
	Folder      string `json:"folder"`
	MaxDays     int    `json:"maxDays"`
}

// DiagInfo describes the log and the build.
func (a *App) DiagInfo() DiagInfo {
	l := a.diagLog()
	build := version
	if buildCommit != "" && buildCommit != "unknown" {
		build += " (" + buildCommit + ")"
	}
	st := l.Status()
	return DiagInfo{Mode: "always", Available: l != nil, Enabled: l.Level() != diaglog.Off, Level: l.Level().String(),
		Build: build, Version: version, OS: runtime.GOOS, Arch: runtime.GOARCH, RepoSlug: bugReportRepo,
		ContactName: contactName, ContactHost: contactHost, ContactPort: contactPort, Folder: l.Folder(), MaxDays: st.MaxDays}
}

// DiagSession is one of this client's log files (the dialog's rows).
type DiagSession struct {
	ID         string `json:"id"` // the file name
	Current    bool   `json:"current"`
	Bytes      int64  `json:"bytes"`
	Segments   int    `json:"segments"`
	Redactions int64  `json:"redactions"`
}

// DiagLogState is the log's state on disk.
type DiagLogState struct {
	Enabled  bool          `json:"enabled"`
	Session  string        `json:"session"`
	Sessions []DiagSession `json:"sessions"` // newest first
	Dropped  int64         `json:"dropped"`
	Budget   int64         `json:"budget"`
	Total    int64         `json:"total"` // the folder, both clients
}

// DiagStatus is the dialog's view.
type DiagStatus struct {
	Info       DiagInfo     `json:"info"`
	Log        DiagLogState `json:"log"`
	Redactions int64        `json:"redactions"`
}

// DiagStatus lists the log files and the level.
func (a *App) DiagStatus() (DiagStatus, error) {
	l := a.diagLog()
	if l == nil {
		return DiagStatus{}, errors.New("this client has no diagnostics log")
	}
	st := l.Status()
	out := DiagStatus{Info: a.DiagInfo(), Redactions: st.Redactions,
		Log: DiagLogState{Enabled: l.Level() != diaglog.Off, Session: filepath.Base(st.Path), Budget: st.MaxBytes, Total: st.Total}}
	for i := len(st.Files) - 1; i >= 0; i-- {
		f := st.Files[i]
		out.Log.Sessions = append(out.Log.Sessions, DiagSession{ID: f.Name, Current: f.Open, Bytes: f.Bytes, Segments: 1})
	}
	if out.Log.Sessions == nil {
		out.Log.Sessions = []DiagSession{}
	}
	return out, nil
}

// DiagSetEnabled is the dialog's switch: on is the normal level, off is off. Both are recorded.
func (a *App) DiagSetEnabled(on bool) error {
	lv := diaglog.Off
	if on {
		lv = diaglog.Normal
	}
	return a.DiagSetLevel(lv.String())
}

// DiagSetLevel records the level (Preferences > General > Diagnostics) and applies it now.
func (a *App) DiagSetLevel(level string) error {
	lv, ok := diaglog.ParseLevel(level)
	if !ok {
		return fmt.Errorf("%q is not off, errors, normal or verbose", level)
	}
	if e, err := a.engine(); err == nil {
		return e.SetDiagLevel(lv)
	}
	dir, err := configDir()
	if err != nil {
		return err
	}
	if err := diaglog.RecordLevel(dir, engine.DiagFront, lv); err != nil {
		return err
	}
	a.diagLog().SetLevel(lv)
	return nil
}

// DiagClear deletes this client's log files.
func (a *App) DiagClear() error { return a.diagLog().Clear() }

// DiagView is the last n lines of the log that contain filter (any case).
func (a *App) DiagView(n int, filter string) ([]string, error) {
	n = min(max(n, 1), 5000)
	lines, err := a.diagLog().Tail(20000)
	if err != nil {
		return nil, err
	}
	f := strings.ToLower(strings.TrimSpace(filter))
	var out []string
	for _, s := range lines {
		if f == "" || strings.Contains(strings.ToLower(s), f) {
			out = append(out, s)
		}
	}
	if len(out) > n {
		out = out[len(out)-n:]
	}
	if out == nil {
		out = []string{}
	}
	return out, nil
}

// DiagLog writes one of the page's own entries: layer error (uncaught errors, unhandled
// rejections, console.error), warn or ui (console.warn), snapshot (the page's part of a snapshot
// asked for in the dialog), anything else (the page's environment) only at verbose. session is the engine's session id or "".
func (a *App) DiagLog(layer, session, text string) {
	l := a.diagLog()
	sev := diaglog.Debug
	switch layer {
	case "error":
		sev = diaglog.Error
	case "warn", "ui":
		sev = diaglog.Warn
	case "snapshot":
		sev = diaglog.Info
	}
	if !l.Keeps(sev) {
		return
	}
	// a stack the page joined with " | " goes on its own lines
	msg, rest, _ := strings.Cut(text, " | ")
	var stack []string
	if rest != "" {
		stack = strings.Split(rest, " | ")
	}
	l.Write(sev, "page", session, msg, stack)
}

// DiagSnapshot writes the sessions as they are now.
func (a *App) DiagSnapshot() error {
	l := a.diagLog()
	e, err := a.engine()
	if err != nil {
		return err
	}
	var parts []string
	list, _ := e.Sessions()
	for _, s := range list {
		parts = append(parts, s.ID+"="+s.State)
	}
	l.Write(diaglog.Info, "snapshot", "", fmt.Sprintf("sessions: %s", strings.Join(parts, " ")), nil)
	a.emit("diag-snapshot", map[string]string{"why": "asked"}) // the page adds its part (lib/diaglog.ts)
	return nil
}

// DiagSummary is the last few error entries (already redacted) for the issue form.
func (a *App) DiagSummary() []string {
	out := a.diagLog().Errors(8)
	if out == nil {
		out = []string{}
	}
	return out
}

// DiagZipOptions is what the walkthrough chose.
type DiagZipOptions struct {
	CurrentOnly bool   `json:"currentOnly"`
	Note        string `json:"note"`
	Dest        string `json:"dest"`
}

// DiagZipFile is one file of a saved zip.
type DiagZipFile struct {
	Name  string `json:"name"`
	Bytes int64  `json:"bytes"`
}

// DiagZipResult is the saved zip.
type DiagZipResult struct {
	Path       string        `json:"path"`
	Size       int64         `json:"size"`
	Files      []DiagZipFile `json:"files"`
	Redactions int64         `json:"redactions"`
}

// diagZipPrefix starts every diagnostics zip's name (DiagDeleteZip deletes nothing else).
const diagZipPrefix = "waypointmu-diagnostics-"

// DiagBuildZip writes the log (this client's files, or today's only), a README, the system facts
// and the note into a zip in the Downloads folder, or where a Save As dialog says (nil when the
// user cancelled it). Every line is redacted again on the way in. Nothing is uploaded.
func (a *App) DiagBuildZip(o DiagZipOptions, saveAs bool) (*DiagZipResult, error) {
	l := a.diagLog()
	if l == nil {
		return nil, errors.New("this client has no diagnostics log")
	}
	now := time.Now()
	name := diagZipPrefix + strings.NewReplacer("/", "-", " ", "-").Replace(version) + "-" + now.Format("20060102-1504") + ".zip"
	dest := filepath.Join(downloadsDir(), name)
	if saveAs {
		a.mu.RLock()
		ctx := a.ctx
		a.mu.RUnlock()
		if ctx == nil {
			return nil, errors.New("window is not ready")
		}
		p, err := wailsruntime.SaveFileDialog(ctx, wailsruntime.SaveDialogOptions{Title: "Save the diagnostics log", DefaultDirectory: downloadsDir(),
			DefaultFilename: name, Filters: []wailsruntime.FileFilter{{DisplayName: "Zip archives", Pattern: "*.zip"}}})
		if err != nil || p == "" {
			return nil, err
		}
		dest = p
	}
	return buildDiagZip(l, dest, o, a.diagSystemText(l), now)
}

func (a *App) diagSystemText(l *diaglog.Log) string {
	var b strings.Builder
	fmt.Fprintf(&b, "WaypointMU Client %s (commit %s, built %s)\n", version, buildCommit, buildTime)
	if ev := engineVersion(); ev != "" {
		fmt.Fprintf(&b, "engine: waypointmu %s\n", ev)
	}
	fmt.Fprintf(&b, "os/arch: %s/%s\ngo: %s\ncpus: %d\n", runtime.GOOS, runtime.GOARCH, runtime.Version(), runtime.NumCPU())
	fmt.Fprintf(&b, "diagnostics level: %s\n", l.Level())
	return b.String()
}

const diagReadme = `WaypointMU Client diagnostics log
=================================

This zip was made by Help > Send Diagnostics Log... in the WaypointMU Client.
It holds the client's own diagnostics log (errors, warnings, connections,
library and start-up events, crashes), the build and system facts, and your
note if you wrote one. Passwords, login lines, keys and tokens were replaced
by [redacted] when each line was written and again when this zip was made.
The log never holds what you typed or what a game sent you, but a script
error can quote a script's own text: look before you share it.
`

// buildDiagZip writes the zip (0600, a new file).
func buildDiagZip(l *diaglog.Log, dest string, o DiagZipOptions, system string, now time.Time) (*DiagZipResult, error) {
	st := l.Status()
	today := now.Format("20060102")
	f, err := os.OpenFile(dest, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, err
	}
	res := &DiagZipResult{Path: dest}
	zw := zip.NewWriter(f)
	fail := func(err error) (*DiagZipResult, error) {
		zw.Close()
		f.Close()
		os.Remove(dest)
		return nil, err
	}
	add := func(name, text string) error {
		clean, n := diaglog.RedactText(text)
		res.Redactions += int64(n)
		w, err := zw.Create(name)
		if err != nil {
			return err
		}
		if _, err := w.Write([]byte(clean)); err != nil {
			return err
		}
		res.Files = append(res.Files, DiagZipFile{Name: name, Bytes: int64(len(clean))})
		return nil
	}
	if err := add("README.txt", diagReadme); err != nil {
		return fail(err)
	}
	if err := add("system.txt", system); err != nil {
		return fail(err)
	}
	if note := strings.TrimSpace(o.Note); note != "" {
		if err := add("note.txt", note+"\n"); err != nil {
			return fail(err)
		}
	}
	for _, lf := range st.Files {
		if o.CurrentOnly && lf.Day != today {
			continue
		}
		b, err := os.ReadFile(filepath.Join(st.Folder, lf.Name))
		if err != nil {
			continue
		}
		if err := add("logs/"+lf.Name, string(b)); err != nil {
			return fail(err)
		}
	}
	if err := zw.Close(); err != nil {
		f.Close()
		os.Remove(dest)
		return nil, err
	}
	if err := f.Close(); err != nil {
		return nil, err
	}
	if fi, err := os.Stat(dest); err == nil {
		res.Size = fi.Size()
	}
	return res, nil
}

// DiagLogReveal shows a saved diagnostics zip in Finder (selected), Explorer (selected) or the
// freedesktop file manager (its folder).
func (a *App) DiagLogReveal(path string) error {
	if !strings.HasSuffix(strings.ToLower(path), ".zip") {
		return errors.New("not a diagnostics zip")
	}
	if st, err := os.Stat(path); err != nil || st.IsDir() {
		return errors.New("the diagnostics zip is no longer there")
	}
	return startShell(path, true)
}

// DiagDeleteZip deletes a diagnostics zip this dialog saved (a .zip whose name it gave).
func (a *App) DiagDeleteZip(path string) error {
	if !strings.HasPrefix(filepath.Base(path), diagZipPrefix) || !strings.HasSuffix(strings.ToLower(path), ".zip") {
		return errors.New("not a diagnostics zip")
	}
	return os.Remove(path)
}

// DiagOpenURL opens the project's issue form or issue list in the browser; other addresses are
// refused.
func (a *App) DiagOpenURL(url string) error {
	if !strings.HasPrefix(url, "https://github.com/"+bugReportRepo+"/issues") {
		return errors.New("not this project's issue page")
	}
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return errors.New("window is not ready")
	}
	wailsruntime.BrowserOpenURL(ctx, url)
	return nil
}
