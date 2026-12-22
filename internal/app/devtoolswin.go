// SPDX-License-Identifier: GPL-3.0-or-later

package app

// devtoolswin.go: DevTools popped out of the main window into an OS window of its own. As with
// the help window (helpwin.go), Wails v2 has one window per process, so it is a second process of
// the same executable (--window=devtools). It has no engine: its page calls the same DevTools*
// methods as the docked panel, on DevToolsApp, which forwards them to the main window over a
// private unix socket (mode 0600), one JSON object per line:
//
//	devtools -> main  {"id":1,"method":"Eval","args":["lua","mygame","1+1"]}
//	main -> devtools  {"id":1,"result":{...}}  or  {"id":1,"error":"..."}
//	main -> devtools  {"msgs":[...]}            the hub's messages, batched
//	devtools -> main  {"geom":{...}}            where the window was, when it closes
//	main -> devtools  {"dbg":{target,msg}}      a debug protocol answer or event (debugger.go)
//
// Closing the window docks DevTools in the main window again ("devtools-docked").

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
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/waypointmu/waypointmu-client/internal/debugroute"
	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/devtools"
)

type dtWire struct {
	ID     int             `json:"id,omitempty"`
	Method string          `json:"method,omitempty"`
	Args   []any           `json:"args,omitempty"`
	Result json.RawMessage `json:"result,omitempty"`
	Error  string          `json:"error,omitempty"`
	Msgs   []devtools.Msg  `json:"msgs,omitempty"`
	Geom   *config.Window  `json:"geom,omitempty"`
	Dbg    *debugroute.Out `json:"dbg,omitempty"`
	Win    *winMsg         `json:"win,omitempty"` // the window list (winlist.go)
}

func devtoolsSocket(dataDir string) string {
	sum := sha256.Sum256([]byte("devtools:" + dataDir))
	return filepath.Join(os.TempDir(), "wpmu-devtools-"+hex.EncodeToString(sum[:6])+".sock")
}

// parseDevtoolsArgs reads --window=devtools --sock=<path> [--geom=x,y,w,h].
func parseDevtoolsArgs(args []string) (helpArgs, bool) {
	is := false
	for _, a := range args {
		if k, v, _ := strings.Cut(strings.TrimLeft(a, "-"), "="); k == "window" {
			is = v == "devtools"
		}
	}
	h, _ := parseHelpArgs(append(args, "--window=help"))
	return h, is && h.sock != ""
}

// ---- the pop-out process ----

// DevToolsApp is bound to the pop-out window as window.go.main.DevToolsApp: the same methods as
// the docked panel's, forwarded to the main window.
type DevToolsApp struct {
	mu      sync.Mutex
	wmu     sync.Mutex // one message at a time on conn
	ctx     context.Context
	conn    net.Conn
	next    int
	waiting map[int]chan dtWire
	win     winChild
}

// write sends one message to the main window.
func (d *DevToolsApp) write(m dtWire) error {
	d.mu.Lock()
	c := d.conn
	d.mu.Unlock()
	if c == nil {
		return errors.New("the main window is not connected")
	}
	b, _ := json.Marshal(m)
	d.wmu.Lock()
	defer d.wmu.Unlock()
	_, err := c.Write(append(b, '\n'))
	return err
}

// CycleWindow is Ctrl-` in the page (Windows, Linux): the next (dir > 0) or previous window of the app.
func (d *DevToolsApp) CycleWindow(dir int) { d.win.cycleWindow(dir) }

func (d *DevToolsApp) call(method string, out any, args ...any) error {
	d.mu.Lock()
	c := d.conn
	d.next++
	id := d.next
	ch := make(chan dtWire, 1)
	d.waiting[id] = ch
	d.mu.Unlock()
	if c == nil {
		return errors.New("the main window is not connected")
	}
	if err := d.write(dtWire{ID: id, Method: method, Args: args}); err != nil {
		return err
	}
	select {
	case r := <-ch:
		if r.Error != "" {
			return errors.New(r.Error)
		}
		if out != nil && len(r.Result) > 0 {
			return json.Unmarshal(r.Result, out)
		}
		return nil
	case <-time.After(30 * time.Second):
		return errors.New("the main window did not answer")
	}
}

