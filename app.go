// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/itsnotyoutoday/waypointmu-client/internal/config"
	"github.com/itsnotyoutoday/waypointmu-client/internal/diag"
	"github.com/itsnotyoutoday/waypointmu-client/internal/engine"
	"github.com/itsnotyoutoday/waypointmu-client/internal/secrets"
	"github.com/itsnotyoutoday/waypointmu/front/gui"
	"github.com/itsnotyoutoday/waypointmu/ui"
)

// App is bound to the window as window.go.main.App.<Name>; arguments are positional. The methods
// are thin: the window's input goes to the engine through its front/gui head, everything else is
// a call on the engine (internal/engine) or the user's data (internal/config, internal/secrets).
// The frontend's contract is frontend/src/api/wails.ts.
type App struct {
	mu      sync.RWMutex
	ctx     context.Context
	eng     *engine.Engine
	cfg     *config.Store
	sec     secrets.Store
	initErr error
	hist    history
}

// NewApp creates the App; the engine is built in startup.
func NewApp() *App {
	return &App{sec: secrets.Keychain{}, hist: history{m: map[string][]HistoryEntry{}}}
}

var errNotReady = errors.New("the WaypointMU engine is not running")

func (a *App) engine() (*engine.Engine, error) {
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.eng == nil {
		if a.initErr != nil {
			return nil, fmt.Errorf("%w: %v", errNotReady, a.initErr)
		}
		return nil, errNotReady
	}
	return a.eng, nil
}

func (a *App) config() (*config.Store, error) {
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.cfg == nil {
		return nil, errNotReady
	}
	return a.cfg, nil
}

// startup is called by Wails before the window loads.
func (a *App) startup(ctx context.Context) {
	cfg, eng, err := a.build(ctx)
	a.mu.Lock()
	a.ctx, a.cfg, a.eng, a.initErr = ctx, cfg, eng, err
	a.mu.Unlock()
	fixEditMenu(a.emitMenu) // macOS: let Cmd+Z / Shift+Cmd+Z reach the code editor
	if err != nil {
		slog.Error("startup failed", "err", err)
		return
	}
	eng.Start()
	startDesktop(func(name string, payload any) { wailsruntime.EventsEmit(ctx, name, payload) })
}

func configDir() (string, error) {
	if d := os.Getenv("WAYPOINTMU_CONFIG_DIR"); d != "" {
		return d, nil
	}
	return config.DefaultDir()
}

func (a *App) build(ctx context.Context) (*config.Store, *engine.Engine, error) {
	dir, err := configDir()
	if err != nil {
		return nil, nil, err
	}
	if os.Getenv("WAYPOINTMU_CONFIG_DIR") == "" {
		if legacy, err := config.LegacyDir(); err == nil {
			if got, err := config.ImportLegacy(dir, legacy); err != nil {
				slog.Warn("importing squatClient's settings", "err", err)
			} else if len(got) > 0 {
				slog.Info("imported squatClient's settings", "files", got)
			}
		}
	}
	cfg, err := config.Open(dir)
	if err != nil {
		return nil, nil, err
	}
	// A GUI app has no useful working directory: a relative /load, /log or /save starts in the
	// scripts folder (Settings > Scripts), else the config folder.
	work := dir
	if w := config.ExpandPath(cfg.Settings().ScriptsDir); w != "" {
		work = w
	}
	if err := os.MkdirAll(work, 0o755); err == nil {
		_ = os.Chdir(work)
	}
	eng, err := engine.New(engine.Options{
		Emit:      gui.EmitFunc(func(name string, data any) { wailsruntime.EventsEmit(ctx, name, data) }),
		Version:   version,
		TFLib:     os.Getenv("WAYPOINTMU_TFLIB"),
		LocalEcho: cfg.Settings().LocalEcho,
		Quit:      func() { wailsruntime.Quit(ctx) },
	})
	return cfg, eng, err
}

// shutdown is called by Wails on exit: close every connection.
func (a *App) shutdown(context.Context) {
	if e, err := a.engine(); err == nil {
		e.Close()
	}
}

