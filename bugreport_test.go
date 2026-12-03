// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"io"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func tinyPNG(t *testing.T) string {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewNRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(b.Bytes())
}

func TestBugReportContentsAcceptsOnlyTheKnownFiles(t *testing.T) {
	ok := []BugReportFile{{Name: "report.txt", Text: "it broke"}, {Name: "screenshot.png", Base64: tinyPNG(t)}}
	if _, err := bugReportContents(ok); err != nil {
		t.Fatal(err)
	}
	for name, files := range map[string][]BugReportFile{
		"empty":           nil,
		"no description":  {{Name: "diagnostics.txt", Text: "x"}},
		"unknown name":    {{Name: "report.txt", Text: "x"}, {Name: "../../etc/passwd", Text: "x"}},
		"a path":          {{Name: "report.txt", Text: "x"}, {Name: "sub/report.txt", Text: "x"}},
		"twice":           {{Name: "report.txt", Text: "x"}, {Name: "report.txt", Text: "y"}},
		"not a png":       {{Name: "report.txt", Text: "x"}, {Name: "screenshot.png", Base64: base64.StdEncoding.EncodeToString([]byte("GIF89a"))}},
		"bad base64":      {{Name: "report.txt", Text: "x"}, {Name: "screenshot.png", Base64: "!!"}},
		"report too long": {{Name: "report.txt", Text: strings.Repeat("x", 300<<10)}},
	} {
		if _, err := bugReportContents(files); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestWriteBugReportZipNeverOverwrites(t *testing.T) {
	dir := t.TempDir()
	files := []BugReportFile{{Name: "report.txt", Text: "summary"}, {Name: "diagnostics.txt", Text: "diag"}}
	data, err := bugReportContents(files)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 3, 13, 5, 0, 0, time.UTC)
	p1, err := writeBugReportZip(dir, now, files, data)
	if err != nil {
		t.Fatal(err)
	}
	p2, err := writeBugReportZip(dir, now, files, data)
	if err != nil {
		t.Fatal(err)
	}
	if p1 == p2 || !strings.HasPrefix(filepath.Base(p1), "waypointmu-bugreport-") || !strings.HasSuffix(p2, "-2.zip") {
		t.Fatalf("%s %s", p1, p2)
	}
	zr, err := zip.OpenReader(p1)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	var names []string
	for _, f := range zr.File {
		names = append(names, f.Name)
		rc, _ := f.Open()
		b, _ := io.ReadAll(rc)
		rc.Close()
		if f.Name == "report.txt" && string(b) != "summary" {
			t.Fatalf("report.txt: %q", b)
		}
	}
	if strings.Join(names, ",") != "report.txt,diagnostics.txt" {
		t.Fatal(names)
	}
}
