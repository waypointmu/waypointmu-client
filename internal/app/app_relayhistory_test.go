// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/front/gui"
	"github.com/waypointmu/waypointmu/line"

	"github.com/waypointmu/waypointmu-client/internal/secrets"
	"github.com/waypointmu/waypointmu/app/attach"
)

func historyApp(t *testing.T) (*App, *attach.Spool, string) {
	t.Helper()
	a := &App{sec: secrets.NewMemory(), emitHook: func(string, any) {}}
	dir := t.TempDir()
	cfg, err := config.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	sp := a.openRelaySpool(cfg)
	s := attach.New(attach.Options{Config: cfg, Secrets: a.sec, Missing: missingSecret, Emit: a.emit, Version: "test", Spool: sp})
	t.Cleanup(s.Close)
	a.mu.Lock()
	a.cfg, a.att = cfg, s
	a.mu.Unlock()
	return a, sp, dir
}

func TestRelayHistorySettingsAndDefaults(t *testing.T) {
	a, sp, dir := historyApp(t)
	d := a.RelayHistorySettings()
	if !d.Enabled || d.TailLines != 5000 || d.MaxBytesPerWorld != 10<<20 || d.MaxBytesTotal != 100<<20 || d.RetentionDays != 30 {
		t.Fatalf("%+v", d)
	}
	if fi, err := os.Stat(filepath.Join(dir, attach.SpoolDir, attach.SpoolFile)); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("spool file: %v %v", fi, err)
	}
	d.Enabled, d.RetentionDays = false, 7
	if err := a.SetRelayHistorySettings(d); err != nil {
		t.Fatal(err)
	}
	if got := a.RelayHistorySettings(); got.Enabled || got.RetentionDays != 7 {
		t.Fatalf("%+v", got)
	}
	if sp.On() {
		t.Fatal("turning it off must stop the spool at once")
	}
}

func TestClearRelayHistoryWorldAndAll(t *testing.T) {
	a, sp, _ := historyApp(t)
	for _, k := range []string{"hold|w:alpha|1", "hold|w:beta|1", "hold|a:g.example:4000|beta|1"} {
		sp.Append(k, "s", 1, line.Line{Spans: []line.Span{{Text: "x"}}}, gui.KindGame)
	}
	if n, err := a.ClearRelayHistory("alpha"); err != nil || n != 1 {
		t.Fatalf("%d %v", n, err)
	}
	if n, err := a.ClearRelayHistory(""); err != nil || n != 0 {
		t.Fatalf("empty must clear nothing: %d %v", n, err)
	}
	if n, err := a.ClearRelayHistory("all"); err != nil || n != 2 {
		t.Fatalf("%d %v", n, err)
	}
	if ws, _ := sp.Tabs(); len(ws) != 0 {
		t.Fatalf("%+v", ws)
	}
}

func TestCorruptRelayHistoryFileIsSetAsideAtStart(t *testing.T) {
	a := &App{sec: secrets.NewMemory(), emitHook: func(string, any) {}}
	dir := t.TempDir()
	cfg, err := config.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, attach.SpoolDir), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, attach.SpoolDir, attach.SpoolFile), []byte("garbage garbage garbage garbage"), 0o600); err != nil {
		t.Fatal(err)
	}
	sp := a.openRelaySpool(cfg)
	defer sp.Close()
	if !sp.On() || len(sp.Quarantined()) != 1 {
		t.Fatalf("on %v quarantined %v", sp.On(), sp.Quarantined())
	}
}
