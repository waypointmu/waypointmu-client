// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"encoding/json"
	"net"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/itsnotyoutoday/waypointmu-client/internal/config"
)

func TestParseHelpArgs(t *testing.T) {
	h, ok := parseHelpArgs([]string{"--window=help", "--sock=/tmp/x.sock", "--topic=/def", "--geom=10,20,800,600"})
	if !ok || h.sock != "/tmp/x.sock" || h.topic != "/def" || !h.geom.Valid || h.geom.X != 10 || h.geom.Height != 600 {
		t.Fatalf("%+v %v", h, ok)
	}
	if _, ok := parseHelpArgs([]string{"-psn_0_123"}); ok {
		t.Fatal("a plain start is not the help window")
	}
	if _, ok := parseHelpArgs([]string{"--window=help"}); ok {
		t.Fatal("no socket, no help window")
	}
}

// The socket's name is short (unix socket paths are limited) and one per data folder.
func TestHelpSocket(t *testing.T) {
	a, b := helpSocket("/Users/x/.wpmu"), helpSocket("/Users/y/.wpmu")
	if a == b || len(filepath.Base(a)) > 40 || !strings.HasSuffix(a, ".sock") {
		t.Fatalf("%q %q", a, b)
	}
}

// What the help window sends reaches the main window: an example is inserted (never run), and the
// window's place is saved.
func TestHelpChannel(t *testing.T) {
	dir := t.TempDir()
	cfg, err := config.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	a := NewApp()
	a.cfg = cfg
	main, help := net.Pipe()
	done := make(chan struct{})
	go func() { a.readHelp(main); close(done) }()
	text := "/def hi = /echo hi"
	b, _ := json.Marshal(helpMsg{Insert: &text})
	help.Write(append(b, '\n'))
	b, _ = json.Marshal(helpMsg{Geom: &config.Window{X: 5, Y: 6, Width: 700, Height: 500}})
	help.Write(append(b, '\n'))
	help.Close()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("readHelp did not end with the connection")
	}
	if g := cfg.HelpWindow(); !g.Valid || g.Width != 700 || g.X != 5 {
		t.Fatalf("geometry %+v", g)
	}
}
