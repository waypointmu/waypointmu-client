// SPDX-License-Identifier: GPL-3.0-or-later

package app

// remotecontrol.go: the desktop client's side of waypointmu/remotecontrol, the local MCP server by
// which Claude Code on this computer can look into the running window. It is off unless the app was
// started with --remote-inspect or --remote-act, or the player typed /remote and agreed in the
// dialog. The window shows a marker while it is on (frontend/src/remote).

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/waypointmu/waypointmu-client/internal/attach"
	"github.com/waypointmu/waypointmu-client/internal/platform"
	"image"
	"image/draw"
	"image/png"
	"net"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/waypointmu/waypointmu/paths"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/wailsapp/wails/v2/pkg/menu"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"github.com/waypointmu/waypointmu/devtools"
	"github.com/waypointmu/waypointmu/front/gui"
	"github.com/waypointmu/waypointmu/pkg/mpkg"
	"github.com/waypointmu/waypointmu/remotecontrol"
	"github.com/waypointmu/waypointmu/statetree"

	"github.com/waypointmu/waypointmu/app/engine"
)

const (
	remotePort    = 47700
	remoteMaxSide = 1568 // a larger picture gains nothing
)

// remoteState is held outside App's other fields: one switch, and the window's pending answers.
type remoteState struct {
	mu      sync.Mutex
	ctl     *remotecontrol.Control
	asking  bool
	next    int
	waiting map[int]chan string
}

// startRemote makes the switch, and starts the server when the app was started with the options.
func (a *App) startRemote(o remotecontrol.Options) {
	dir, err := configDir()
	if err != nil {
		return
	}
	if _, err := a.engine(); err != nil {
		return
	}
	exe, _ := os.Executable()
	ctl := remotecontrol.NewControl(remotecontrol.Config{Options: o, App: "waypointmu-client", Version: version, Dir: dir,
		DefaultPort: remotePort, Host: remoteHost{a}, Changed: a.remoteChanged,
		Socket: remoteSocket(), Bridge: exe + " --remote-bridge"})
	// the lines of a relay's world are kept by the attach link: the tree reads them from there
	if e, err := a.engine(); err == nil {
		e.SetStateLines(func(world string, before uint64, limit int) ([]gui.Line, bool) {
			if a.remote(world) == nil {
				return nil, false
			}
			ls, err := a.Scrollback(world, int(before), limit)
			return ls, err == nil
		})
	}
	a.remoteCtl.mu.Lock()
	a.remoteCtl.ctl = ctl
	a.remoteCtl.mu.Unlock()
	a.remoteChanged()
}

func (a *App) remoteControl() *remotecontrol.Control {
	a.remoteCtl.mu.Lock()
	defer a.remoteCtl.mu.Unlock()
	return a.remoteCtl.ctl
}

func (a *App) stopRemote() { a.remoteControl().Close() }

func (a *App) remoteChanged() {
	if c := a.remoteControl(); c != nil {
		a.emit("remote:state", c.State())
	}
}

// RemoteState is what the window's marker shows. There is no call that switches anything on.
func (a *App) RemoteState() remotecontrol.State { return a.remoteControl().State() }

// remoteCommand is the engine's hook for the player's typed /remote (called on the loop).
func (a *App) remoteCommand(tab, verb string) { go a.runRemoteCommand(tab, verb, a.confirmRemote) }

// confirmRemote asks in the system's own dialog, which only the person at the computer can answer.
func (a *App) confirmRemote(title, text string) bool {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return false
	}
	got, err := wailsruntime.MessageDialog(ctx, wailsruntime.MessageDialogOptions{Type: wailsruntime.QuestionDialog,
		Title: title, Message: text, Buttons: []string{"Allow", "Cancel"}, DefaultButton: "Cancel", CancelButton: "Cancel"})
	return err == nil && (got == "Allow" || got == "Yes")
}

func (a *App) runRemoteCommand(tab, verb string, confirm func(title, text string) bool) {
	e, err := a.engine()
	c := a.remoteControl()
	if err != nil || c == nil {
		return
	}
	switch verb {
	case "inspect", "act":
		a.remoteCtl.mu.Lock()
		busy := a.remoteCtl.asking
		a.remoteCtl.asking = true
		a.remoteCtl.mu.Unlock()
		if busy {
			return
		}
		ok := confirm(remotecontrol.Question(verb, c.State().Port))
		a.remoteCtl.mu.Lock()
		a.remoteCtl.asking = false
		a.remoteCtl.mu.Unlock()
		if !ok {
			e.Say(tab, "% Remote control was not changed.")
			return
		}
		e.Say(tab, remotecontrol.Describe(c.Set(true, verb == "act"))...)
	case "off":
		e.Say(tab, remotecontrol.Describe(c.Set(false, false))...)
	default:
		e.Say(tab, remotecontrol.Describe(c.State())...)
	}
}

// ---- asking the window ----

// RemoteReply is the window's answer to a "remote:req" event.
func (a *App) RemoteReply(id int, data string) {
	a.remoteCtl.mu.Lock()
	ch := a.remoteCtl.waiting[id]
	delete(a.remoteCtl.waiting, id)
	a.remoteCtl.mu.Unlock()
	if ch != nil {
		ch <- data
	}
}

func (a *App) askWindow(ctx context.Context, op string, args, out any) error {
	return a.askWindowFor(ctx, 5*time.Second, op, args, out)
}

