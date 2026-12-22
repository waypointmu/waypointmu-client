// SPDX-License-Identifier: GPL-3.0-or-later

package app

// helpwin.go: the help browser in a window of its own. Wails v2 has one native window per
// process, so the help window is a second process of the same executable, started with
// --window=help. The main window talks to it over a local socket (a unix socket; AF_UNIX works on
// Windows 10 1803 and later too), one JSON object per line:
//
//	main -> help   {"topic": "..."}                 show a topic (the window is reused)
//	help -> main   {"insert": "..."}                put a command on the active world's input line
//	help -> main   {"geom": {"x":..,"y":..,"width":..,"height":..}}   where the window is (saved)
//
// The help process quits when the main window's connection closes (the main app quit) or when
// nobody connects to it. It never runs anything itself: a command from a help page is only
// inserted into the main window's input line.

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/waypointmu/waypointmu-client/internal/platform"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/app/engine"
)

// helpMsg is one line on the help channel.
type helpMsg struct {
	Topic  *string        `json:"topic,omitempty"`
	Insert *string        `json:"insert,omitempty"`
	Geom   *config.Window `json:"geom,omitempty"`
	Win    *winMsg        `json:"win,omitempty"` // the window list (winlist.go)
}

// helpSocket is the channel's address for a data folder: short (unix socket paths are limited to
// about 100 bytes), in the temporary folder, one per data folder.
func helpSocket(dataDir string) string {
	sum := sha256.Sum256([]byte(dataDir))
	return filepath.Join(os.TempDir(), "wpmu-help-"+hex.EncodeToString(sum[:6])+".sock")
}

// helpArgs are the help process's flags: --window=help --sock=<path> --topic=<query> --geom=x,y,w,h --data=<dir>.
type helpArgs struct {
	sock, topic string
	data        string // the data folder: where the help package is installed
	geom        config.Window
}

func parseHelpArgs(args []string) (helpArgs, bool) {
	var h helpArgs
	isHelp := false
	for _, a := range args {
		k, v, _ := strings.Cut(strings.TrimLeft(a, "-"), "=")
		switch k {
		case "window":
			isHelp = v == "help"
		case "sock":
			h.sock = v
		case "topic":
			h.topic = v
		case "data":
			h.data = v
		case "geom":
			f := strings.Split(v, ",")
			if len(f) == 4 {
				var n [4]int
				for i := range f {
					n[i], _ = strconv.Atoi(f[i])
				}
				h.geom = config.Window{X: n[0], Y: n[1], Width: n[2], Height: n[3], Valid: n[2] > 0 && n[3] > 0}
			}
		}
	}
	return h, isHelp && h.sock != ""
}

// ---- the help process ----

// HelpApp is bound to the help window as window.go.main.HelpApp.
type HelpApp struct {
	args helpArgs
	mu   sync.Mutex
	wmu  sync.Mutex // one message at a time on conn
	ctx  context.Context
	conn net.Conn
	win  winChild
}

// InitialTopic is what the window shows first.
func (h *HelpApp) InitialTopic() string { return h.args.topic }

// HelpPackage is the installed help package, which the window builds its pages from (frontend help/load.ts).
func (h *HelpApp) HelpPackage() engine.HelpPackage {
	return engine.ReadHelpPackage(h.args.data, version)
}

// Insert puts a help example on the main window's input line (never runs it).
func (h *HelpApp) Insert(text string) error {
	return h.send(helpMsg{Insert: &text})
}

func (h *HelpApp) send(m helpMsg) error {
	h.mu.Lock()
	c := h.conn
	h.mu.Unlock()
	if c == nil {
		return errors.New("the main window is not connected")
	}
	b, _ := json.Marshal(m)
	h.wmu.Lock()
	defer h.wmu.Unlock()
	_, err := c.Write(append(b, '\n'))
	return err
}

// CycleWindow is Ctrl-` in the page (Windows, Linux): the next (dir > 0) or previous window of the app.
func (h *HelpApp) CycleWindow(dir int) { h.win.cycleWindow(dir) }

// SetWindowTitle is the window's title in the app's window list.
func (h *HelpApp) SetWindowTitle(title string) { h.win.setTitle(title) }

func runHelpWindow(a helpArgs) {
	_ = os.Remove(a.sock)
	ln, err := net.Listen("unix", a.sock)
	if err != nil {
		slog.Error("help window", "err", err)
		os.Exit(1)
	}
	defer func() { ln.Close(); _ = os.Remove(a.sock) }()
	h := &HelpApp{args: a}
	h.win = winChild{kind: "help", title: appName + " Help", pid: os.Getpid(),
		send: func(m winMsg) error { return h.send(helpMsg{Win: &m}) }}
	platform.HelpProcessAccessory() // macOS: no second Dock icon for the help window
	w, ht := 900, 680
	if a.geom.Valid && a.geom.Width >= 400 && a.geom.Height >= 300 {
		w, ht = a.geom.Width, a.geom.Height
	}
	err = wails.Run(&options.App{
		Title:            appName + " Help",
		Width:            w,
		Height:           ht,
		MinWidth:         400,
		MinHeight:        300,
		BackgroundColour: &options.RGBA{R: bgR, G: bgG, B: bgB, A: 255},
		AssetServer:      &assetserver.Options{Assets: assets},
		Menu:             childMenu(ctxGetter(&h.mu, &h.ctx)),
		OnStartup: func(ctx context.Context) {
			h.mu.Lock()
			h.ctx = ctx
			h.mu.Unlock()
			h.win.front = func() { frontChild(ctx) }
			setWinHandler(&h.win)
			go h.serve(ctx, ln)
		},
		OnDomReady: func(ctx context.Context) {
			if a.geom.Valid {
				ApplyWindow(ctx, a.geom, 400, 300)
			}
		},
		OnBeforeClose: func(ctx context.Context) bool {
			x, y := wailsruntime.WindowGetPosition(ctx)
			ww, hh := wailsruntime.WindowGetSize(ctx)
			g := SafeWindow(ctx, config.Window{X: x, Y: y, Width: ww, Height: hh, Valid: true}, 400, 300)
			_ = h.send(helpMsg{Geom: &g})
			return false
		},
		Bind:  []any{Bound(h)},
		Linux: &linux.Options{Icon: appIcon, ProgramName: "waypointmu-client"},
	})
	if err != nil {
		slog.Error("help window", "err", err)
		os.Exit(1)
	}
}

