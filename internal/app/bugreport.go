// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"github.com/waypointmu/waypointmu-client/internal/platform"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/waypointmu/waypointmu/devtools"
	"github.com/waypointmu/waypointmu/diaglog"
)

// Tools > Report a Bug... (frontend BugReportDialog.tsx; waypointmu docs/design/20-bug-reports.md).
// The page gathers the report and shows the user everything in it; these methods only capture the
// window when asked and write the zip the user confirmed. Nothing is uploaded: the page opens the
// prefilled issue form in the browser and the user attaches the zip there.

// bugReportRepo is where this client's issues are filed (.github/ISSUE_TEMPLATE/bug-report.yml).
const bugReportRepo = "waypointmu/waypointmu-client"

// BugReportInfo is what the dialog needs to know about this build and system.
type BugReportInfo struct {
	Repo       string `json:"repo"`
	Version    string `json:"version"`
	Commit     string `json:"commit"`
	OS         string `json:"os"`
	Arch       string `json:"arch"`
	CanCapture bool   `json:"canCapture"` // a window screenshot is possible on this system
	Folder     string `json:"folder"`     // where the zip will be written
	// the private route, for the review step's sentence (app_dlog.go)
	ContactName string `json:"contactName"`
	ContactHost string `json:"contactHost"`
	ContactPort int    `json:"contactPort"`
}

// BugReportFile is one file of the zip, from the page: text, or a PNG as base64.
type BugReportFile struct {
	Name   string `json:"name"`
	Text   string `json:"text,omitempty"`
	Base64 string `json:"base64,omitempty"`
}

// bugReportFiles are the only names a report may hold, with their size limits.
var bugReportFiles = map[string]int{
	"report.txt":      256 << 10,
	"diagnostics.txt": 1 << 20,
	bugDiagLogName:    diaglog.ReportMaxBytes + 4<<10,
	bugCaptureName:    64 << 20,
	"screenshot.png":  32 << 20,
}

// The diagnostics log and the DevTools capture, as the zip names them.
const (
	bugDiagLogName = "diaglog.txt"
	bugCaptureName = "devtools-capture" + devtools.CaptureExt
)

// bugCaptureListMax is how many frames the review step lists (the file holds them all).
const bugCaptureListMax = 4000

// BugReportInfo describes the build, the system and where the zip goes.
func (a *App) BugReportInfo() BugReportInfo {
	return BugReportInfo{Repo: bugReportRepo, Version: version, Commit: buildCommit, OS: runtime.GOOS, Arch: runtime.GOARCH,
		CanCapture: captureSupported(), Folder: downloadsDir(),
		ContactName: contactName, ContactHost: contactHost, ContactPort: contactPort}
}

// BugReportExtras are the report's optional attachments as they would go in: the diagnostics
// log's last day and the DevTools capture, with the text the review step shows for each.
type BugReportExtras struct {
	DiagLog   string `json:"diagLog"`   // diaglog.txt ("" when there is none)
	DiagLogNo string `json:"diagLogNo"` // why there is none
	// the capture: offered when the ring holds frames; ticked by default only while recording
	Capture        string `json:"capture"`        // the .wpcap.zst file, base64 ("" when there is none)
	CaptureList    string `json:"captureList"`    // its frames as text, for the review step
	CaptureFrames  int    `json:"captureFrames"`  // frames in it
	CaptureNo      string `json:"captureNo"`      // why there is none
	Recording      bool   `json:"recording"`      // DevTools keeps recording while closed
	CaptureRedacts int    `json:"captureRedacts"` // frames whose secret was hidden at the source
}

// BugReportExtras gathers the optional attachments.
func (a *App) BugReportExtras() BugReportExtras {
	var x BugReportExtras
	switch l := a.diagLog(); {
	case l == nil:
		x.DiagLogNo = "This client has no diagnostics log."
	case l.Level() == diaglog.Off:
		x.DiagLogNo = "The diagnostics log is off (Preferences > General > Diagnostics)."
	default:
		if x.DiagLog = l.ReportText(); x.DiagLog == "" {
			x.DiagLogNo = fmt.Sprintf("Nothing was written to the diagnostics log in the last %d hours.", diaglog.ReportHours)
		}
	}
	e, err := a.engine()
	if err != nil {
		x.CaptureNo = "The engine is not running."
		return x
	}
	h := e.DevTools()
	x.Recording = h.Recording()
	frames := h.Frames("")
	if len(frames) == 0 {
		if x.Recording {
			x.CaptureNo = "DevTools is recording, but nothing has been captured yet."
		} else {
			x.CaptureNo = "DevTools has captured nothing. To include a capture, open Tools > Developer Tools, turn on Keep recording when closed in Network, and make the problem happen again."
		}
		return x
	}
	var buf bytes.Buffer
	if err := h.Export(&buf, ""); err != nil {
		x.CaptureNo = "The capture could not be written: " + err.Error()
		return x
	}
	x.Capture = base64.StdEncoding.EncodeToString(buf.Bytes())
	x.CaptureFrames = len(frames)
	x.CaptureList = captureListing(frames, &x.CaptureRedacts)
	return x
}

