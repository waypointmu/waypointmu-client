// SPDX-License-Identifier: GPL-3.0-or-later

package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/waypointmu/waypointmu-client/internal/platform"
	"github.com/waypointmu/waypointmu/app"

	"github.com/waypointmu/waypointmu/lang/lua/mudlet"
	wsession "github.com/waypointmu/waypointmu/session"
	"github.com/waypointmu/waypointmu/world"

	"github.com/waypointmu/waypointmu/tfe"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/waypointmu/waypointmu-client/internal/appupdate"
	"github.com/waypointmu/waypointmu-client/internal/datahist"
	"github.com/waypointmu/waypointmu-client/internal/diag"
	"github.com/waypointmu/waypointmu-client/internal/online"
	"github.com/waypointmu/waypointmu-client/internal/secrets"
	"github.com/waypointmu/waypointmu/app/attach"
	"github.com/waypointmu/waypointmu/app/config"
	"github.com/waypointmu/waypointmu/app/engine"
	"github.com/waypointmu/waypointmu/app/relay"
	"github.com/waypointmu/waypointmu/diaglog"
	"github.com/waypointmu/waypointmu/front/gui"
	"github.com/waypointmu/waypointmu/front/remote"
	"github.com/waypointmu/waypointmu/head"
	"github.com/waypointmu/waypointmu/swp/proto"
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
	dlog    *diaglog.Log // the diagnostics log (app_dlog.go)
	// previousVersion is the desktop client that ran here before this start, "" when none is
	// recorded: with usedBefore that is 0.4.x or earlier, without it a first start (app_lastrun.go)
	previousVersion string
	usedBefore      bool
	// starting is open while startup builds the engine, and closed once the engine (or its error) is
	// stored: a call the window makes meanwhile waits for it instead of failing as "not running"
	// (the first start installs the bundled packages, which can take seconds on a slow disk).
	starting chan struct{}

	help   helpClient      // the help window's process (helpwin.go)
	dtv    devtoolsView    // the Developer Tools stream and its pop-out window (devtools.go, devtoolswin.go)
	pops   panelPops       // a world's panels popped out into windows of their own (panelwin.go)
	att    *attach.Service // the engines this window is attached to (app_attach.go)
	online *online.Client  // the Waypoint Online sign-in (app_online.go)
	hosted *online.Hosted  // and its public relay
	// hostedRoute: the /connect being carried out names a world of the public relay (app_relays.go).
	hostedRoute bool
	offered     sync.Map    // link offers made this run (app_relaylinks.go)
	dbg         debugState  // DevTools' debug protocol client routing (debugger.go)
	wins        winRegistry // every open window of the app, the children's too (winlist.go, app_winlist.go)

	remoteCtl remoteState // the remote-control server's switch (remotecontrol.go)
	disk      diskHost    // the File Manager's backend over granted folders (app_disk.go)

	cloudOn  bool             // cloud features (the data layer's history) are enabled; false: hidden and inert (app_datahist.go)
	platform datahist.Account // the platform account history is read with (app_datahist.go); nil: none signed in

	emitHook func(name string, payload any) // tests: receives what emit would send the window
}

// The parts of the Wails runtime the engine is built with; --preview-host has its own (previewhost.go).
var (
	eventsEmit   = wailsruntime.EventsEmit
	quitApp      = wailsruntime.Quit
	newClipboard = func(ctx context.Context) mudlet.Clipboard { return wailsClipboard{ctx} }
)

// NewApp creates the App; the engine is built in startup.
func NewApp() *App {
	return &App{sec: newSecrets()}
}

var errNotReady = errors.New("the WaypointMU engine is not running")

// startWait is how long a call waits for a startup that is still building the engine.
const startWait = 2 * time.Minute

// waitStarted blocks while startup is still building the engine; it returns at once when startup
// has finished, or has not begun.
func (a *App) waitStarted() {
	a.mu.RLock()
	ch := a.starting
	a.mu.RUnlock()
	if ch == nil {
		return
	}
	select {
	case <-ch:
	case <-time.After(startWait):
	}
}

