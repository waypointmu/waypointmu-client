// SPDX-License-Identifier: GPL-3.0-or-later

package app

// panelwin.go: any of a world's panels popped out of the main window into an OS window of its own
// (waypointmu docs/design/19 §7.2, "Pop Out"), the way DevTools pops out (devtoolswin.go): Wails v2
// has one window per process, so it is a second process of the same executable (--window=panel).
// It has no engine. Its page draws the one panel from the main window's model stream, which the
// main window forwards over a private unix socket (mode 0600), one JSON object per line:
//
//	panel -> main  {"id":1,"method":"Model"}
//	main -> panel  {"id":1,"result":{...}}  or  {"id":1,"error":"..."}
//	main -> panel  {"event":"model.update","data":{...}}   the model stream, in order
//	panel -> main  {"id":2,"method":"Activate","args":["mygame",{...}]}
//
// Closing the window puts the panel back in the main window ("panel-docked"). The window manager
// keeps the panel where it was all along: only the main window stops drawing it while it is out.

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

	"github.com/waypointmu/waypointmu/front/gui"
	"github.com/waypointmu/waypointmu/gplus"
	"github.com/waypointmu/waypointmu/ui/mud3d"
)

type panelWire struct {
	ID     int             `json:"id,omitempty"`
	Method string          `json:"method,omitempty"`
	Args   []any           `json:"args,omitempty"`
	Result json.RawMessage `json:"result,omitempty"`
	Error  string          `json:"error,omitempty"`
	Event  string          `json:"event,omitempty"`
	Data   any             `json:"data,omitempty"`
	Win    *winMsg         `json:"win,omitempty"`    // the window list (winlist.go)
	Hidden *bool           `json:"hidden,omitempty"` // main -> panel: off the screen, or back
}

// PanelInfo is which panel a pop-out window shows.
type PanelInfo struct {
	Session string `json:"session"`
	Window  string `json:"window"`
	Title   string `json:"title"`
}

type panelArgs struct {
	sock string
	info PanelInfo
}

// panelSocket is the socket of one popped-out panel.
func panelSocket(dataDir, session, window string) string {
	sum := sha256.Sum256([]byte("panel:" + dataDir + "\x00" + session + "\x00" + window))
	return filepath.Join(os.TempDir(), "wpmu-panel-"+hex.EncodeToString(sum[:6])+".sock")
}

// parsePanelArgs reads --window=panel --sock=<path> --session=<world> --panel=<id> [--title=<t>].
func parsePanelArgs(args []string) (panelArgs, bool) {
	var p panelArgs
	is := false
	for _, a := range args {
		k, v, _ := strings.Cut(strings.TrimLeft(a, "-"), "=")
		switch k {
		case "window":
			is = v == "panel"
		case "sock":
			p.sock = v
		case "session":
			p.info.Session = v
		case "panel":
			p.info.Window = v
		case "title":
			p.info.Title = v
		}
	}
	return p, is && p.sock != "" && p.info.Window != ""
}

// ---- the pop-out process ----

// PanelApp is bound to the pop-out window as window.go.main.PanelApp.
type PanelApp struct {
	info    PanelInfo
	mu      sync.Mutex
	wmu     sync.Mutex // one message at a time on conn
	ctx     context.Context
	conn    net.Conn
	next    int
	waiting map[int]chan panelWire
	win     winChild
}

// write sends one message to the main window.
func (p *PanelApp) write(m panelWire) error {
	p.mu.Lock()
	c := p.conn
	p.mu.Unlock()
	if c == nil {
		return errors.New("the main window is not connected")
	}
	b, _ := json.Marshal(m)
	p.wmu.Lock()
	defer p.wmu.Unlock()
	_, err := c.Write(append(b, '\n'))
	return err
}