// askWindowFor is askWindow with a longer wait, for what takes time in the window (a drag that
// moves the pointer in steps).
func (a *App) askWindowFor(ctx context.Context, wait time.Duration, op string, args, out any) error {
	ch := make(chan string, 1)
	a.remoteCtl.mu.Lock()
	a.remoteCtl.next++
	id := a.remoteCtl.next
	if a.remoteCtl.waiting == nil {
		a.remoteCtl.waiting = map[int]chan string{}
	}
	a.remoteCtl.waiting[id] = ch
	a.remoteCtl.mu.Unlock()
	defer func() {
		a.remoteCtl.mu.Lock()
		delete(a.remoteCtl.waiting, id)
		a.remoteCtl.mu.Unlock()
	}()
	a.emit("remote:req", map[string]any{"id": id, "op": op, "args": args})
	select {
	case s := <-ch:
		if out == nil {
			return nil
		}
		return json.Unmarshal([]byte(s), out)
	case <-time.After(wait):
		return errors.New("the window did not answer")
	case <-ctx.Done():
		return ctx.Err()
	}
}

// ---- the host ----

type remoteHost struct{ a *App }

func (h remoteHost) engine() (*engine.Engine, error) { return h.a.engine() }

func (h remoteHost) Do(fn func()) error {
	e, err := h.engine()
	if err != nil {
		return err
	}
	return e.Do(fn)
}

func (h remoteHost) Gplus(world string) (remotecontrol.GplusInfo, error) {
	e, err := h.engine()
	if err != nil {
		return remotecontrol.GplusInfo{}, err
	}
	// a relay's world is presented by this engine too (gplusrelay.go): its tab names it
	return e.RemoteGplus(world)
}

func (h remoteHost) Packages() *mpkg.Manager {
	e, err := h.engine()
	if err != nil {
		return nil
	}
	return e.RemotePackages()
}

func (h remoteHost) DevTools() *devtools.Hub {
	e, err := h.engine()
	if err != nil {
		return nil
	}
	return e.DevTools()
}

func (h remoteHost) Worlds() ([]remotecontrol.World, error) {
	e, err := h.engine()
	if err != nil {
		return nil, err
	}
	ss, err := h.a.ListSessions()
	if err != nil {
		return nil, err
	}
	_, fg := e.Sessions()
	out := []remotecontrol.World{}
	for _, s := range ss {
		out = append(out, remotecontrol.World{Name: s.ID, Host: s.Host, Port: s.Port, TLS: s.TLS, State: s.State,
			Foreground: s.ID == fg, EchoOff: s.RemoteEcho, Unread: s.Unread, Relay: s.ViaName, EndedReason: s.EndReason})
	}
	return out, nil
}

// Negotiated is what the engine has settled with the game (remotecontrol.Negotiator).
func (h remoteHost) Negotiated(world string) (remotecontrol.Negotiated, error) {
	e, err := h.engine()
	if err != nil {
		return remotecontrol.Negotiated{}, err
	}
	n, err := e.Negotiated(world)
	return remotecontrol.Negotiated{Charset: n.Charset, UTF8: n.UTF8, MXP: n.MXP, Pueblo: n.Pueblo}, err
}

func (h remoteHost) Scrollback(world string, before uint64, limit int) ([]remotecontrol.Line, error) {
	ls, err := h.a.Scrollback(world, int(before), limit)
	if err != nil {
		return nil, err
	}
	out := make([]remotecontrol.Line, 0, len(ls))
	for _, l := range ls {
		out = append(out, remotecontrol.Line{Seq: l.Seq, T: l.Ts, Kind: l.Kind, Text: l.Text()})
	}
	return out, nil
}

func (h remoteHost) Secrets() []string {
	var out []string
	if e, err := h.engine(); err == nil {
		out = e.Secrets()
	}
	if cfg, err := h.a.config(); err == nil {
		for _, w := range cfg.Worlds() {
			out = append(out, cfg.FilePassword(w.ID))
		}
	}
	return out
}

// ShellLogs are the web shell's own errors, warnings and unhandled rejections (remotecontrol.ShellLogger).
func (h remoteHost) ShellLogs(ctx context.Context, since int64, limit int, level string) ([]remotecontrol.ShellLog, error) {
	var out []remotecontrol.ShellLog
	err := h.a.askWindow(ctx, "console", map[string]any{"since": since, "limit": limit, "level": level}, &out)
	return out, err
}

// ScreenshotRegion pictures one element of the main window (remotecontrol.RegionShooter): the same
// masking as Screenshot, then the window's picture cut to the element's box.
func (h remoteHost) ScreenshotRegion(ctx context.Context, selector string, clean func(string) string) (remotecontrol.Shot, error) {
	var r struct {
		Found                   bool     `json:"found"`
		Box                     *shotBox `json:"box"`
		DPR                     float64  `json:"dpr"`
		InnerWidth, InnerHeight float64  `json:"innerWidth"`
		Error                   string   `json:"error"`
	}
	if err := h.a.askWindow(ctx, "rect", map[string]any{"selector": selector}, &r); err != nil {
		return remotecontrol.Shot{}, err
	}
	if r.Error != "" {
		return remotecontrol.Shot{}, errors.New(r.Error)
	}
	if !r.Found || r.Box == nil {
		return remotecontrol.Shot{}, errors.New("no element matches " + selector)
	}
	whole, err := h.Screenshot(ctx, clean)
	if err != nil {
		return whole, err
	}
	b, err := cropPNG(whole.PNG, *r.Box, r.InnerWidth, r.InnerHeight)
	return remotecontrol.Shot{PNG: b}, err
}

