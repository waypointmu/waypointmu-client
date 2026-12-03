// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/itsnotyoutoday/waypointmu/devtools"
	"github.com/itsnotyoutoday/waypointmu/diaglog"
)

// testDiagLog is a log in a temporary data folder (never the user's ~/.wpmu).
func testDiagLog(t *testing.T) *diaglog.Log {
	t.Helper()
	l := diaglog.Open(diaglog.Config{Dir: diaglog.Dir(t.TempDir()), Front: "gui", Level: diaglog.Normal, Version: "test"})
	t.Cleanup(l.Close)
	return l
}

func TestBugReportAcceptsTheDiagLogAndTheCapture(t *testing.T) {
	var cap bytes.Buffer
	if err := devtools.WriteCapture(&cap, "test", time.Now(), nil); err != nil {
		t.Fatal(err)
	}
	files := []BugReportFile{
		{Name: "report.txt", Text: "it broke"},
		{Name: bugDiagLogName, Text: "2026-12-03 ERROR script connect bob hunter2\n"},
		{Name: bugCaptureName, Base64: base64.StdEncoding.EncodeToString(cap.Bytes())},
	}
	data, err := bugReportContents(files)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data[1]), "hunter2") {
		t.Fatalf("the log was not checked on the way out: %q", data[1])
	}
	bad := []BugReportFile{{Name: "report.txt", Text: "x"}, {Name: bugCaptureName, Base64: base64.StdEncoding.EncodeToString([]byte("not zstd"))}}
	if _, err := bugReportContents(bad); err == nil {
		t.Fatal("a capture that is not zstd was accepted")
	}
}

func TestPageErrorsGoToTheLogWithTheirStack(t *testing.T) {
	a := &App{dlog: testDiagLog(t)}
	a.DiagLog("error", "s1", "window.onerror: boom at app.js:1:2 TypeError: boom | at f (app.js:1:2) | at g (app.js:3:4)")
	a.DiagLog("session", "", "env web: ua=x") // verbose only
	a.DiagLog("ui", "", "console.warn: careful token=abcd1234")
	b, err := os.ReadFile(a.dlog.Path())
	if err != nil {
		t.Fatal(err)
	}
	s := string(b)
	if !strings.Contains(s, "ERROR page    s1: window.onerror: boom at app.js:1:2 TypeError: boom\n    at f (app.js:1:2)\n    at g (app.js:3:4)\n") {
		t.Fatalf("page error:\n%s", s)
	}
	if strings.Contains(s, "env web") || strings.Contains(s, "abcd1234") || !strings.Contains(s, "WARN  page    console.warn: careful token=") {
		t.Fatalf("levels or redaction:\n%s", s)
	}
}

func TestDiagZipHoldsTheLogRedactedAgain(t *testing.T) {
	l := testDiagLog(t)
	l.Errorf("script", "W", "boom")
	// a line an older build (or a hand edit) left with a secret in it
	f, _ := os.OpenFile(l.Path(), os.O_APPEND|os.O_WRONLY, 0)
	f.WriteString("old line: connect bob sekrit99\n")
	f.Close()
	dest := filepath.Join(t.TempDir(), "x.zip")
	res, err := buildDiagZip(l, dest, DiagZipOptions{Note: "my password is hunter22"}, "system facts\n", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	zr, err := zip.OpenReader(dest)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	var names []string
	all := ""
	for _, zf := range zr.File {
		names = append(names, zf.Name)
		rc, _ := zf.Open()
		b, _ := io.ReadAll(rc)
		rc.Close()
		all += string(b)
	}
	got := strings.Join(names, " ")
	if !strings.HasPrefix(got, "README.txt system.txt note.txt logs/gui-") {
		t.Fatalf("names %s", got)
	}
	if strings.Contains(all, "sekrit99") || strings.Contains(all, "hunter22") || !strings.Contains(all, "ERROR script  W: boom") {
		t.Fatalf("zip:\n%s", all)
	}
	if res.Redactions < 2 || res.Size == 0 {
		t.Fatalf("%+v", res)
	}
	if st, _ := os.Stat(dest); st.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v", st.Mode().Perm())
	}
}

func TestDiagDeleteAndOpenRefuseOthers(t *testing.T) {
	a := &App{}
	if err := a.DiagDeleteZip("/etc/passwd"); err == nil {
		t.Fatal("deleted a file that is not a diagnostics zip")
	}
	p := filepath.Join(t.TempDir(), "waypointmu-diagnostics-x.zip")
	os.WriteFile(p, []byte("z"), 0o600)
	if err := a.DiagDeleteZip(p); err != nil {
		t.Fatal(err)
	}
	if err := a.DiagOpenURL("https://example.org/issues"); err == nil {
		t.Fatal("opened another address")
	}
}

func TestCaptureListing(t *testing.T) {
	frames := []devtools.Frame{{T: 0, Session: "W", Dir: "in", Kind: "text", Text: "hello"}, {T: 0, Session: "W", Dir: "out", Kind: "text", Text: "conn", Redacted: true}}
	n := 0
	s := captureListing(frames, &n)
	if !strings.HasPrefix(s, "2 frames") || !strings.Contains(s, " W <- ") || !strings.Contains(s, " W -> ") || n != 1 {
		t.Fatalf("%d %q", n, s)
	}
}