func (p *PanelApp) call(method string, out any, args ...any) error {
	p.mu.Lock()
	c := p.conn
	p.next++
	id := p.next
	ch := make(chan panelWire, 1)
	p.waiting[id] = ch
	p.mu.Unlock()
	if c == nil {
		return errors.New("the main window is not connected")
	}
	if err := p.write(panelWire{ID: id, Method: method, Args: args}); err != nil {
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

// Info is the panel this window shows.
func (p *PanelApp) Info() PanelInfo { return p.info }

// Model is the main window's model (App.Model).
func (p *PanelApp) Model() (json.RawMessage, error) {
	var m json.RawMessage
	err := p.call("Model", &m)
	return m, err
}

// Activate is a click on one of the panel's widgets.
func (p *PanelApp) Activate(id string, act gui.Activation) error {
	return p.call("Activate", nil, id, act)
}

// GplusState and GplusActivate serve a popped-out GMCP+ widget (window "gplus:<widget>").
func (p *PanelApp) GplusState() (json.RawMessage, error) {
	var m json.RawMessage
	err := p.call("GplusState", &m)
	return m, err
}

// GplusActivate is a click in a popped-out widget.
func (p *PanelApp) GplusActivate(ev map[string]any) error { return p.call("GplusActivate", nil, ev) }

// GplusRemove is the × of a popped-out widget: it can only remove this window's own widget.
func (p *PanelApp) GplusRemove() error { return p.call("GplusRemove", nil) }

// modelPicture asks the main window, which has the engine, for a 3D ship's picture.
func (p *PanelApp) modelPicture(name string) ([]byte, error) {
	var b []byte
	if err := p.call("ModelPicture", &b, name); err != nil || len(b) == 0 {
		return nil, mud3d.ErrGone
	}
	return b, nil
}

// Dock closes the window: the panel goes back into the main window.
func (p *PanelApp) Dock() { wailsruntime.Quit(p.ctx) }

// CycleWindow is Ctrl-` in the page (Windows, Linux): the next (dir > 0) or previous window of the app.
func (p *PanelApp) CycleWindow(dir int) { p.win.cycleWindow(dir) }

// SetWindowTitle follows the panel's title: the window's and the app's window list's.
func (p *PanelApp) SetWindowTitle(title string) {
	if title == "" {
		return
	}
	p.mu.Lock()
	ctx := p.ctx
	p.mu.Unlock()
	if ctx != nil {
		wailsruntime.WindowSetTitle(ctx, title+" - "+appName)
	}
	p.win.setTitle(panelListTitle(title, p.info.Session))
}

// panelListTitle is a popped-out panel's title in the window list: the panel's, and its world's.
func panelListTitle(title, session string) string {
	if session == "" {
		return title
	}
	return title + " (" + session + ")"
}

func runPanelWindow(a panelArgs) {
	_ = os.Remove(a.sock)
	ln, err := net.Listen("unix", a.sock)
	if err != nil {
		slog.Error("panel window", "err", err)
		os.Exit(1)
	}
	_ = os.Chmod(a.sock, 0o600)
	defer func() { ln.Close(); _ = os.Remove(a.sock) }()
	p := &PanelApp{info: a.info, waiting: map[int]chan panelWire{}}
	platform.HelpProcessAccessory()
	title := a.info.Title
	if title == "" {
		title = a.info.Window
	}
	p.win = winChild{kind: "panel", title: panelListTitle(title, a.info.Session), pid: os.Getpid(),
		send: func(m winMsg) error { return p.write(panelWire{Win: &m}) }}
	err = wails.Run(&options.App{
		Title:            title + " - " + appName,
		Width:            420,
		Height:           480,
		MinWidth:         200,
		MinHeight:        120,
		BackgroundColour: &options.RGBA{R: bgR, G: bgG, B: bgB, A: 255},
		AssetServer:      &assetserver.Options{Assets: assets, Middleware: modelPictures(p.modelPicture)},
		Menu:             childMenu(ctxGetter(&p.mu, &p.ctx)),
		OnStartup: func(ctx context.Context) {
			p.mu.Lock()
			p.ctx = ctx
			p.mu.Unlock()
			p.win.front = func() { frontChild(ctx) }
			setWinHandler(&p.win)
			go p.serve(ctx, ln)
		},
		Bind:  []any{Bound(p)},
		Linux: &linux.Options{Icon: appIcon, ProgramName: "waypointmu-client"},
	})
	if err != nil {
		slog.Error("panel window", "err", err)
		os.Exit(1)
	}
}

// serve takes the main window's one connection: replies go to the waiting calls, the model stream
// to the page. The end of the connection (the main app quit) ends the window.
func (p *PanelApp) serve(ctx context.Context, ln net.Listener) {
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
	ln.Close()
	p.mu.Lock()
	p.conn = c
	p.mu.Unlock()
	p.win.hello()
	sc := bufio.NewScanner(c)
	sc.Buffer(make([]byte, 64<<10), 64<<20)
	for sc.Scan() {
		var m panelWire
		if json.Unmarshal(sc.Bytes(), &m) != nil {
			continue
		}
		if m.Win != nil {
			p.win.handle(*m.Win)
			continue
		}
		if m.Hidden != nil {
			// the same window, so its place and size are as they were
			if *m.Hidden {
				wailsruntime.WindowHide(ctx)
			} else {
				platform.ShowQuietly(ctx)
			}
			continue
		}
		if m.Event != "" {
			wailsruntime.EventsEmit(ctx, m.Event, m.Data)
			continue
		}
		p.mu.Lock()
		ch := p.waiting[m.ID]
		delete(p.waiting, m.ID)
		p.mu.Unlock()
		if ch != nil {
			ch <- m
		}
	}
	wailsruntime.Quit(ctx)
}

// ---- the main window's side ----

type panelPop struct {
	info   PanelInfo
	conn   net.Conn
	wmu    sync.Mutex
	stream chan panelWire // the model stream, written by its own goroutine so the engine never waits
}

// writeStream sends the model stream until the connection ends.
func (p *panelPop) writeStream() {
	for m := range p.stream {
		p.send(m)
	}
}

func (p *panelPop) send(m panelWire) {
	b, err := json.Marshal(m)
	if err != nil {
		return
	}
	p.wmu.Lock()
	defer p.wmu.Unlock()
	_ = p.conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
	_, _ = p.conn.Write(append(b, '\n'))
}

// panelPops are the popped-out panels, by session and window.
type panelPops struct {
	mu   sync.Mutex
	pops map[string]*panelPop
}

func popKey(session, window string) string { return session + "\x00" + window }

// tee forwards one model-stream event to every popped-out panel (the engine's Emit).
func (pp *panelPops) tee(name string, data any) {
	if !strings.HasPrefix(name, "model.") && !strings.HasPrefix(name, "gplus.model") {
		return
	}
	pp.mu.Lock()
	list := make([]*panelPop, 0, len(pp.pops))
	for _, p := range pp.pops {
		list = append(list, p)
	}
	pp.mu.Unlock()
	for _, p := range list {
		select {
		case p.stream <- panelWire{Event: name, Data: data}:
		default: // the window is not keeping up: it misses an update and reloads the model
		}
	}
}

// PanelPopOut moves one of a world's panels into its own window. The main window stops drawing it
// ("panel-popped") until that window closes ("panel-docked"); a panel already out is left alone.
func (a *App) PanelPopOut(session, window, title string) error {
	if _, err := a.engine(); err != nil {
		return err
	}
	cfg, err := a.config()
	if err != nil {
		return err
	}
	k := popKey(session, window)
	a.pops.mu.Lock()
	if a.pops.pops[k] != nil {
		a.pops.mu.Unlock()
		return nil
	}
	a.pops.mu.Unlock()
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	sock := panelSocket(cfg.Dir(), session, window)
	cmd := exec.Command(exe, "--window=panel", "--sock="+sock, "--session="+session, "--panel="+window, "--title="+title)
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("panel window: %w", err)
	}
	go func() { _ = cmd.Wait() }()
	var conn net.Conn
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); time.Sleep(100 * time.Millisecond) {
		if conn, err = net.Dial("unix", sock); err == nil {
			break
		}
	}
	if conn == nil {
		return fmt.Errorf("panel window did not start: %v", err)
	}
	p := &panelPop{info: PanelInfo{Session: session, Window: window, Title: title}, conn: conn,
		stream: make(chan panelWire, 4096)}
	go p.writeStream()
	a.pops.mu.Lock()
	if a.pops.pops == nil {
		a.pops.pops = map[string]*panelPop{}
	}
	a.pops.pops[k] = p
	a.pops.mu.Unlock()
	a.emit("panel-popped", p.info)
	go a.servePanelPop(p)
	return nil
}