// captureListing is the capture's frames, one line each: time, world, direction, what it is.
func captureListing(frames []devtools.Frame, redacted *int) string {
	var b strings.Builder
	fmt.Fprintf(&b, "%d frames (the file is compressed; this is what it holds, one line a frame)\n", len(frames))
	shown := frames
	if len(shown) > bugCaptureListMax {
		shown = shown[len(shown)-bugCaptureListMax:]
		fmt.Fprintf(&b, "(the first %d frames are not listed here; they are in the file)\n", len(frames)-bugCaptureListMax)
	}
	for _, f := range frames {
		if f.Redacted {
			*redacted++
		}
	}
	for _, f := range shown {
		dir := "<-"
		if f.Dir == "out" {
			dir = "->"
		}
		fmt.Fprintf(&b, "%s %s %s %s\n", time.UnixMilli(f.T).Format("15:04:05.000"), f.Session, dir, devtools.Printable(devtools.Summary(f)))
	}
	return b.String()
}

func captureSupported() bool { return runtime.GOOS == "darwin" || runtime.GOOS == "windows" }

// CaptureWindow returns a PNG of the window as the user sees it, base64-encoded. Only the dialog's
// "Take screenshot" (and the WAYPOINTMU_SCREENSHOT developer aid) call it.
func (a *App) CaptureWindow() (string, error) {
	png, err := platform.CaptureWindowPNG()
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(png), nil
}

// SaveBugReport writes the files the user confirmed into waypointmu-bugreport-<version>-<date>.zip
// in the Downloads folder, shows it in the file manager when reveal is set, and returns its path.
func (a *App) SaveBugReport(files []BugReportFile, reveal bool) (string, error) {
	data, err := bugReportContents(files)
	if err != nil {
		return "", err
	}
	dir := downloadsDir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	path, err := writeBugReportZip(dir, time.Now(), files, data)
	if err != nil {
		return "", err
	}
	if reveal {
		_ = startShell(path, true) // the zip is written; a file manager that does not open is no failure
	}
	return path, nil
}

// bugReportContents checks the files (known names, each once, within limits, a real PNG) and
// decodes them.
func bugReportContents(files []BugReportFile) ([][]byte, error) {
	if len(files) == 0 {
		return nil, errors.New("the report is empty")
	}
	seen := map[string]bool{}
	out := make([][]byte, len(files))
	for i, f := range files {
		limit, ok := bugReportFiles[f.Name]
		if !ok {
			return nil, fmt.Errorf("%q is not a file a bug report holds", f.Name)
		}
		if seen[f.Name] {
			return nil, fmt.Errorf("%s twice", f.Name)
		}
		seen[f.Name] = true
		var b []byte
		switch {
		case strings.HasSuffix(f.Name, ".png"), f.Name == bugCaptureName:
			var err error
			if b, err = base64.StdEncoding.DecodeString(f.Base64); err != nil {
				return nil, fmt.Errorf("%s: %w", f.Name, err)
			}
			magic, what := []byte("\x89PNG\r\n\x1a\n"), "a PNG image"
			if f.Name == bugCaptureName {
				magic, what = []byte{0x28, 0xb5, 0x2f, 0xfd}, "a DevTools capture" // zstd
			}
			if !bytes.HasPrefix(b, magic) {
				return nil, fmt.Errorf("%s is not %s", f.Name, what)
			}
		case f.Name == bugDiagLogName:
			// the page shows the log as it came from BugReportExtras; check it once more on the way out
			clean, _ := diaglog.RedactText(f.Text)
			b = []byte(clean)
		default:
			b = []byte(f.Text)
		}
		if len(b) > limit {
			return nil, fmt.Errorf("%s is larger than %d KB", f.Name, limit>>10)
		}
		out[i] = b
	}
	if !seen["report.txt"] {
		return nil, errors.New("the report has no description")
	}
	return out, nil
}

// writeBugReportZip creates the zip under a name nobody has taken (-2, -3... when needed).
func writeBugReportZip(dir string, now time.Time, files []BugReportFile, data [][]byte) (string, error) {
	base := "waypointmu-bugreport-" + strings.NewReplacer("/", "-", " ", "-").Replace(version) + "-" + now.Format("20060102-1504")
	for i := 1; i < 1000; i++ {
		name := base + ".zip"
		if i > 1 {
			name = fmt.Sprintf("%s-%d.zip", base, i)
		}
		path := filepath.Join(dir, name)
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if errors.Is(err, os.ErrExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		zw := zip.NewWriter(f)
		for j, bf := range files {
			w, err := zw.Create(bf.Name)
			if err == nil {
				_, err = w.Write(data[j])
			}
			if err != nil {
				zw.Close()
				f.Close()
				os.Remove(path)
				return "", err
			}
		}
		if err := zw.Close(); err != nil {
			f.Close()
			os.Remove(path)
			return "", err
		}
		return path, f.Close()
	}
	return "", errors.New("no free file name in " + dir)
}

// downloadsDir is the user's Downloads folder, or the home folder without one.
func downloadsDir() string {
	h, err := os.UserHomeDir()
	if err != nil || h == "" {
		return os.TempDir()
	}
	if d := filepath.Join(h, "Downloads"); isDir(d) {
		return d
	}
	return h
}

func isDir(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.IsDir()
}