func (d *DevToolsApp) DevToolsAttach() (devtools.Snapshot, error) {
	var s devtools.Snapshot
	err := d.call("Attach", &s)
	return s, err
}
func (d *DevToolsApp) DevToolsDetach() { _ = d.call("Detach", nil) }
func (d *DevToolsApp) DevToolsEval(lang, session, code string) devtools.Result {
	var r devtools.Result
	if err := d.call("Eval", &r, lang, session, code); err != nil {
		return devtools.Result{Lang: lang, Session: session, Code: code, Error: &devtools.ScriptError{Message: err.Error()}}
	}
	return r
}
func (d *DevToolsApp) DevToolsClear(panel string)   { _ = d.call("Clear", nil, panel) }
func (d *DevToolsApp) DevToolsSetRecording(on bool) { _ = d.call("SetRecording", nil, on) }
func (d *DevToolsApp) DevToolsWorlds() []string     { var w []string; _ = d.call("Worlds", &w); return w }
func (d *DevToolsApp) DevToolsDock()                { wailsruntime.Quit(d.ctx) }
func (d *DevToolsApp) DebugSend(target, raw string) { _ = d.call("Debug", nil, target, raw) }
func (d *DevToolsApp) DevToolsPopOut() error        { return nil } // already out
func (d *DevToolsApp) DevToolsExport(session string) (string, error) {
	path, err := wailsruntime.SaveFileDialog(d.ctx, wailsruntime.SaveDialogOptions{
		Title:           "Export capture",
		DefaultFilename: devtools.CaptureName(session, time.Now()),
		Filters:         []wailsruntime.FileFilter{{DisplayName: "WaypointMU captures (*.wpcap.zst)", Pattern: "*.wpcap.zst"}},
	})
	if err != nil || path == "" {
		return "", err
	}
	return path, d.call("Export", nil, session, path)
}

func runDevtoolsWindow(a helpArgs) {
	_ = os.Remove(a.sock)
	ln, err := net.Listen("unix", a.sock)
	if err != nil {
		slog.Error("devtools window", "err", err)
		os.Exit(1)
	}
	_ = os.Chmod(a.sock, 0o600)
	defer func() { ln.Close(); _ = os.Remove(a.sock) }()
	d := &DevToolsApp{waiting: map[int]chan dtWire{}}
	d.win = winChild{kind: "devtools", title: appName + " Developer Tools", pid: os.Getpid(),
		send: func(m winMsg) error { return d.write(dtWire{Win: &m}) }}
	platform.HelpProcessAccessory()
	w, h := 760, 640
	if a.geom.Valid && a.geom.Width >= 360 && a.geom.Height >= 300 {
		w, h = a.geom.Width, a.geom.Height
	}
	err = wails.Run(&options.App{
		Title:            appName + " Developer Tools",
		Width:            w,
		Height:           h,
		MinWidth:         360,
		MinHeight:        300,
		BackgroundColour: &options.RGBA{R: bgR, G: bgG, B: bgB, A: 255},
		AssetServer:      &assetserver.Options{Assets: assets},
		Menu:             childMenu(ctxGetter(&d.mu, &d.ctx)),
		OnStartup: func(ctx context.Context) {
			d.mu.Lock()
			d.ctx = ctx
			d.mu.Unlock()
			d.win.front = func() { frontChild(ctx) }
			setWinHandler(&d.win)
			go d.serve(ctx, ln)
		},
		OnDomReady: func(ctx context.Context) {
			if a.geom.Valid {
				ApplyWindow(ctx, a.geom, 360, 300)
			}
		},
		OnBeforeClose: func(ctx context.Context) bool {
			x, y := wailsruntime.WindowGetPosition(ctx)
			ww, hh := wailsruntime.WindowGetSize(ctx)
			g := SafeWindow(ctx, config.Window{X: x, Y: y, Width: ww, Height: hh, Valid: true}, 360, 300)
			_ = d.write(dtWire{Geom: &g})
			return false
		},
		Bind:  []any{Bound(d)},
		Linux: &linux.Options{Icon: appIcon, ProgramName: "waypointmu-client"},
	})
	if err != nil {
		slog.Error("devtools window", "err", err)
		os.Exit(1)
	}
}