func (a *App) engine() (*engine.Engine, error) {
	a.waitStarted()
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

// service is the part of the client that is the same on every platform (waypointmu/app).
func (a *App) service() (*app.Service, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	cfg, err := a.config()
	if err != nil {
		return nil, err
	}
	return app.NewService(e, cfg, a.sec), nil
}

func (a *App) config() (*config.Store, error) {
	a.waitStarted()
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.cfg == nil {
		return nil, errNotReady
	}
	return a.cfg, nil
}

// built is what startup has so far, without waiting. The engine runs the player's startup scripts
// while it is being made: what those scripts call back into must not wait for startup to finish, or
// startup waits on itself.
func (a *App) built() (*config.Store, *engine.Engine) {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.cfg, a.eng
}

// startup is called by Wails before the window loads.
func (a *App) startup(ctx context.Context) {
	starting := make(chan struct{})
	a.mu.Lock()
	a.starting = starting
	a.mu.Unlock()
	cfg, eng, err := a.build(ctx)
	a.mu.Lock()
	a.ctx, a.cfg, a.eng, a.initErr = ctx, cfg, eng, err
	a.mu.Unlock()
	close(starting)                  // calls the window made while the engine was being built go on
	platform.FixEditMenu(a.emitMenu) // macOS: let Cmd+Z / Shift+Cmd+Z reach the code editor
	a.startWindowList()              // the Window menu and Cmd-` know every window of the app (winlist.go)
	if err != nil {
		slog.Error("startup failed", "err", err)
		return
	}
	eng.Start()
	a.startAttach(cfg)
	a.runOnline(ctx)
	a.watchFolders(ctx.Done())
	platform.StartDesktop(func(name string, payload any) { eventsEmit(ctx, name, payload) })
}

// configDir is the data folder shared with wpmu (waypointmu/paths: ~/.wpmu, %APPDATA%\WaypointMU
// on Windows, or $WPMU_HOME), where client.json and the world list live.
func configDir() (string, error) { return config.DefaultDir() }

func (a *App) build(ctx context.Context) (*config.Store, *engine.Engine, error) {
	dir, err := configDir()
	if err != nil {
		return nil, nil, err
	}
	if os.Getenv("WPMU_HOME") == "" {
		// once: the client's old folder (<config>/WaypointMU)
		old, _ := config.OldDir()
		if got, err := config.Migrate(dir, old); err != nil {
			slog.Warn("moving settings into ~/.wpmu", "err", err)
		} else if len(got) > 0 {
			slog.Info("moved settings into ~/.wpmu", "files", got)
		}
	}
	a.recordRun(dir) // before anything else writes in the data folder
	// the diagnostics log (app_dlog.go): an earlier crash goes in, this run's is caught
	dl := openDiagLog(dir)
	a.mu.Lock()
	a.dlog = dl
	a.mu.Unlock()
	cfg, err := config.Open(dir)
	if err != nil {
		dl.Errorf("boot", "", "the settings could not be read: %v", err)
		return nil, nil, err
	}
	a.mu.Lock()
	a.cfg = cfg // for built(); config() still waits for startup to finish
	a.mu.Unlock()
	if _, err := cfg.SeedDefaultWorlds(); err != nil { // a first start: Typhon Accords (internal/config)
		slog.Warn("the default world could not be added", "err", err)
	}
	for _, w := range cfg.Worlds() {
		dl.AddSecret(cfg.FilePassword(w.ID)) // a world's password is never written, whatever surrounds it
	}
	// The working directory (/sh, a relative /load, /log or /save) is the one the app was started
	// in when that is a real directory (started from a terminal). Started from Finder or the Dock it
	// is "/", which is no use: then the scripts folder (Settings > Scripts), else the home folder.
	if work := startDir(cfg.Settings().ScriptsDir); work != "" {
		_ = os.Chdir(work)
	}
	st := cfg.Settings()
	upd := appupdate.New(appupdate.Options{Version: updaterVersion(), DataDir: dir, Quit: func() { quitApp(ctx) }}) // /update, /restart, Settings > Updates
	hosted := a.startOnline(ctx, dir, dl.AddSecret)
	eng, err := engine.New(engine.Options{
		Emit: gui.EmitFunc(func(name string, data any) {
			eventsEmit(ctx, name, data)
			a.pops.tee(name, data)      // popped-out panels follow the model stream (panelwin.go)
			a.menusEvent(name, data)    // the native menu follows the world menus (app_menus.go)
			a.sectionsEvent(name, data) // and its Window menu the extensions' sections (app_winlist.go)
		}),
		Version: version,
		Home:    testHome(),
		Source:  buildSource, EngineSource: engineSource,
		Mode:         startMode,
		NoSystemRC:   noSystemRC(), // app_boot.go: only root or developer mode
		LocalEcho:    st.LocalEcho,
		EmojiType:    st.EmojiType,
		Quit:         func() { quitApp(ctx) },
		DataDir:      dir,
		Worlds:       func() []tfe.WorldInfo { return tfWorlds(cfg) },
		PermFile:     filepath.Join(dir, "client-grants.json"),
		HistoryDir:   config.HistoryDir(dir),
		SavedWorldID: savedWorldID(cfg),
		HistoryMax:   func() int { return cfg.Settings().HistoryMax },
		Clipboard:    newClipboard(ctx),
		Screens:      platform.ScreenIsolation(),       // frameguard_darwin.m: packages' screens
		Dialogs:      newWailsDialogs(a.windowContext), // wpmu.dialog: the file panels (app_dialogs.go)
		// speech to text (internal/engine/speech.go)
		SpeechConsent:  func() bool { return cfg.Settings().SpeechConsent },
		SpeechLanguage: func() string { return cfg.Settings().SpeechLanguage },
		Diag:           dl,
		Relays:         appRelays{a}, // /connect -r (app_relays.go)
		Relay:          hosted,       // worlds that go through the public relay (app_online.go)
		Via:            savedVia(cfg),
		Updater:        upd,
		Remote:         a.remoteCommand, // the player's /remote (remotecontrol.go)
		OpenFolder: func(p string) error {
			if err := os.MkdirAll(p, 0o700); err != nil {
				return err
			}
			return startShell(p, false)
		},
	})
	if err == nil {
		applyEngineSettings(eng, cfg)
		// from the start: the engine asks which passwords are the keychain's (/saveworld leaves them out)
		app.NewService(eng, cfg, a.sec)
		retiredOverrideNote(dir, eng.Note) // retired.go
		// look for an update once the window is up and then daily; a found one is said in the console and
		// shown in the window's bar (app_update.go)
		go watchForUpdates(ctx, upd, func(msg string) {
			eng.Say("", "% "+msg)
			eventsEmit(ctx, "update", nil)
		})
		// wpmu.ui.focus: panel focus lives in the window, which carries the /winnav operation out
		eng.SetFocusFunc(func(world, op, arg string) (any, error) {
			eventsEmit(ctx, "winnav", map[string]string{"op": op, "arg": arg})
			return nil, nil
		})
	}
	return cfg, eng, err
}

// tfWorlds are the saved worlds as TinyFugue knows them (no keychain password: the window's
// Connect supplies it).
func tfWorlds(cfg *config.Store) []tfe.WorldInfo {
	var out []tfe.WorldInfo
	for _, w := range cfg.Worlds() {
		t := tfe.WorldInfo{Name: config.TFWorldName(w.Name), Type: w.Type, Host: w.Host, Port: strconv.Itoa(w.Port), SSL: w.TLS, Password: cfg.FilePassword(w.ID), Charset: w.Encoding}
		if w.Login != nil {
			t.Character = w.Login.CharName
		}
		out = append(out, t)
	}
	return out
}

// applyEngineSettings pushes the settings the engine uses (waypointmu/app).
func applyEngineSettings(e *engine.Engine, cfg *config.Store) {
	app.NewService(e, cfg, nil).ApplySettings()
}

// shutdown is called by Wails on exit: close every connection.
func (a *App) shutdown(context.Context) {
	a.stopRemote()
	a.closeHelp()
	a.closeDevtoolsPop()
	a.closeDebug()
	a.closePanelPops()
	if s, err := a.attachSvc(); err == nil {
		s.Close()
	}
	if _, h, err := a.onlineSvc(); err == nil {
		h.Shutdown() // the public relay keeps its games
	}
	if e, err := a.engine(); err == nil {
		e.Close()
	}
	if l := a.diagLog(); l != nil {
		l.ReleaseCrashes() // a clean exit: no crash to keep
		l.Close()
	}
}

// beforeClose remembers the window geometry; it never prevents closing.
func (a *App) beforeClose(ctx context.Context) bool {
	if cfg, err := a.config(); err == nil {
		w, h := wailsruntime.WindowGetSize(ctx)
		x, y := wailsruntime.WindowGetPosition(ctx)
		max := wailsruntime.WindowIsMaximised(ctx)
		saved := SafeWindow(ctx, config.Window{X: x, Y: y, Width: w, Height: h, Maximised: max}, 700, 420)
		if err := cfg.SaveWindow(saved); err != nil {
			slog.Warn("save window state", "err", err)
		}
	}
	return false
}

// domReady restores the window position (the size is applied at creation).
func (a *App) domReady(ctx context.Context) {
	platform.FixEditMenu(a.emitMenu)
	reapplyWindowMenu()
	a.screenshotAid(ctx)
	cfg, err := a.config()
	if err != nil {
		return
	}
	w := cfg.Window()
	if !w.Valid || ResetWindowRequested(os.Args[1:]) {
		return
	}
	ApplyWindow(ctx, w, 700, 420) // clamped to the screen that is here now; maximised means zoomed here
}

func (a *App) emit(name string, payload any) {
	a.mu.RLock()
	ctx, hook := a.ctx, a.emitHook
	a.mu.RUnlock()
	if hook != nil {
		hook(name, payload)
		return
	}
	if ctx != nil {
		eventsEmit(ctx, name, payload)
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
	Sessions   []attach.SessionView `json:"sessions"`
	Foreground string               `json:"foreground"`
}

// Hello returns the version and the sessions.
// HelpPackage is the installed help package, for the help browser when it opens in this window (frontend help/load.ts).
func (a *App) HelpPackage() engine.HelpPackage {
	a.mu.RLock()
	cfg := a.cfg
	a.mu.RUnlock()
	dir := ""
	if cfg != nil {
		dir = cfg.Dir()
	}
	return engine.ReadHelpPackage(dir, version)
}

func (a *App) Hello() (HelloInfo, error) {
	e, err := a.engine()
	if err != nil {
		return HelloInfo{}, err
	}
	ss, fg := e.Sessions()
	return HelloInfo{Version: version, Engine: engineVersion(), Sessions: nonNil(append(attach.Views(ss), a.remoteViews()...)), Foreground: fg}, nil
}

// ListSessions lists the sessions.
func (a *App) ListSessions() ([]attach.SessionView, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	ss, _ := e.Sessions()
	return nonNil(append(attach.Views(ss), a.remoteViews()...)), nil
}

// ConnectTarget is a saved world or a quick connect (the UI's ConnectTarget).
type ConnectTarget = app.ConnectTarget

// Connect opens a connection: here, or in the attached engine the world (or t.Via) names.
func (a *App) Connect(t ConnectTarget) (engine.SessionInfo, error) {
	svc, err := a.service()
	if err != nil {
		return engine.SessionInfo{}, err
	}
	if t.WorldID == "" && t.Via != "" && t.Via != "direct" && t.Via != relay.Via {
		// Quick connect on a relay (its group's "Open new worlds on"): an address opened there (it logs in there, if at all)
		at, err := a.attachSvc()
		if err != nil {
			return engine.SessionInfo{}, err
		}
		in, err := at.OpenOn(t.Via, proto.World{Name: t.Name, Host: t.Host, Port: t.Port, TLS: t.TLS})
		if err == nil {
			_ = svc.Engine().SetLastRelay(in.Via)
		}
		return in, err
	}
	if t.WorldID != "" {
		w, err := svc.Config().World(t.WorldID)
		if err != nil {
			return engine.SessionInfo{}, err
		}
		via := w.Via
		if t.Via != "" {
			via = t.Via
		}
		if via != "" && via != "direct" && via != relay.Via {
			at, err := a.attachSvc()
			if err != nil {
				return engine.SessionInfo{}, err
			}
			return a.connectViaRelay(at, via, w, false)
		}
	}
	return svc.Connect(t)
}

// connectViaRelay opens the saved world w through the relay via. A linked world goes by the
// record's id (refId): the relay's own record, whatever either side calls it; one that is not
// linked goes by host, port and name as before, and when the relay's reply carries the record a
// link is offered (never applied). A live session of the world is attached to; another connection
// is made only when another is asked for (fresh, ConnectAnother).
func (a *App) connectViaRelay(at *attach.Service, via string, w config.World, fresh bool) (engine.SessionInfo, error) {
	rel, rec, linked := at.FollowLink(w.ID)
	linked = linked && rel == via
	if !fresh {
		if in, ok := a.heldSession(at, via, w); ok {
			a.linkRelaySession(in.ID, w.ID, false)
			a.offerLink(at, in.ID, w)
			return in, nil
		}
		if !linked && w.RelayWorld != "" && via == w.Via {
			in, err := at.OpenRelayWorld(via, w.RelayWorld) // a shortcut to the relay's own world
			if err == nil {
				a.linkRelaySession(in.ID, w.ID, false)
			}
			return in, err
		}
	}
	req := proto.World{Name: w.Name, Host: w.Host, Port: w.Port, TLS: w.TLS, Type: w.Type, GameType: w.GameType}
	if linked {
		req.RefID = rec
	}
	req.Fresh = fresh
	in, err := at.OpenWorld(via, req)
	if err != nil {
		return in, err
	}
	a.linkRelaySession(in.ID, w.ID, false)
	if !linked {
		a.offerLink(at, in.ID, w)
	}
	return in, nil
}

// ConnectAnother opens another connection of a saved world that goes through a relay, even when the
// relay holds a live one (feature ids: the request says fresh). Connect never does: a second open
// of a live world attaches to it.
func (a *App) ConnectAnother(worldID string) (engine.SessionInfo, error) {
	svc, err := a.service()
	if err != nil {
		return engine.SessionInfo{}, err
	}
	w, err := svc.Config().World(worldID)
	if err != nil {
		return engine.SessionInfo{}, err
	}
	if w.Via == "" || w.Via == "direct" || w.Via == relay.Via {
		return svc.Connect(ConnectTarget{WorldID: worldID})
	}
	at, err := a.attachSvc()
	if err != nil {
		return engine.SessionInfo{}, err
	}
	return a.connectViaRelay(at, w.Via, w, true)
}

// Disconnect closes a session's connection.
func (a *App) Disconnect(id string) error {
	if r := a.remote(id); r != nil {
		return r.Disconnect(id)
	}
	svc, err := a.service()
	if err != nil {
		return err
	}
	return svc.Disconnect(id)
}

// Dismiss closes a session's tab.
func (a *App) Dismiss(id string) error {
	if r := a.remote(id); r != nil {
		return r.Dismiss(id)
	}
	svc, err := a.service()
	if err != nil {
		return err
	}
	return svc.Dismiss(id)
}

// Foreground brings a session to the front ("" = the console).
func (a *App) Foreground(id string) error {
	if r := a.remote(id); r != nil {
		if e, err := a.engine(); err == nil {
			e.SetMenuFocus(id) // its world menus, when its scripts run here (app_menus.go)
		}
		return r.Focus(id)
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	e.Foreground(id)
	return nil
}

// InputModes are the input line modes packages offer in a session's world (wpmu.input.modes); a
// remote session has none.
func (a *App) InputModes(id string) ([]head.InputModeSet, error) {
	if a.remote(id) != nil {
		return nil, nil
	}
	svc, err := a.service()
	if err != nil {
		return nil, err
	}
	return svc.InputModes(id), nil
}

// InputMode sends the input box with a mode chosen: the engine puts the prefix in front.
func (a *App) InputMode(id, text string, m engine.ModeLine, byPlayer bool) error {
	if a.remote(id) != nil {
		return errors.New("input modes are not available in a remote session: nothing was sent")
	}
	svc, err := a.service()
	if err != nil {
		return err
	}
	return svc.InputMode(id, text, m, byPlayer)
}

// InputText reports what a session's input box holds now (every change), so scripts read it
// (wpmu.input.get, Mudlet's getCmdLine). A remote session's box is not reported.
func (a *App) InputText(id, text string) error {
	if a.remote(id) != nil {
		return nil
	}
	svc, err := a.service()
	if err != nil {
		return err
	}
	svc.InputText(id, text)
	return nil
}

// Input runs a line in a session ("" = the console) as tf runs one typed at its prompt. It is the
// window's way for everything that is not wholly the player's own: a button, a link, a pane, a
// layout, an input line something else wrote on. Such a line cannot raise what code may do.
func (a *App) Input(id, text string) error { return a.input(id, text, false) }

// InputTyped is Input for a line the player entered in the input box, every character their own.
func (a *App) InputTyped(id, text string) error { return a.input(id, text, true) }

func (a *App) input(id, text string, byPlayer bool) error {
	if r := a.remote(id); r != nil {
		for _, l := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
			if err := unbuiltCommand(l, true); err != nil {
				return err
			}
			if cmd := remote.CommandName(l); cmd != "" && commandRoute(cmd, true) == destControl {
				if err := a.controlLine(r, id, l, byPlayer); err != nil {
					return err
				}
				continue
			}
			if attach.IsPackageCommand(l) {
				// the world's packages are this computer's (waypointmu 25 5.3), never the relay's. Ahead
				// of the client-level commands below, which would run it for no world.
				e, err := a.engine()
				if err != nil {
					return err
				}
				run := e.PackageCommand
				if byPlayer {
					run = e.PlayerPackageCommand
				}
				run(a.packageWorld(id), l)
				continue
			}
			if remote.CommandName(l) == "extensions" {
				// the attached world's extensions, too, are this computer's
				if e, err := a.engine(); err == nil {
					run := e.AttachedTyped
					if byPlayer {
						run = e.AttachedPlayer
					}
					if run(id, l) {
						continue
					}
				}
			}
			if remote.RouteTyped(l) == remote.Here {
				// a client-level command (/connect, /quit, /devtools, /help...) acts on this computer,
				// whichever tab it was typed in (waypointmu docs/design/05-forwarding.md, "Relays")
				e, err := a.engine()
				if err != nil {
					return err
				}
				_ = r.Note(id, "% on this computer: "+strings.TrimSpace(l))
				run := e.ExecTyped
				if byPlayer {
					run = e.ExecPlayer
				}
				run(id, l) // its output, now and when its work finishes, shows in this tab; a typed line,
				// so /addworld and /listworlds open this window's World manager (cairn-gtf's cairn-worlds.tf)
				continue
			}
			if !r.Secret(id) {
				// the world's scripts run here (waypointmu 25 5.3): TF's commands (/def, /lua, /js)
				// and the local aliases act on this computer; what is left goes to the relay
				if e, err := a.engine(); err == nil {
					run := e.AttachedTyped
					if byPlayer {
						run = e.AttachedPlayer
					}
					if run(id, l) {
						continue
					}
				}
			}
			if err := r.SendLine(id, l); err != nil {
				return err
			}
		}
		return nil
	}
	for _, l := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		if err := unbuiltCommand(l, false); err != nil {
			return err
		}
	}
	svc, err := a.service()
	if err != nil {
		return err
	}
	svc.Input(id, text, byPlayer)
	return nil
}

// Resize is the output area's size in character cells.
func (a *App) Resize(id string, cols, rows int) error {
	if r := a.remote(id); r != nil {
		// this engine lays its own output (/package tables) out for the window too
		if svc, err := a.service(); err == nil {
			svc.Resize("", cols, rows)
		}
		return r.Resize(id, cols, rows)
	}
	svc, err := a.service()
	if err != nil {
		return err
	}
	svc.Resize(id, cols, rows)
	return nil
}

// Scrollback returns up to limit lines older than beforeSeq (0 = the newest).
func (a *App) Scrollback(id string, beforeSeq, limit int) ([]gui.Line, error) {
	if r := a.remote(id); r != nil {
		ls, err := r.Scrollback(id, uint64(max(beforeSeq, 0)), limit)
		return nonNil(ls), err
	}
	svc, err := a.service()
	if err != nil {
		return nil, err
	}
	return svc.Scrollback(id, beforeSeq, limit), nil
}

// FetchImage fetches a picture a game named (src exactly as the game wrote it) for a session: the
// engine applies the world's pictures setting and the fetch rules, and the window gets a data: URI.
// A refused or failed fetch is an error with a short message that is safe to show.
func (a *App) FetchImage(world, src string) (app.ImageResult, error) {
	if a.remote(world) != nil {
		return app.ImageResult{}, errors.New("pictures are not available for this session")
	}
	svc, err := a.service()
	if err != nil {
		return app.ImageResult{}, err
	}
	return svc.FetchImage(world, src)
}

// ConsoleLines returns the console's lines newer than afterSeq.
func (a *App) ConsoleLines(afterSeq int) ([]gui.Line, error) {
	svc, err := a.service()
	if err != nil {
		return nil, err
	}
	return svc.ConsoleLines(afterSeq), nil
}

// Ack records what the window has shown.
func (a *App) Ack(id string, seq int) error {
	if r := a.remote(id); r != nil {
		return r.Ack(id, uint64(max(seq, 0)))
	}
	svc, err := a.service()
	if err != nil {
		return err
	}
	svc.Ack(id, seq)
	return nil
}

// SendGmcp sends a GMCP message.
func (a *App) SendGmcp(id, pkg, data string) error {
	if a.remote(id) != nil {
		return errors.New("GMCP to a session of another engine is not supported yet")
	}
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

// ScriptKeys lists the key chords scripts bound (wpmu.keys) that a press in the session's tab
// reaches; the "scriptkeys" event brings changes. A session held by another engine (a remote one)
// has none here: its scripts' bindings are not forwarded to this window.
func (a *App) ScriptKeys(id string) ([]string, error) {
	if a.remote(id) != nil {
		return []string{}, nil
	}
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return nonNil(e.ScriptKeys(id)), nil
}

// ScriptKey runs the script binding of a chord pressed in the session's tab; false: none took it.
func (a *App) ScriptKey(id, chord string) (bool, error) {
	if a.remote(id) != nil {
		return false, nil
	}
	e, err := a.engine()
	if err != nil {
		return false, err
	}
	return e.ScriptKey(id, chord), nil
}

// TfVars is the window's TinyFugue variables that have changed since the engine started (wrap,
// wrapsize, wrapspace, wrappunct, visual, more): the window pulls them once when it loads, then the
// tfvar events keep it current.
func (a *App) TfVars() (map[string]string, error) {
	e, err := a.engine()
	if err != nil {
		return nil, err
	}
	return e.TFVars(), nil
}

// TfKey runs a bound key with the input line.
func (a *App) TfKey(id, seq, text string, cursor int) (engine.KeyResult, error) {
	if r := a.remote(id); r != nil {
		// the engine that holds the session runs its own key bindings
		return engine.KeyResult{Handled: true, Text: text, Cursor: cursor}, r.Key(id, seq)
	}
	e, err := a.engine()
	if err != nil {
		return engine.KeyResult{}, err
	}
	return e.Key(id, seq, text, cursor), nil
}

// ModelState is the widget trees and the window managers' arrangements: the local engine's and
// every attached engine's (whose trees carry their source).
type ModelState struct {
	Snapshot ModelSnapshot `json:"snapshot"`
	Layouts  []gui.Layout  `json:"layouts"`
}

// ModelSnapshot is ui.Snapshot with each tree's source ("" for the local engine).
type ModelSnapshot struct {
	Trees []attach.SourcedTree `json:"trees"`
}

// Model returns what the window draws besides text.
func (a *App) Model() (ModelState, error) {
	e, err := a.engine()
	if err != nil {
		return ModelState{}, err
	}
	s, ls := e.Model()
	trees := attach.LocalTrees(s)
	if r, err := a.attachSvc(); err == nil {
		rt, rl := r.Model()
		trees = append(trees, rt...)
		for _, l := range rl {
			if !e.LocalWM(l.Session) { // an attached tab this computer's scripts arrange (25 5.3)
				ls = append(ls, l)
			}
		}
	}
	return ModelState{Snapshot: ModelSnapshot{Trees: nonNil(trees)}, Layouts: nonNil(ls)}, nil
}

// Activate is a click on a widget.
// PanelPlace is a layout move on a world's panel (Window menu, window mode, a title drag): dock,
// float, tab, untab, hide, show, reset, depth, cycle (19-window-management.md).
// A world of an attached engine keeps this window's layout in that engine (ext.head wm).
func (a *App) PanelPlace(session, window, op, arg string) error {
	if attach.IsRemote(session) && !a.localWM(session) {
		r, err := a.attachSvc()
		if err != nil {
			return err
		}
		return r.PanelPlace(session, window, op, arg)
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.PanelPlace(session, window, op, arg)
}

// PanelDrag is a mouse drag of a panel done by the window manager's own gesture model (title:
// move a float; an edge or corner: resize it; divider: a dock's depth), dx and dy in cells. A
// world whose window manager is an attached engine's has none here: the window places the panel
// itself (PanelPlace).
func (a *App) PanelDrag(session, window, zone string, dx, dy float64) error {
	if attach.IsRemote(session) && !a.localWM(session) {
		return errors.New("the window manager of " + session + " is the relay's")
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.PanelDrag(session, window, zone, dx, dy)
}

// AcceptPanels shows a package's pending panels in a world (the pending notice's Accept on every
// panel of that owner); always also places that package's panels from now on (the world's
// uiPlaceAllow, "Always for this package").
func (a *App) AcceptPanels(session, owner string, always bool) error {
	if attach.IsRemote(session) && !a.localWM(session) {
		// the attached engine's own ui_place decides "always"; here the pending panels are shown
		r, err := a.attachSvc()
		if err != nil {
			return err
		}
		return r.PanelPlace(session, owner, "accept", "")
	}
	e, err := a.engine()
	if err != nil {
		return err
	}
	if always {
		cfg, err := a.config()
		if err != nil {
			return err
		}
		for _, w := range cfg.Worlds() {
			if config.TFWorldName(w.Name) != session || slices.Contains(w.UIPlaceAllow, owner) {
				continue
			}
			w.UIPlaceAllow = append(w.UIPlaceAllow, owner)
			if _, err := cfg.SaveWorld(w); err != nil {
				return err
			}
			applyEngineSettings(e, cfg)
		}
	}
	return e.AcceptPanels(session, owner)
}

// HintSettings are the hint strip's mode and category switches (state.json, "gui" section).
func (a *App) HintSettings() (engine.HintSettings, error) {
	e, err := a.engine()
	if err != nil {
		return engine.HintSettings{Mode: "auto", Categories: map[string]bool{}}, err
	}
	return e.HintSettings(), nil
}

// SetHintSettings saves them.
func (a *App) SetHintSettings(hs engine.HintSettings) error {
	e, err := a.engine()
	if err != nil {
		return err
	}
	return e.SetHintSettings(hs)
}

func (a *App) Activate(id string, act gui.Activation) error {
	local := attach.IsRemote(id) && !attach.IsRemote(act.Tree) && (act.Tree != "" || a.localWM(id))
	if (attach.IsRemote(act.Tree) || attach.IsRemote(id)) && !local {
		r, err := a.attachSvc()
		if err != nil {
			return err
		}
		return r.Activate(id, act)
	}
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
	worlds := cfg.Worlds()
	a.mu.Lock()
	att := a.att
	a.mu.Unlock()
	if att != nil {
		att.SetSavedWorlds(worlds)
	}
	return nonNil(worlds), nil
}

// SaveWorld adds or replaces a world.
func (a *App) SaveWorld(w config.World) (config.World, error) {
	svc, err := a.service()
	if err != nil {
		return config.World{}, err
	}
	return svc.SaveWorld(w)
}

// RenameSession renames a tab's world, also while it is connected: a saved world is renamed with
// it (SaveWorld), a quick connect in the engine only. A relay tab renames its linked local world, else the
// world on the relay (admin devices only; app_relaylinks.go).
func (a *App) RenameSession(id, newName string) error {
	if a.remote(id) != nil {
		return a.renameRelaySession(id, newName)
	}
	svc, err := a.service()
	if err != nil {
		return err
	}
	return svc.RenameSession(id, newName)
}

// DeleteWorld removes a world and its password.
func (a *App) DeleteWorld(id string) error {
	svc, err := a.service()
	if err != nil {
		return err
	}
	return svc.DeleteWorld(id)
}

// SetWorldPassword keeps a world's password in the OS keychain ("" removes it).
func (a *App) SetWorldPassword(id, pw string) error {
	svc, err := a.service()
	if err != nil {
		return err
	}
	return svc.SetWorldPassword(id, pw)
}

// GetSettings returns the settings.
func (a *App) GetSettings() (config.Settings, error) {
	cfg, err := a.config()
	if err != nil {
		return config.Settings{}, err
	}
	st := cfg.Settings()
	if e, err := a.engine(); err == nil {
		st.EmojiType = e.EmojiTypeOn() // a startup file or /emojitype may have changed it
	}
	return st, nil
}

// SaveSettings stores the settings.
func (a *App) SaveSettings(s config.Settings) error {
	svc, err := a.service()
	if err != nil {
		return err
	}
	logWas := a.scriptLogOffered()
	if err := svc.SaveSettings(s); err != nil {
		return err
	}
	if runtime.GOOS == "darwin" && logWas != a.scriptLogOffered() {
		go a.applyNativeMenu() // View > Script Log appears or goes
	}
	return nil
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
	return diag.Collect(diag.Input{Version: version, ConfigDir: dir, DataDir: dir, LogDir: diaglog.Dir(dir)})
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

// WorldType is a TF world type the World manager offers (waypointmu world.TFTypes).
type WorldType struct {
	Type    string `json:"type"`
	Label   string `json:"label"`
	Summary string `json:"summary"`
}

// WorldTypes are the World manager's Type choices and, by game type (session.GameKinds types and
// families), the type a new world starts with.
type WorldTypes struct {
	Types      []WorldType       `json:"types"`
	ByGameType map[string]string `json:"byGameType"`
}

// WorldTypes lists the TF world types the script library knows, for the World manager's Type field.
func (a *App) WorldTypes() WorldTypes {
	out := WorldTypes{ByGameType: map[string]string{}}
	for _, t := range world.TFTypes {
		out.Types = append(out.Types, WorldType{Type: t.Type, Label: t.Label, Summary: t.Summary})
	}
	for _, k := range wsession.GameKinds {
		out.ByGameType[k.Type] = world.DefaultTFType(k.Type)
		out.ByGameType[k.Family] = world.DefaultTFType(k.Family)
	}
	return out
}

// startDir is where the app's working directory should be, or "" to keep the current one: the
// directory it was started in unless that is "/" (Finder, the Dock, `open`), else the scripts folder
// (made if missing), else the home folder.
func startDir(scripts string) string {
	if wd, err := os.Getwd(); err == nil && wd != "/" && wd != "" {
		return ""
	}
	if w := config.ExpandPath(scripts); w != "" {
		if err := os.MkdirAll(w, 0o755); err == nil {
			return w
		}
	}
	if h, err := os.UserHomeDir(); err == nil {
		return h
	}
	return ""
}