// serve takes the main window's connection: topics show, and the end of it ends the help window.
func (h *HelpApp) serve(ctx context.Context, ln net.Listener) {
	accepted := make(chan net.Conn, 1)
	go func() {
		c, err := ln.Accept()
		if err == nil {
			accepted <- c
		}
	}()
	var c net.Conn
	select {
	case c = <-accepted:
	case <-time.After(20 * time.Second):
		wailsruntime.Quit(ctx) // nobody asked for it
		return
	}
	h.mu.Lock()
	h.conn = c
	h.mu.Unlock()
	h.win.hello()
	sc := bufio.NewScanner(c)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		var m helpMsg
		if json.Unmarshal(sc.Bytes(), &m) != nil {
			continue
		}
		if m.Win != nil {
			h.win.handle(*m.Win)
		}
		if m.Topic == nil {
			continue
		}
		wailsruntime.EventsEmit(ctx, "help-topic", *m.Topic)
		wailsruntime.WindowShow(ctx)
		wailsruntime.WindowUnminimise(ctx)
		platform.ActivateProcess()
	}
	wailsruntime.Quit(ctx) // the main app quit
}

// ---- the main window's side ----

type helpClient struct {
	mu   sync.Mutex
	wmu  sync.Mutex // one message at a time on conn
	conn net.Conn
	cmd  *exec.Cmd
}

// OpenHelpWindow shows a help topic ("" = the home page; a TF-style name or search words work as
// with /help) in the help window, starting it when it is not open.
func (a *App) OpenHelpWindow(topic string) error {
	cfg, err := a.config()
	if err != nil {
		return err
	}
	hc := &a.help
	hc.mu.Lock()
	defer hc.mu.Unlock()
	if hc.conn != nil {
		hc.wmu.Lock()
		err := writeHelp(hc.conn, helpMsg{Topic: &topic})
		hc.wmu.Unlock()
		if err == nil {
			return nil
		}
		hc.conn.Close()
		hc.conn = nil
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	sock := helpSocket(cfg.Dir())
	args := []string{"--window=help", "--sock=" + sock, "--topic=" + topic, "--data=" + cfg.Dir()}
	if g := cfg.HelpWindow(); g.Valid {
		args = append(args, fmt.Sprintf("--geom=%d,%d,%d,%d", g.X, g.Y, g.Width, g.Height))
	}
	cmd := exec.Command(exe, args...)
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("help window: %w", err)
	}
	go func() { _ = cmd.Wait() }()
	hc.cmd = cmd
	var conn net.Conn
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); time.Sleep(100 * time.Millisecond) {
		if conn, err = net.Dial("unix", sock); err == nil {
			break
		}
	}
	if conn == nil {
		return fmt.Errorf("help window did not start: %v", err)
	}
	hc.conn = conn
	go a.readHelp(conn)
	return nil
}

func writeHelp(c net.Conn, m helpMsg) error {
	b, _ := json.Marshal(m)
	_ = c.SetWriteDeadline(time.Now().Add(2 * time.Second))
	_, err := c.Write(append(b, '\n'))
	return err
}

// readHelp takes what the help window sends: an example to insert into the active input line,
// and the window's place when it closes.
func (a *App) readHelp(c net.Conn) {
	peer := a.winPeer("help", func(m winMsg) error {
		a.help.wmu.Lock()
		defer a.help.wmu.Unlock()
		return writeHelp(c, helpMsg{Win: &m})
	})
	defer peer.closed()
	sc := bufio.NewScanner(c)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		var m helpMsg
		if json.Unmarshal(sc.Bytes(), &m) != nil {
			continue
		}
		if m.Win != nil {
			peer.handle(*m.Win)
		}
		if m.Insert != nil {
			a.emit("input", map[string]string{"text": *m.Insert})
		}
		if m.Geom != nil {
			if cfg, err := a.config(); err == nil {
				_ = cfg.SaveHelpWindow(*m.Geom)
			}
		}
	}
	a.help.mu.Lock()
	if a.help.conn == c {
		a.help.conn = nil
	}
	a.help.mu.Unlock()
}

// closeHelp ends the help window with the main app.
func (a *App) closeHelp() {
	a.help.mu.Lock()
	defer a.help.mu.Unlock()
	if a.help.conn != nil {
		a.help.conn.Close()
		a.help.conn = nil
	}
}