// serve takes the main window's one connection; replies go to the waiting calls, message batches
// to the page. The end of the connection (the main app quit) ends the window.
func (d *DevToolsApp) serve(ctx context.Context, ln net.Listener) {
	accepted := make(chan net.Conn, 1)
	go func() {
		if c, err := ln.Accept(); err == nil {
			accepted <- c
		}
	}()
	var c net.Conn
	select {
	case c = <-accepted:
	case <-time.After(20 * time.Second):
		wailsruntime.Quit(ctx)
		return
	}
	ln.Close() // the first connection is the only one accepted
	d.mu.Lock()
	d.conn = c
	d.mu.Unlock()
	d.win.hello()
	sc := bufio.NewScanner(c)
	sc.Buffer(make([]byte, 64<<10), 64<<20)
	for sc.Scan() {
		var m dtWire
		if json.Unmarshal(sc.Bytes(), &m) != nil {
			continue
		}
		if m.Win != nil {
			d.win.handle(*m.Win)
			continue
		}
		if m.Msgs != nil {
			wailsruntime.EventsEmit(ctx, "devtools", m.Msgs)
			continue
		}
		if m.Dbg != nil {
			wailsruntime.EventsEmit(ctx, "debug", *m.Dbg)
			continue
		}
		d.mu.Lock()
		ch := d.waiting[m.ID]
		delete(d.waiting, m.ID)
		d.mu.Unlock()
		if ch != nil {
			ch <- m
		}
	}
	wailsruntime.Quit(ctx)
}

// ---- the main window's side ----

type devtoolsPop struct {
	conn   net.Conn
	detach func()
	wmu    sync.Mutex
}

func (p *devtoolsPop) send(m dtWire) {
	b, err := json.Marshal(m)
	if err != nil {
		return
	}
	p.wmu.Lock()
	defer p.wmu.Unlock()
	_ = p.conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
	_, _ = p.conn.Write(append(b, '\n'))
}

// DevToolsPopOut moves DevTools into its own window. The docked panel hides ("devtools-popped")
// and comes back when that window closes ("devtools-docked").
func (a *App) DevToolsPopOut() error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	cfg, err := a.config()
	if err != nil {
		return err
	}
	a.dtv.mu.Lock()
	if a.dtv.pop != nil {
		a.dtv.mu.Unlock()
		return nil
	}
	a.dtv.mu.Unlock()
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	sock := devtoolsSocket(cfg.Dir())
	args := []string{"--window=devtools", "--sock=" + sock}
	if g := cfg.DevToolsWindow(); g.Valid {
		args = append(args, fmt.Sprintf("--geom=%d,%d,%d,%d", g.X, g.Y, g.Width, g.Height))
	}
	cmd := exec.Command(exe, args...)
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("devtools window: %w", err)
	}
	go func() { _ = cmd.Wait() }()
	var conn net.Conn
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); time.Sleep(100 * time.Millisecond) {
		if conn, err = net.Dial("unix", sock); err == nil {
			break
		}
	}
	if conn == nil {
		return fmt.Errorf("devtools window did not start: %v", err)
	}
	p := &devtoolsPop{conn: conn}
	a.dtv.mu.Lock()
	a.dtv.pop = p
	a.dtv.mu.Unlock()
	a.emit("devtools-popped", true)
	go a.servePop(p, e)
	return nil
}