// PanelClose ends a popped-out panel's window (a GMCP+ widget that is gone, or put back).
func (a *App) PanelClose(session, window string) {
	a.pops.mu.Lock()
	p := a.pops.pops[popKey(session, window)]
	a.pops.mu.Unlock()
	if p != nil {
		_ = p.conn.Close()
	}
}

// PanelHide takes a popped-out panel's window off the screen, or puts it back (the player's hide
// toggle of GMCP+ widgets). The window lives on and goes on being given the model.
func (a *App) PanelHide(session, window string, hidden bool) {
	a.pops.mu.Lock()
	p := a.pops.pops[popKey(session, window)]
	a.pops.mu.Unlock()
	if p != nil {
		p.send(panelWire{Hidden: &hidden})
	}
}

// PanelsPopped lists the panels out in their own windows (the main window's start).
func (a *App) PanelsPopped() []PanelInfo {
	a.pops.mu.Lock()
	defer a.pops.mu.Unlock()
	out := []PanelInfo{}
	for _, p := range a.pops.pops {
		out = append(out, p.info)
	}
	return out
}

func (a *App) servePanelPop(p *panelPop) {
	peer := a.winPeer(panelWindowID(p.info.Session, p.info.Window), func(m winMsg) error {
		p.send(panelWire{Win: &m})
		return nil
	})
	defer peer.closed()
	sc := bufio.NewScanner(p.conn)
	sc.Buffer(make([]byte, 64<<10), 4<<20)
	for sc.Scan() {
		var m panelWire
		if json.Unmarshal(sc.Bytes(), &m) != nil {
			continue
		}
		if m.Win != nil {
			peer.handle(*m.Win)
			continue
		}
		go func(m panelWire) {
			var res any
			var err error
			switch m.Method {
			case "Model":
				res, err = a.Model()
			case "Activate":
				id, _ := m.Args[0].(string)
				var act gui.Activation
				if len(m.Args) > 1 {
					b, _ := json.Marshal(m.Args[1])
					err = json.Unmarshal(b, &act)
				}
				if err == nil {
					if act.Window == "" {
						act.Window = p.info.Window
					}
					err = a.Activate(id, act)
				}
			case "ModelPicture": // a 3D ship's picture (mud3d.go)
				var name string
				if len(m.Args) > 0 {
					name, _ = m.Args[0].(string)
				}
				res, err = mud3d.Shared.Request(name)
			case "GplusState":
				res, err = a.GplusState(p.info.Session)
			case "GplusActivate":
				var ev gplus.Event
				if len(m.Args) > 0 {
					b, _ := json.Marshal(m.Args[0])
					err = json.Unmarshal(b, &ev)
				}
				if err == nil {
					err = a.GplusActivate(p.info.Session, ev)
				}
			case "GplusRemove": // the main window removes it, and offers Undo
				a.emit("panel-remove", p.info)
			default:
				err = errors.New("unknown method " + m.Method)
			}
			r := panelWire{ID: m.ID}
			if err != nil {
				r.Error = err.Error()
			} else if res != nil {
				r.Result, _ = json.Marshal(res)
			}
			p.send(r)
		}(m)
	}
	a.pops.mu.Lock()
	if a.pops.pops[popKey(p.info.Session, p.info.Window)] == p {
		delete(a.pops.pops, popKey(p.info.Session, p.info.Window))
		close(p.stream)
	}
	a.pops.mu.Unlock()
	a.emit("panel-docked", p.info)
}

// closePanelPops ends the pop-out windows with the main app.
func (a *App) closePanelPops() {
	a.pops.mu.Lock()
	defer a.pops.mu.Unlock()
	for k, p := range a.pops.pops {
		p.conn.Close()
		delete(a.pops.pops, k)
		close(p.stream)
	}
}