type shotBox struct{ X, Y, W, H float64 }

// cropPNG cuts the window's picture to a box given in the web view's pixels. The picture may include
// a title bar the web view does not: the web view is taken to fill the picture's width and its bottom
// part, so the offset at the top is whatever the picture is taller than the view.
func cropPNG(b []byte, box shotBox, viewW, viewH float64) ([]byte, error) {
	img, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	pw, ph := float64(img.Bounds().Dx()), float64(img.Bounds().Dy())
	if viewW <= 0 || viewH <= 0 {
		return nil, errors.New("the window did not say how large it is")
	}
	scale := pw / viewW
	top := max(ph-viewH*scale, 0)
	r := image.Rect(int(box.X*scale), int(top+box.Y*scale), int((box.X+box.W)*scale+0.5), int(top+(box.Y+box.H)*scale+0.5)).Intersect(img.Bounds())
	if r.Empty() {
		return nil, errors.New("the element is outside the window")
	}
	dst := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
	draw.Draw(dst, dst.Bounds(), img, r.Min, draw.Src)
	var out bytes.Buffer
	err = png.Encode(&out, dst)
	return out.Bytes(), err
}

// Screenshot pictures the main window's own web view. The window first hides password fields and
// every piece of text that clean would change; if it does not answer there is no picture.
func (h remoteHost) Screenshot(ctx context.Context, clean func(string) string) (remotecontrol.Shot, error) {
	var texts []string
	if err := h.a.askWindow(ctx, "texts", nil, &texts); err != nil {
		return remotecontrol.Shot{}, err
	}
	hide := []int{}
	for i, t := range texts {
		if clean(t) != t {
			hide = append(hide, i)
		}
	}
	defer h.a.emit("remote:req", map[string]any{"id": 0, "op": "unmask"})
	if err := h.a.askWindow(ctx, "mask", map[string]any{"hide": hide}, nil); err != nil {
		return remotecontrol.Shot{}, err
	}
	b, err := platform.CaptureWindowPNG()
	if err != nil {
		return remotecontrol.Shot{}, err
	}
	b, err = shrinkPNG(b, remoteMaxSide)
	return remotecontrol.Shot{PNG: b}, err
}

// shrinkPNG scales a picture down (by averaging) until neither side is longer than side.
func shrinkPNG(b []byte, side int) ([]byte, error) {
	img, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	w, h := img.Bounds().Dx(), img.Bounds().Dy()
	if w <= side && h <= side {
		return b, nil
	}
	nw, nh := side, h*side/w
	if h > w {
		nw, nh = w*side/h, side
	}
	src := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.Draw(src, src.Bounds(), img, img.Bounds().Min, draw.Src)
	dst := image.NewRGBA(image.Rect(0, 0, max(nw, 1), max(nh, 1)))
	for y := range dst.Rect.Dy() {
		y0, y1 := y*h/nh, max((y+1)*h/nh, y*h/nh+1)
		for x := range dst.Rect.Dx() {
			x0, x1 := x*w/nw, max((x+1)*w/nw, x*w/nw+1)
			var sum [4]int
			for sy := y0; sy < y1; sy++ {
				for sx := x0; sx < x1; sx++ {
					p := src.Pix[sy*src.Stride+sx*4:]
					for i := range sum {
						sum[i] += int(p[i])
					}
				}
			}
			n := (y1 - y0) * (x1 - x0)
			for i := range sum {
				dst.Pix[y*dst.Stride+x*4+i] = byte(sum[i] / n)
			}
		}
	}
	var out bytes.Buffer
	err = png.Encode(&out, dst)
	return out.Bytes(), err
}

func (h remoteHost) Send(world, line string) error {
	if r := h.a.remote(world); r != nil {
		// a relay might read a "/" line as a command of its own
		if strings.HasPrefix(strings.TrimSpace(line), "/") {
			return errors.New("a line starting with / is not sent to a relay's world")
		}
		return r.SendLine(world, line)
	}
	e, err := h.engine()
	if err != nil {
		return err
	}
	return e.SendLink(world, line)
}

func (h remoteHost) Focus(world string) error {
	if err := h.a.Foreground(world); err != nil {
		return err
	}
	h.a.emitNotifyClick(world) // the window switches its tab
	return nil
}