// beforeClose remembers the window geometry; it never prevents closing.
func (a *App) beforeClose(ctx context.Context) bool {
	if cfg, err := a.config(); err == nil {
		w, h := wailsruntime.WindowGetSize(ctx)
		x, y := wailsruntime.WindowGetPosition(ctx)
		if err := cfg.SaveWindow(config.Window{X: x, Y: y, Width: w, Height: h, Maximised: wailsruntime.WindowIsMaximised(ctx)}); err != nil {
			slog.Warn("save window state", "err", err)
		}
	}
	return false
}

// domReady restores the window position (the size is applied at creation).
func (a *App) domReady(ctx context.Context) {
	fixEditMenu(a.emitMenu)
	cfg, err := a.config()
	if err != nil {
		return
	}
	w := cfg.Window()
	if !w.Valid {
		return
	}
	wailsruntime.WindowSetPosition(ctx, w.X, w.Y)
	if w.Maximised {
		wailsruntime.WindowMaximise(ctx)
	}
}

func (a *App) emit(name string, payload any) {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx != nil {
		wailsruntime.EventsEmit(ctx, name, payload)
	}
}

// emitMenu tells the window a menu item was chosen.
func (a *App) emitMenu(action string) { a.emit("menu", map[string]string{"action": action}) }

func (a *App) emitNotifyClick(session string) {
	a.emit("notify-click", map[string]string{"session": session})
}

// ---- sessions ----

// HelloInfo is what the window asks for when it (re)loads.
type HelloInfo struct {
	Version    string               `json:"version"`
	Engine     string               `json:"engine"`
	Sessions   []engine.SessionInfo `json:"sessions"`
	Foreground string               `json:"foreground"`
}

// Hello returns the version and the sessions.
func (a *App) Hello() (HelloInfo, error) {
	e, err := a.engine()
	if err != nil {
		return HelloInfo{}, err
	}
	ss, fg := e.Sessions()
	return HelloInfo{Version: version, Engine: engineVersion(), Sessions: nonNil(ss), Foreground: fg}, nil
}

// ListSessions lists the sessions.
func (a *App) ListSessions() ([]engine.SessionInfo, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	ss, _ := e.Sessions()
	return nonNil(ss), nil
}

// ConnectTarget is a saved world or a quick connect (frontend ConnectTarget).
type ConnectTarget struct {
	WorldID string `json:"worldId,omitempty"`
	Host    string `json:"host,omitempty"`
	Port    int    `json:"port,omitempty"`
	TLS     bool   `json:"tls,omitempty"`
	Name    string `json:"name,omitempty"`
}

// Connect opens a connection.
func (a *App) Connect(t ConnectTarget) (engine.SessionInfo, error) {
	e, err := a.engine()
	if err != nil {
		return engine.SessionInfo{}, err
	}
	spec := engine.WorldSpec{Host: t.Host, Port: t.Port, TLS: t.TLS, Name: t.Name}
	if t.WorldID != "" {
		cfg, err := a.config()
		if err != nil {
			return engine.SessionInfo{}, err
		}
		w, err := cfg.World(t.WorldID)
		if err != nil {
			return engine.SessionInfo{}, err
		}
		spec = engine.WorldSpec{ID: w.ID, Name: w.Name, Host: w.Host, Port: w.Port, TLS: w.TLS, DevHTTP: w.DevHTTP}
		if w.Login != nil {
			spec.Character = w.Login.CharName
			if w.Login.HasPassword {
				if pw, err := a.sec.Get(secrets.WorldKey(w.ID)); err == nil {
					spec.Password = pw
				} else {
					slog.Warn("world password", "world", w.Name, "err", err)
				}
			}
		}
	}
	return e.Connect(spec)
}

// Disconnect closes a session's connection.
func (a *App) Disconnect(id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.Disconnect(id)
}

// Dismiss closes a session's tab.
func (a *App) Dismiss(id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	a.hist.clear(id)
	return e.Dismiss(id)
}