func (a *App) servePop(p *devtoolsPop, e interface{ DevTools() *devtools.Hub }) {
	h := e.DevTools()
	var mu sync.Mutex
	var pending []devtools.Msg
	var timer *time.Timer
	var amu sync.Mutex // p.detach: the requests run on goroutines of their own
	attach := func() {
		amu.Lock()
		defer amu.Unlock()
		if p.detach != nil {
			return
		}
		p.detach = h.Attach(func(m devtools.Msg) {
			m = dtFixState(h, m)
			mu.Lock()
			pending = append(pending, m)
			if timer == nil {
				timer = time.AfterFunc(50*time.Millisecond, func() {
					mu.Lock()
					batch := pending
					pending, timer = nil, nil
					mu.Unlock()
					p.send(dtWire{Msgs: batch})
				})
			}
			mu.Unlock()
		})
	}
	detach := func() {
		amu.Lock()
		defer amu.Unlock()
		if p.detach != nil {
			p.detach()
			p.detach = nil
		}
	}
	// the window's own debug protocol view: its answers and events go to it only
	var dv *debugroute.View
	dbgView := func() *debugroute.View {
		amu.Lock()
		defer amu.Unlock()
		if dv == nil {
			dv = a.debugRouter().View("WaypointMU Client (DevTools window)", func(o debugroute.Out) { p.send(dtWire{Dbg: &o}) })
		}
		return dv
	}
	peer := a.winPeer("devtools", func(m winMsg) error {
		p.send(dtWire{Win: &m})
		return nil
	})
	defer peer.closed()
	sc := bufio.NewScanner(p.conn)
	sc.Buffer(make([]byte, 64<<10), 4<<20)
	for sc.Scan() {
		var m dtWire
		if json.Unmarshal(sc.Bytes(), &m) != nil {
			continue
		}
		if m.Win != nil {
			peer.handle(*m.Win)
			continue
		}
		if m.Geom != nil {
			if cfg, err := a.config(); err == nil {
				_ = cfg.SaveDevToolsWindow(*m.Geom)
			}
			continue
		}
		if m.Method == "Debug" { // in order: the view queues it and answers later
			arg := func(i int) string {
				if i < len(m.Args) {
					s, _ := m.Args[i].(string)
					return s
				}
				return ""
			}
			dbgView().Send(arg(0), []byte(arg(1)))
			p.send(dtWire{ID: m.ID})
			continue
		}
		go func(m dtWire) {
			str := func(i int) string {
				if i < len(m.Args) {
					s, _ := m.Args[i].(string)
					return s
				}
				return ""
			}
			var res any
			var err error
			switch m.Method {
			case "Attach":
				attach()
				res = dtSnapshot(h)
			case "Detach":
				detach()
			case "Eval":
				res = h.Eval(str(0), str(1), str(2))
			case "Clear":
				h.Clear(str(0))
			case "SetRecording":
				on := false
				if len(m.Args) > 0 {
					on, _ = m.Args[0].(bool)
				}
				h.SetRecording(on)
			case "Worlds":
				res = a.DevToolsWorlds()
			case "Export":
				err = writeCapture(str(1), func(f *os.File) error { return h.Export(f, str(0)) })
			default:
				err = errors.New("unknown method " + m.Method)
			}
			r := dtWire{ID: m.ID}
			if err != nil {
				r.Error = err.Error()
			} else if res != nil {
				r.Result, _ = json.Marshal(res)
			}
			p.send(r)
		}(m)
	}
	detach()
	amu.Lock()
	if dv != nil {
		dv.Close()
	}
	amu.Unlock()
	a.dtv.mu.Lock()
	if a.dtv.pop == p {
		a.dtv.pop = nil
	}
	a.dtv.mu.Unlock()
	a.emit("devtools-docked", true)
}

// closeDevtoolsPop ends the pop-out window with the main app.
func (a *App) closeDevtoolsPop() {
	a.dtv.mu.Lock()
	defer a.dtv.mu.Unlock()
	if a.dtv.pop != nil {
		a.dtv.pop.conn.Close()
		a.dtv.pop = nil
	}
}