func (h remoteHost) Reconnect(world string) error {
	ws, err := h.Worlds()
	if err != nil {
		return err
	}
	for _, w := range ws {
		if w.Name == world && w.State != "ended" {
			if err := h.a.Disconnect(world); err != nil {
				return err
			}
		}
	}
	for i := 0; ; i++ {
		if _, err = h.a.Reconnect(world); err == nil || i == 20 {
			return err
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func (h remoteHost) Redraw() error {
	h.a.mu.RLock()
	ctx := h.a.ctx
	h.a.mu.RUnlock()
	if ctx == nil {
		return errNotReady
	}
	wailsruntime.WindowReload(ctx)
	return nil
}

// Eval is the console realm of a world (remotecontrol.Evaluator).
func (h remoteHost) Eval(lang, world, code string) devtools.Result {
	e, err := h.engine()
	if err != nil {
		return devtools.Result{Error: &devtools.ScriptError{Message: err.Error()}}
	}
	return e.RemoteEval(lang, world, code)
}

// ABITable is the API table (remotecontrol.ABITable).
func (h remoteHost) ABITable() (string, []remotecontrol.ABIEntry) {
	e, err := h.engine()
	if err != nil {
		return "", nil
	}
	return e.RemoteABITable()
}

// Widgets is the Widget Manager's list (remotecontrol.WidgetReporter).
func (h remoteHost) Widgets(world string) (remotecontrol.WidgetReport, error) {
	e, err := h.engine()
	if err != nil {
		return remotecontrol.WidgetReport{}, err
	}
	return e.RemoteWidgets(world)
}

// PackageReport is the Package Manager's rows (remotecontrol.PackageReporter).
func (h remoteHost) PackageReport(world string) (remotecontrol.PackageReport, error) {
	e, err := h.engine()
	if err != nil {
		return remotecontrol.PackageReport{}, err
	}
	return e.RemotePackageReport(world)
}

// PackageOp is the Package Manager's switches (remotecontrol.PackageOperator).
func (h remoteHost) PackageOp(op, id, world string) (string, error) {
	e, err := h.engine()
	if err != nil {
		return "", err
	}
	return e.RemotePackageOp(op, id, world)
}

// Approve asks the person at the computer in the system's own dialog (remotecontrol.Approver).
func (h remoteHost) Approve(title, text string) bool { return h.a.confirmRemote(title, text) }

// ResetRealm gives a console realm a clean start (remotecontrol.Resetter).
func (h remoteHost) ResetRealm(lang, world string) error {
	e, err := h.engine()
	if err != nil {
		return err
	}
	return e.RemoteResetRealm(lang, world)
}

// State is the engine's app-state tree (remotecontrol.StateSource).
func (h remoteHost) State() *statetree.Registry {
	e, err := h.engine()
	if err != nil {
		return nil
	}
	return e.State()
}

// SetVar sets a TinyFugue global or a world setting (remotecontrol.VarSetter).
func (h remoteHost) SetVar(scope, world, name, value string) error {
	e, err := h.engine()
	if err != nil {
		return err
	}
	return e.RemoteSetVar(scope, world, name, value)
}

func controlInfo(world string, v attach.ControlView) remotecontrol.ControlInfo {
	return remotecontrol.ControlInfo{World: world, Supported: v.Supported, Who: v.Who, Level: v.Level, Mine: v.Who == attach.WhoYou,
		CanTake: v.CanTake, CanRelease: v.CanRelease, CanType: v.CanType, ObserversType: v.ObserversType, Text: v.Text, Say: v.Say}
}

// ControlStatus says who controls a relay tab's session (remotecontrol.Controller).
func (h remoteHost) ControlStatus(world string) (remotecontrol.ControlInfo, error) {
	v, err := h.a.ControlState(world)
	return controlInfo(world, v), err
}

// ControlTake takes control, as the tab menu's Take control does.
func (h remoteHost) ControlTake(world string, force bool) (remotecontrol.ControlInfo, error) {
	o, err := h.a.ControlTake(world, force)
	return controlInfo(world, o.View), err
}

// ControlRelease gives it back to the relay.
func (h remoteHost) ControlRelease(world string) (remotecontrol.ControlInfo, error) {
	o, err := h.a.ControlRelease(world)
	return controlInfo(world, o.View), err
}

// ---- the desktop's own tools ----

type remoteConnectIn struct {
	World     string `json:"world,omitempty" jsonschema:"a saved world's name; or give host and port"`
	Host      string `json:"host,omitempty" jsonschema:"only this computer: localhost or 127.0.0.1"`
	Port      int    `json:"port,omitempty"`
	Character string `json:"character,omitempty"`
	Password  string `json:"password,omitempty"`
}

type remoteWorldIn struct {
	World string `json:"world"`
}

type remotePanelIn struct {
	World  string `json:"world"`
	Window string `json:"window" jsonschema:"the panel's id (ui_windows layouts)"`
	Op     string `json:"op" jsonschema:"dock, float, tab, untab, hide, show, reset, depth, cycle, popout or dockback"`
	Arg    string `json:"arg,omitempty" jsonschema:"for dock: left, right, top or bottom; for depth: a number"`
}

type remoteNoIn struct{}

type remoteDialogIn struct {
	Name string `json:"name" jsonschema:"worlds, quick, settings, help, about, libraries, gplus (Layout Settings), packages, widget-manager, file-manager, diagnostics, scriptlog, prefs://<tab> for a Preferences tab, or package-settings://<package id> for one package's settings dialog"`
}

var prefsLink = regexp.MustCompile(`^prefs://[a-z-]+$`)

// pkgSettingsLink names one package's settings dialog (what wpmu.pkg.settings.open opens).
var pkgSettingsLink = regexp.MustCompile(`^package-settings://[A-Za-z0-9_./@-]{1,200}$`)

// remoteDialogs are the dialogs that may be opened to be looked at.
var remoteDialogs = []string{"worlds", "quick", "settings", "help", "about", "libraries", "gplus", "packages", "widget-manager", "file-manager", "diagnostics", "scriptlog"}

func loopbackHost(h string) bool {
	if strings.EqualFold(h, "localhost") {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

// connectTarget is what connect_world may open: a saved world, or an address on this computer.
func (h remoteHost) connectTarget(in remoteConnectIn) (ConnectTarget, error) {
	if in.World != "" && in.Host == "" {
		ws, err := h.a.ListWorlds()
		if err != nil {
			return ConnectTarget{}, err
		}
		var names []string
		for _, w := range ws {
			if w.Name == in.World {
				return ConnectTarget{WorldID: w.ID}, nil
			}
			names = append(names, w.Name)
		}
		return ConnectTarget{}, errors.New("no saved world of that name; saved: " + strings.Join(names, ", "))
	}
	if !loopbackHost(in.Host) || in.Port < 1 || in.Port > 65535 {
		return ConnectTarget{}, errors.New("give a saved world, or a port on localhost or 127.0.0.1")
	}
	name := in.World
	if name == "" {
		name = "remote_" + strconv.Itoa(in.Port)
	}
	return ConnectTarget{Host: in.Host, Port: in.Port, Name: name, Character: in.Character, Password: in.Password}, nil
}

// FrontTools implements remotecontrol.FrontTools.
func (h remoteHost) FrontTools(s *remotecontrol.Server, srv *mcp.Server) {
	remotecontrol.AddTool(s, srv, "ui_windows", "Every window the client has open (main, help, Developer Tools, popped-out panels), the main window's size and position, each world's panel layout, the engine's windows of each world (package windows, docks, regions, size, visibility, items: worldWindows) and the saved worlds. For what the web shell drew, use shell and dom_query.", false,
		func(context.Context, remoteNoIn) (*mcp.CallToolResult, error) {
			out := map[string]any{"windows": h.a.WindowList(), "poppedPanels": h.a.PanelsPopped()}
			h.a.mu.RLock()
			ctx, hook := h.a.ctx, h.a.emitHook
			h.a.mu.RUnlock()
			if ctx != nil && hook == nil {
				w, ht := wailsruntime.WindowGetSize(ctx)
				x, y := wailsruntime.WindowGetPosition(ctx)
				out["main"] = map[string]int{"width": w, "height": ht, "x": x, "y": y}
			}
			if m, err := h.a.Model(); err == nil {
				out["layouts"] = m.Layouts
			}
			// the engine's windows of each world (the window manager model: package windows, docks,
			// slots, overlays), from the app-state tree
			if e, err := h.engine(); err == nil {
				if ws, err := h.Worlds(); err == nil {
					per := map[string]any{}
					for _, w := range ws {
						if v, err := e.State().Get("worlds/" + statetree.Escape(w.Name) + "/windows"); err == nil {
							per[w.Name] = v.Value
						}
					}
					out["worldWindows"] = per
				}
			}
			saved := []map[string]any{}
			if ws, err := h.a.ListWorlds(); err == nil {
				for _, w := range ws {
					saved = append(saved, map[string]any{"name": w.Name, "host": w.Host, "port": w.Port})
				}
			}
			out["savedWorlds"] = saved
			return remotecontrol.Result(s.Scrub().Value(out))
		})
	h.addShellTools(s, srv)
	h.addActTools(s, srv)
	remotecontrol.AddTool(s, srv, "open_dialog", "Open one of the window's dialogs (to look at it with screenshot).", true,
		func(_ context.Context, in remoteDialogIn) (*mcp.CallToolResult, error) {
			if !slices.Contains(remoteDialogs, in.Name) && !prefsLink.MatchString(in.Name) && !pkgSettingsLink.MatchString(in.Name) {
				return nil, errors.New("one of: " + strings.Join(remoteDialogs, ", "))
			}
			if id, ok := strings.CutPrefix(in.Name, "package-settings://"); ok {
				// the settings form of one package (what wpmu.pkg.settings.open shows)
				e, err := h.engine()
				if err != nil {
					return nil, err
				}
				if err := e.OpenPackageSettings(id); err != nil {
					return nil, err
				}
				return remotecontrol.Done("opened %s", in.Name)
			}
			name := in.Name
			if name == "file-manager" {
				name = "files" // the window's own id for the File Manager
			}
			h.a.emit("dialog", map[string]any{"name": name})
			return remotecontrol.Done("opened %s", in.Name)
		})
	remotecontrol.AddTool(s, srv, "close_dialog", "Close the dialog on top, as its close button does.", true,
		func(ctx context.Context, _ remoteNoIn) (*mcp.CallToolResult, error) {
			var closed bool
			if err := h.a.askWindow(ctx, "closeDialog", nil, &closed); err != nil {
				return nil, err
			}
			if !closed {
				return remotecontrol.Done("no dialog with a close button is open")
			}
			return remotecontrol.Done("closed")
		})
	remotecontrol.AddTool(s, srv, "connect_world", "Open a saved world, or an address on this computer.", true,
		func(_ context.Context, in remoteConnectIn) (*mcp.CallToolResult, error) {
			t, err := h.connectTarget(in)
			if err != nil {
				return nil, err
			}
			info, err := h.a.Connect(t)
			if err != nil {
				return nil, err
			}
			h.a.emitNotifyClick(info.ID)
			return remotecontrol.Done("connecting; the world's name is %s", info.ID)
		})
	remotecontrol.AddTool(s, srv, "disconnect_world", "Close a world's connection (its tab and text stay).", true,
		func(_ context.Context, in remoteWorldIn) (*mcp.CallToolResult, error) {
			if err := h.a.Disconnect(in.World); err != nil {
				return nil, err
			}
			return remotecontrol.Done("disconnected %s", in.World)
		})
	remotecontrol.AddTool(s, srv, "panel", "Move, dock, float, tab, hide, show, pop out or dock back a world's panel.", true,
		func(_ context.Context, in remotePanelIn) (*mcp.CallToolResult, error) {
			var err error
			switch in.Op {
			case "popout":
				err = h.a.PanelPopOut(in.World, in.Window, "")
			case "dockback":
				h.a.PanelClose(in.World, in.Window)
			case "dock", "float", "tab", "untab", "hide", "show", "reset", "depth", "cycle":
				err = h.a.PanelPlace(in.World, in.Window, in.Op, in.Arg)
			default:
				err = errors.New("unknown op " + in.Op)
			}
			if err != nil {
				return nil, err
			}
			return remotecontrol.Done("done")
		})
}

// remoteSocket is the client's remote-control socket, in this user's own run folder, used with
// --remote-socket (the default is the loopback port).
func remoteSocket() string {
	return remotecontrol.SocketPath(paths.RunDirFor(paths.System(), "remote-waypointmu-client.sock"), "waypointmu-client")
}

type domQueryIn struct {
	Selector    string `json:"selector" jsonschema:"a CSS selector, e.g. [data-region] or aside.dock"`
	Limit       int    `json:"limit,omitempty" jsonschema:"at most this many matches (default 30, at most 200)"`
	VisibleOnly bool   `json:"visibleOnly,omitempty"`
}

type domTreeIn struct {
	Selector string `json:"selector,omitempty" jsonschema:"the root of the tree (default: the whole page)"`
	Depth    int    `json:"depth,omitempty" jsonschema:"levels below the root (default 8)"`
}

type domHTMLIn struct {
	Selector string `json:"selector" jsonschema:"the first element matching it"`
}

// shellAsk asks the web shell (RemoteControl.tsx probes) and returns what it said, cleaned.
func (h remoteHost) shellAsk(ctx context.Context, s *remotecontrol.Server, op string, args map[string]any) (*mcp.CallToolResult, error) {
	var out any
	if err := h.a.askWindow(ctx, op, args, &out); err != nil {
		return nil, err
	}
	if m, ok := out.(map[string]any); ok {
		if msg, ok := m["error"].(string); ok && len(m) == 1 {
			return nil, errors.New(msg)
		}
	}
	return remotecontrol.Result(s.Scrub().Value(out))
}

type actTargetIn struct {
	Selector string `json:"selector,omitempty" jsonschema:"a CSS selector (the first drawn match)"`
	Name     string `json:"name,omitempty" jsonschema:"or the accessible name of a control (exact, else containing it)"`
	Role     string `json:"role,omitempty" jsonschema:"with name: only controls of this role (button, menuitem, tab, ...)"`
}

type typeIn struct {
	actTargetIn
	Text   string `json:"text"`
	Append bool   `json:"append,omitempty" jsonschema:"add to what is there instead of replacing it"`
	Submit bool   `json:"submit,omitempty" jsonschema:"press Enter afterwards"`
}

type keyIn struct {
	actTargetIn
	Key string `json:"key" jsonschema:"a key with modifiers, e.g. Enter, Escape, Ctrl+K, Alt+ArrowLeft, Cmd+Shift+P"`
}

// placeIn names a place on the screen: an element, a point, or a zone of the dock layout.
type placeIn struct {
	actTargetIn
	X       *float64 `json:"x,omitempty" jsonschema:"a point in the window (client pixels); with a selector or name: an offset is not used, the point wins when no selector or name is given"`
	Y       *float64 `json:"y,omitempty"`
	Zone    string   `json:"zone,omitempty" jsonschema:"a drop zone of the dock layout, as drop_zones lists them: region:<id>:tab, region:<id>:split-<edge>, text:split-<edge>, float, bar:text, bar:full"`
	Session string   `json:"session,omitempty" jsonschema:"for a zone: the world whose layout"`
}

type dragIn struct {
	From  placeIn `json:"from" jsonschema:"what to press on: a selector or accessible name (its middle), or a point"`
	To    placeIn `json:"to" jsonschema:"where to let go: an element, a point, or a drop zone"`
	Steps int     `json:"steps,omitempty" jsonschema:"pointer moves between the two (default 12, at most 200)"`
	Delay int     `json:"delayMs,omitempty" jsonschema:"wait between moves (default 16, at most 500), so the shell redraws as it does for a hand"`
	Alt   bool    `json:"alt,omitempty" jsonschema:"hold Alt as it is let go (a widget floats where it is let go); a float zone sets it"`
	Ctrl  bool    `json:"ctrl,omitempty"`
	Shift bool    `json:"shift,omitempty"`
	Phase string  `json:"phase,omitempty" jsonschema:"all (default): press, move, release. start: press and move, stay down so drop_zones and dom_query can look at the live drop layer. end: move on from there and release. cancel: press Escape"`
}

type hoverIn struct{ placeIn }

type scrollIn struct {
	actTargetIn
	DX  float64  `json:"dx,omitempty"`
	DY  float64  `json:"dy,omitempty" jsonschema:"wheel and scroll by this much (pixels)"`
	Top *float64 `json:"top,omitempty" jsonschema:"scrollTop to set instead"`
}

type dropZonesIn struct {
	Session string `json:"session,omitempty" jsonschema:"one world's layout; default every open one"`
}

type menuIn struct {
	Path string `json:"path" jsonschema:"menu items from the top, separated by /, e.g. Tools/Developer Tools"`
}

type commandIn struct {
	World string `json:"world,omitempty" jsonschema:"the tab the line is typed in; empty: the console"`
	Line  string `json:"line" jsonschema:"one line as the player would type it in the input box, a /command or text for the game"`
}

func (h remoteHost) act(ctx context.Context, s *remotecontrol.Server, op string, args map[string]any) (*mcp.CallToolResult, error) {
	return h.actFor(ctx, s, 5*time.Second, op, args)
}

func (h remoteHost) actFor(ctx context.Context, s *remotecontrol.Server, wait time.Duration, op string, args map[string]any) (*mcp.CallToolResult, error) {
	var r struct {
		OK     bool   `json:"ok"`
		Error  string `json:"error"`
		Detail string `json:"detail"`
		Over   string `json:"over"`
		Moved  int    `json:"moved"`
		Target any    `json:"target"`
	}
	if err := h.a.askWindowFor(ctx, wait, op, args, &r); err != nil {
		return nil, err
	}
	if !r.OK {
		return nil, errors.New(r.Error)
	}
	out := map[string]any{"done": true, "detail": r.Detail, "target": r.Target}
	if r.Over != "" {
		out["overElement"], out["moves"] = r.Over, r.Moved
	}
	return remotecontrol.Result(s.Scrub().Value(out))
}

func targetArgs(t actTargetIn) map[string]any {
	return map[string]any{"selector": t.Selector, "name": t.Name, "role": t.Role}
}

// menuItem finds an item of the native menu by its labels from the top.
func menuItem(m *menu.Menu, path []string) *menu.MenuItem {
	for _, it := range m.Items {
		if strings.EqualFold(strings.TrimSpace(strings.ReplaceAll(it.Label, "&", "")), path[0]) {
			if len(path) == 1 {
				return it
			}
			if it.SubMenu != nil {
				return menuItem(it.SubMenu, path[1:])
			}
		}
	}
	return nil
}

// addActTools are the tools that drive the shell as a player does: click, type, keys, the menus and
// the input line. They exist only while acting is allowed.
func (h remoteHost) addActTools(s *remotecontrol.Server, srv *mcp.Server) {
	remotecontrol.AddTool(s, srv, "click", "Click a control of the web shell by selector or accessible name (a button, a tab, a menu item, a toggle), as the player's click does.", true,
		func(ctx context.Context, in actTargetIn) (*mcp.CallToolResult, error) {
			if in.Selector == "" && in.Name == "" {
				return nil, errors.New("give a selector or a name")
			}
			return h.act(ctx, s, "act.click", targetArgs(in))
		})
	remotecontrol.AddTool(s, srv, "type", "Type text into a field of the web shell (an input, a text area, the input line) by selector or accessible name. Never into a password field.", true,
		func(ctx context.Context, in typeIn) (*mcp.CallToolResult, error) {
			if in.Selector == "" && in.Name == "" {
				return nil, errors.New("give a selector or a name")
			}
			a := targetArgs(in.actTargetIn)
			a["text"], a["clear"], a["submit"] = in.Text, !in.Append, in.Submit
			return h.act(ctx, s, "act.type", a)
		})
	remotecontrol.AddTool(s, srv, "key", "Send a key or shortcut (Enter, Escape, Ctrl+K, Alt+ArrowLeft ...) to the focused element of the web shell, or to a control named by selector or name.", true,
		func(ctx context.Context, in keyIn) (*mcp.CallToolResult, error) {
			a := targetArgs(in.actTargetIn)
			a["chord"] = in.Key
			return h.act(ctx, s, "act.key", a)
		})
	remotecontrol.AddTool(s, srv, "drag", "Drag in the web shell as a hand does: pointer down on the source, a series of pointer moves, pointer up (or HTML5 dragstart/dragover/drop when the source is draggable), so the shell's own drag logic runs: panel title bars and tabs to dock zones, float drags, region dividers, the input bar grip. The target may be an element, a point or a named drop zone (drop_zones). With phase start the pointer stays down so the live drop layer can be inspected, then phase end releases it.", true,
		func(ctx context.Context, in dragIn) (*mcp.CallToolResult, error) {
			if in.Phase != "" && !slices.Contains([]string{"all", "start", "end", "cancel"}, in.Phase) {
				return nil, errors.New("phase is all, start, end or cancel")
			}
			where := func(p placeIn) map[string]any {
				m := targetArgs(p.actTargetIn)
				if p.X != nil {
					m["x"] = *p.X
				}
				if p.Y != nil {
					m["y"] = *p.Y
				}
				m["zone"], m["session"] = p.Zone, p.Session
				return m
			}
			steps, delay := in.Steps, in.Delay
			if steps <= 0 {
				steps = 12
			}
			if delay <= 0 {
				delay = 16
			}
			wait := 5*time.Second + time.Duration(min(steps, 200)*min(delay, 500))*time.Millisecond
			return h.actFor(ctx, s, wait, "act.drag", map[string]any{"from": where(in.From), "to": where(in.To), "steps": steps, "delayMs": delay,
				"alt": in.Alt, "ctrl": in.Ctrl, "shift": in.Shift, "phase": in.Phase})
		})
	remotecontrol.AddTool(s, srv, "hover", "Move the pointer over an element or point of the web shell (pointerover, pointerenter, pointermove), for tooltips and hover states.", true,
		func(ctx context.Context, in hoverIn) (*mcp.CallToolResult, error) {
			m := targetArgs(in.actTargetIn)
			if in.X != nil {
				m["x"] = *in.X
			}
			if in.Y != nil {
				m["y"] = *in.Y
			}
			return h.act(ctx, s, "act.hover", m)
		})
	remotecontrol.AddTool(s, srv, "scroll", "Scroll an element of the web shell (wheel event, then scrollTop/scrollLeft), or the page.", true,
		func(ctx context.Context, in scrollIn) (*mcp.CallToolResult, error) {
			m := targetArgs(in.actTargetIn)
			m["dx"], m["dy"] = in.DX, in.DY
			if in.Top != nil {
				m["to"] = map[string]any{"top": *in.Top}
			}
			return h.act(ctx, s, "act.scroll", m)
		})
	remotecontrol.AddTool(s, srv, "focus", "Give an element of the web shell the keyboard focus.", true,
		func(ctx context.Context, in actTargetIn) (*mcp.CallToolResult, error) {
			if in.Selector == "" && in.Name == "" {
				return nil, errors.New("give a selector or a name")
			}
			return h.act(ctx, s, "act.focus", targetArgs(in))
		})
	remotecontrol.AddTool(s, srv, "menu", "Invoke an item of the application's menus by its path, e.g. Tools/Developer Tools (the native menu on a Mac, the window's menu bar elsewhere).", true,
		func(ctx context.Context, in menuIn) (*mcp.CallToolResult, error) {
			path := strings.Split(in.Path, "/")
			for i := range path {
				path[i] = strings.TrimSpace(path[i])
				if path[i] == "" {
					return nil, errors.New("a menu path like Tools/Developer Tools")
				}
			}
			if m := buildMenu(h.a); m != nil {
				it := menuItem(m, path)
				if it == nil || it.Click == nil {
					return nil, errors.New("no menu item " + in.Path)
				}
				it.Click(&menu.CallbackData{MenuItem: it})
				return remotecontrol.Done("invoked %s", in.Path)
			}
			for i, seg := range path {
				if _, err := h.act(ctx, s, "act.click", map[string]any{"name": seg}); err != nil {
					return nil, fmt.Errorf("%s: %w", seg, err)
				}
				if i < len(path)-1 {
					time.Sleep(200 * time.Millisecond) // the submenu opens
				}
			}
			return remotecontrol.Done("invoked %s", in.Path)
		})
	remotecontrol.AddTool(s, srv, "command", "Run a line as the player typed it in a tab's input box: a /command of the client, or text for the game. (/remote is refused: it is the player's alone.)", true,
		func(_ context.Context, in commandIn) (*mcp.CallToolResult, error) {
			line := strings.TrimSpace(in.Line)
			if line == "" || len(line) > 4096 || strings.ContainsAny(line, "\r\n") {
				return nil, errors.New("give one line of at most 4096 bytes")
			}
			if cmd := strings.Fields(strings.TrimPrefix(line, "/")); strings.HasPrefix(line, "/") && len(cmd) > 0 && strings.EqualFold(cmd[0], "remote") {
				return nil, errors.New("/remote is the player's alone")
			}
			if in.World != "" {
				if _, err := h.Worlds(); err != nil {
					return nil, err
				}
			}
			if err := h.a.InputTyped(in.World, line); err != nil {
				return nil, err
			}
			return remotecontrol.Done("ran %q in %q", line, in.World)
		})
}

// addShellTools are the tools that look at the web shell itself: what it drew, as the DOM, the
// accessibility tree and the shell's own view of each world's arrangement.
func (h remoteHost) addShellTools(s *remotecontrol.Server, srv *mcp.Server) {
	remotecontrol.AddTool(s, srv, "shell", "What the web shell holds and drew: per world the widget arrangement it reads (with a hash) and the layout the engine sent it, its panels, and the elements of the layout (regions, docks, widgets, dialogs: box, visible or why not), toolbar toggles, viewport, theme and density state. Compare the hashes with the engine's own view (state worlds/<w>/windows, wpmu.ui.arrangement).", false,
		func(ctx context.Context, _ remoteNoIn) (*mcp.CallToolResult, error) {
			return h.shellAsk(ctx, s, "shell", nil)
		})
	remotecontrol.AddTool(s, srv, "drop_zones", "Where a drag may land in each open world's dock layout, in window coordinates: tab into a region, a new region beside one (free mode), float, the input bar beside the text or full width. Computed from the layout on request, also with no drag going; use the zone ids as the target of drag. While a drag is held (phase start) the live drop layer is also in dom_query ([data-testid=drop-zone]).", false,
		func(ctx context.Context, in dropZonesIn) (*mcp.CallToolResult, error) {
			return h.shellAsk(ctx, s, "zones", map[string]any{"session": in.Session})
		})
	remotecontrol.AddTool(s, srv, "dom_query", "Elements of the web shell matching a CSS selector: tag, id, classes, role, accessible name, text, data-* and aria attributes, bounding box, and whether it is drawn (and why not: display none, hidden, zero size, outside the window). Input values are never returned.", false,
		func(ctx context.Context, in domQueryIn) (*mcp.CallToolResult, error) {
			if in.Selector == "" || len(in.Selector) > 500 {
				return nil, errors.New("give a CSS selector")
			}
			return h.shellAsk(ctx, s, "dom.query", map[string]any{"selector": in.Selector, "limit": in.Limit, "visibleOnly": in.VisibleOnly})
		})
	remotecontrol.AddTool(s, srv, "dom_tree", "The accessibility tree of the web shell (or below a selector), compact: role, name, state, and the box of landmarks and dialogs. Hidden parts are left out.", false,
		func(ctx context.Context, in domTreeIn) (*mcp.CallToolResult, error) {
			return h.shellAsk(ctx, s, "dom.tree", map[string]any{"selector": in.Selector, "depth": in.Depth})
		})
	remotecontrol.AddTool(s, srv, "dom_html", "The outer HTML of the first element matching a selector, without scripts, styles and input values, at most 60 KB.", false,
		func(ctx context.Context, in domHTMLIn) (*mcp.CallToolResult, error) {
			if in.Selector == "" {
				return nil, errors.New("give a CSS selector")
			}
			return h.shellAsk(ctx, s, "dom.html", map[string]any{"selector": in.Selector})
		})
}