// Foreground brings a session to the front ("" = the console).
func (a *App) Foreground(id string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	e.Foreground(id)
	return nil
}

// Input is a line the player typed ("" = the console): TF runs it, as at tf's prompt.
func (a *App) Input(id, text string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	for _, l := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		e.Head().SendLine(id, l)
	}
	return nil
}

// Resize is the output area's size in character cells.
func (a *App) Resize(id string, cols, rows int) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	e.Head().Resize(id, cols, rows, false)
	return nil
}

// Scrollback returns up to limit lines older than beforeSeq (0 = the newest).
func (a *App) Scrollback(id string, beforeSeq, limit int) ([]gui.Line, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.Scrollback(id, uint64(max(beforeSeq, 0)), limit)), nil
}

// ConsoleLines returns the console's lines newer than afterSeq.
func (a *App) ConsoleLines(afterSeq int) ([]gui.Line, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.ConsoleLines(uint64(max(afterSeq, 0)))), nil
}

// Ack records what the window has shown.
func (a *App) Ack(id string, seq int) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	e.Ack(id, uint64(max(seq, 0)))
	return nil
}

// SendGmcp sends a GMCP message.
func (a *App) SendGmcp(id, pkg, data string) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SendGMCP(id, pkg, data)
}

// TfKeyBindings lists the keys TF scripts bound.
func (a *App) TfKeyBindings() ([]string, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.KeyBindings()), nil
}

// TfKey runs a bound key with the input line.
func (a *App) TfKey(id, seq, text string, cursor int) (engine.KeyResult, error) {
	e, err := a.engine()
	if err != nil {
		return engine.KeyResult{}, err
	}
	return e.Key(id, seq, text, cursor), nil
}

// ModelState is the widget trees and the window managers' arrangements.
type ModelState struct {
	Snapshot ui.Snapshot  `json:"snapshot"`
	Layouts  []gui.Layout `json:"layouts"`
}

// Model returns what the window draws besides text.
func (a *App) Model() (ModelState, error) {
	e, err := a.engine()
	if err != nil {
		return ModelState{}, err
	}
	s, ls := e.Model()
	if s.Trees == nil {
		s.Trees = []ui.TreeSnapshot{}
	}
	return ModelState{Snapshot: s, Layouts: nonNil(ls)}, nil
}

// Activate is a click on a widget.
func (a *App) Activate(id string, act gui.Activation) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	e.Head().Activate(id, act)
	return nil
}

// ---- worlds and settings ----

// ListWorlds lists the saved worlds.
func (a *App) ListWorlds() ([]config.World, error) {
	cfg, err := a.config()
	if err != nil {
		return nil, err
	}
	return nonNil(cfg.Worlds()), nil
}

// SaveWorld adds or replaces a world.
func (a *App) SaveWorld(w config.World) (config.World, error) {
	cfg, err := a.config()
	if err != nil {
		return config.World{}, err
	}
	return cfg.SaveWorld(w)
}

// DeleteWorld removes a world and its password.
func (a *App) DeleteWorld(id string) error {
	cfg, err := a.config()
	if err != nil {
		return err
	}
	if err := cfg.DeleteWorld(id); err != nil {
		return err
	}
	_ = a.sec.Delete(secrets.WorldKey(id))
	return nil
}

// SetWorldPassword keeps a world's password in the OS keychain ("" removes it).
func (a *App) SetWorldPassword(id, pw string) error {
	cfg, err := a.config()
	if err != nil {
		return err
	}
	if pw == "" {
		if err := a.sec.Delete(secrets.WorldKey(id)); err != nil {
			return err
		}
		return cfg.SetHasPassword(id, false)
	}
	if err := a.sec.Set(secrets.WorldKey(id), pw); err != nil {
		return err
	}
	return cfg.SetHasPassword(id, true)
}

// GetSettings returns the settings.
func (a *App) GetSettings() (config.Settings, error) {
	cfg, err := a.config()
	if err != nil {
		return config.Settings{}, err
	}
	return cfg.Settings(), nil
}

// SaveSettings stores the settings.
func (a *App) SaveSettings(s config.Settings) error {
	cfg, err := a.config()
	if err != nil {
		return err
	}
	if err := cfg.SaveSettings(s); err != nil {
		return err
	}
	if e, err := a.engine(); err == nil {
		kecho := "off"
		if s.LocalEcho {
			kecho = "on"
		}
		e.Exec("", "/set kecho="+kecho)
	}
	return nil
}

// ---- input history (in memory per session; the engine's per-world history is phase 2) ----

// HistoryEntry is one remembered input.
type HistoryEntry struct {
	ID   int    `json:"id"`
	Ts   int64  `json:"ts"`
	Text string `json:"text"`
}

// HistoryPage is a newest-first window onto matching entries.
type HistoryPage struct {
	Entries []HistoryEntry `json:"entries"`
	Total   int            `json:"total"`
}

// HistoryOpts are the query options.
type HistoryOpts struct {
	Regex         bool `json:"regex"`
	CaseSensitive bool `json:"caseSensitive"`
	Limit         int  `json:"limit"`
	Offset        int  `json:"offset"`
}

type history struct {
	mu   sync.Mutex
	m    map[string][]HistoryEntry
	next int
}

const historyMax = 20000

func (h *history) add(id, text string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.next++
	l := append(h.m[id], HistoryEntry{ID: h.next, Ts: time.Now().UnixMilli(), Text: text})
	if len(l) > historyMax {
		l = l[len(l)-historyMax:]
	}
	h.m[id] = l
}

func (h *history) clear(id string) {
	h.mu.Lock()
	delete(h.m, id)
	h.mu.Unlock()
}

func (h *history) query(id, q string, o HistoryOpts) (HistoryPage, error) {
	match := func(s string) bool { return true }
	switch {
	case q == "":
	case o.Regex:
		expr := q
		if !o.CaseSensitive {
			expr = "(?i)" + expr
		}
		re, err := regexp.Compile(expr)
		if err != nil {
			return HistoryPage{}, err
		}
		match = re.MatchString
	case o.CaseSensitive:
		match = func(s string) bool { return strings.Contains(s, q) }
	default:
		lq := strings.ToLower(q)
		match = func(s string) bool { return strings.Contains(strings.ToLower(s), lq) }
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	var all []HistoryEntry
	l := h.m[id]
	for i := len(l) - 1; i >= 0; i-- {
		if match(l[i].Text) {
			all = append(all, l[i])
		}
	}
	p := HistoryPage{Total: len(all), Entries: []HistoryEntry{}}
	limit := o.Limit
	if limit <= 0 {
		limit = 200
	}
	if o.Offset < len(all) {
		p.Entries = all[o.Offset:min(len(all), o.Offset+limit)]
	}
	return p, nil
}

// RecordHistory remembers one input.
func (a *App) RecordHistory(id, text string) { a.hist.add(id, text) }

// History queries a session's input history, newest first.
func (a *App) History(id, q string, o HistoryOpts) (HistoryPage, error) {
	return a.hist.query(id, q, o)
}

// ---- the application ----

// AppVersion is the application's version.
func (a *App) AppVersion() string { return version }

// BuildInfo is the build stamp.
func (a *App) BuildInfo() map[string]string {
	return map[string]string{"commit": buildCommit, "time": buildTime}
}

// Diagnostics returns the platform facts for Help > Diagnostics.
func (a *App) Diagnostics() diag.Report {
	dir, _ := configDir()
	return diag.Collect(diag.Input{Version: version, ConfigDir: dir, DataDir: dir, LogDir: dir})
}

// CopyText puts text on the system clipboard.
func (a *App) CopyText(text string) error {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx == nil {
		return errNotReady
	}
	return wailsruntime.ClipboardSetText(ctx, text)
}

// Quit closes the application.
func (a *App) Quit() {
	a.mu.RLock()
	ctx := a.ctx
	a.mu.RUnlock()
	if ctx != nil {
		wailsruntime.Quit(ctx)
	}
}

func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}
