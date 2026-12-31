// SPDX-License-Identifier: GPL-3.0-or-later

package app

// previewhost.go: `--preview-host`, the client without its window. The real App and engine run on a data folder of
// their own ($WPMU_HOME, which must be given), and the built front end is served on 127.0.0.1 with a websocket in place
// of the Wails bridge (window.go.main.App and window.runtime, previewbridge.js), so an editor can show the client in a
// frame and drive it. It is what WaypointMU Studio's Preview runs for the GUI client display.
//
//	WPMU_HOME=/tmp/x WPMU_PREVIEW_WORLD=game WPMU_PREVIEW_PORT=4201 waypointmu-client --preview-host
//
// It prints one line of JSON, {"url": "http://127.0.0.1:PORT/TOKEN/"}, and runs until its standard input closes.
// Everything is under the token; nothing that leaves the window (dialogs, the system clipboard, other programs,
// downloads, the keychain) is available.

import (
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/waypointmu/waypointmu/front/gui"
	"github.com/waypointmu/waypointmu/lang/lua/mudlet"

	"github.com/waypointmu/waypointmu-client/internal/secrets"
	"github.com/waypointmu/waypointmu/app/config"
)

// previewProtocol is looked for in the program's bytes before it is run with --preview-host (a client from before this
// file would open its window instead).
const previewProtocol = "waypointmu-preview-host-v1"

//go:embed previewbridge.js
var previewBridge []byte

// previewRefused are the bound methods a preview does not have: they need the window, or reach outside it.
var previewRefused = map[string]bool{
	"CopyText": true, "CaptureWindow": true, "CycleWindow": true, "DevToolsExport": true, "DiagLogReveal": true,
	"DiagOpenURL": true, "ExportTheme": true, "Notify": true, "OpenFolder": true, "OpenHelpWindow": true,
	"PanelPopOut": true, "PickFolder": true, "PickPackageFile": true, "Quit": true, "RaiseWindow": true,
	"RequestAttention": true, "RestartSafe": true, "SaveBugReport": true, "SetBadge": true, "SetTitleBarColours": true,
	"TitleBarDoubleClick": true, "TitleBarMenu": true, "WindowList": true, "SpeechStart": true, "SpeechStop": true,
	"SpeechCancel": true, "PairSquatter": true, "FetchLibraries": true, "UpdateLibraries": true,
	"CheckLibraryUpdates": true, "RegistryPackages": true, "MudletRepo": true, "MudletRepoIcon": true,
	// a preview is driven by tools too (the Studio's): accepting a certificate is for a person at the client
	"TrustCertificate": true,
	// nor is changing what packages trust
	"RefreshTrust": true, "AcceptName": true, "ForgetRoot": true, "RemoveConfiguredRoot": true,
	"ForgetRepository": true, "ForgetGame": true, "ForgetTrustedFile": true, "ForgetCertificate": true,
}

// acceptsCertificate reports a yes to a question about a web certificate, which a preview does not give.
func acceptsCertificate(app any, method string, args []json.RawMessage) bool {
	a, ok := app.(*App)
	var id int
	var yes bool
	if !ok || method != "AnswerPackageConsent" || len(args) != 2 ||
		json.Unmarshal(args[0], &id) != nil || json.Unmarshal(args[1], &yes) != nil || !yes {
		return false
	}
	qs, _ := a.PendingPackageConsents()
	for _, q := range qs {
		if q.ID == id {
			return strings.HasPrefix(q.Question, "certificate")
		}
	}
	return false
}

func isPreviewHost(args []string) bool { return len(args) > 0 && args[0] == "--preview-host" }

type previewClipboard struct {
	mu   sync.Mutex
	text string
}

func (c *previewClipboard) ClipboardText() (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.text, true
}

func (c *previewClipboard) SetClipboardText(s string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.text = s
	return nil
}

// previewHub is the pages that are open on the host.
type previewHub struct {
	cut   map[string]uint64 // per session: the last line before the editor cleared the screen
	mu    sync.Mutex
	pages map[*previewPage]bool
	next  int
	asked map[int]chan json.RawMessage
}

type previewPage struct {
	out  chan []byte
	done chan struct{}
}

func (p *previewPage) send(v any) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	select {
	case p.out <- b:
	case <-p.done:
	}
}

func (h *previewHub) emit(_ context.Context, name string, data ...interface{}) {
	if data == nil {
		data = []interface{}{}
	}
	// marshalled here: the payload may change once the caller has it back
	b, err := json.Marshal(map[string]any{"event": name, "data": data})
	if err != nil {
		return
	}
	h.mu.Lock()
	pages := make([]*previewPage, 0, len(h.pages))
	for p := range h.pages {
		pages = append(pages, p)
	}
	h.mu.Unlock()
	for _, p := range pages {
		select {
		case p.out <- b:
		case <-p.done:
		}
	}
}

// previewCall runs a bound method the way Wails does: positional JSON arguments, (value, error) results.
func previewCall(app any, method string, args []json.RawMessage) (result any, err error) {
	defer func() {
		if p := recover(); p != nil {
			result, err = nil, fmt.Errorf("%s: %v", method, p)
		}
	}()
	m := reflect.ValueOf(app).MethodByName(method)
	if !m.IsValid() || previewRefused[method] {
		return nil, fmt.Errorf("not available in the WaypointMU Client yet (App.%s)", method)
	}
	if acceptsCertificate(app, method, args) {
		return nil, fmt.Errorf("a certificate is not accepted in a preview")
	}
	t := m.Type()
	if t.IsVariadic() || len(args) > t.NumIn() {
		return nil, fmt.Errorf("App.%s takes %d arguments, got %d", method, t.NumIn(), len(args))
	}
	in := make([]reflect.Value, t.NumIn())
	for i := range in {
		v := reflect.New(t.In(i))
		if i < len(args) {
			if err := json.Unmarshal(args[i], v.Interface()); err != nil {
				return nil, fmt.Errorf("App.%s, argument %d: %w", method, i+1, err)
			}
		}
		in[i] = v.Elem()
	}
	out := m.Call(in)
	if n := len(out); n > 0 && t.Out(n-1) == reflect.TypeOf((*error)(nil)).Elem() {
		if e, _ := out[n-1].Interface().(error); e != nil {
			return nil, e
		}
		out = out[:n-1]
	}
	if len(out) > 0 {
		return out[0].Interface(), nil
	}
	return nil, nil
}

func (h *previewHub) serveSocket(a *App, w http.ResponseWriter, r *http.Request) {
	c, err := websocket.Accept(w, r, nil) // same origin only
	if err != nil {
		return
	}
	c.SetReadLimit(64 << 20)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	p := &previewPage{out: make(chan []byte, 1024), done: make(chan struct{})}
	h.mu.Lock()
	h.pages[p] = true
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.pages, p)
		h.mu.Unlock()
		close(p.done)
		_ = c.CloseNow()
	}()
	go func() {
		defer cancel()
		for {
			select {
			case b := <-p.out:
				if c.Write(ctx, websocket.MessageText, b) != nil {
					return
				}
			case <-ctx.Done():
				return
			}
		}
	}()
	for {
		_, b, err := c.Read(ctx)
		if err != nil {
			return
		}
		var msg struct {
			ID     int               `json:"id"`
			Method string            `json:"method"`
			Args   []json.RawMessage `json:"args"`
			Reply  int               `json:"reply"`
			Result json.RawMessage   `json:"result"`
		}
		if json.Unmarshal(b, &msg) != nil {
			continue
		}
		if msg.Reply != 0 {
			h.mu.Lock()
			ch := h.asked[msg.Reply]
			delete(h.asked, msg.Reply)
			h.mu.Unlock()
			if ch != nil {
				ch <- msg.Result
			}
			continue
		}
		go func() {
			v, err := previewCall(a, msg.Method, msg.Args)
			if lines, ok := v.([]gui.Line); ok && msg.Method == "Scrollback" && len(msg.Args) > 0 {
				var id string
				_ = json.Unmarshal(msg.Args[0], &id)
				v = h.since(id, lines)
			}
			if err != nil {
				p.send(map[string]any{"id": msg.ID, "error": err.Error()})
			} else {
				p.send(map[string]any{"id": msg.ID, "result": v})
			}
		}()
	}
}

func (h *previewHub) since(session string, lines []gui.Line) []gui.Line {
	h.mu.Lock()
	cut := h.cut[session]
	h.mu.Unlock()
	out := []gui.Line{}
	for _, l := range lines {
		if l.Seq > cut {
			out = append(out, l)
		}
	}
	return out
}

// clear empties the game text the pages show, between two scenes of the editor.
func (h *previewHub) clear(a *App) {
	info, err := a.Hello()
	if err != nil {
		return
	}
	for _, s := range info.Sessions {
		lines, err := a.Scrollback(s.ID, 1<<31-1, 1)
		if err != nil || len(lines) == 0 {
			continue
		}
		h.mu.Lock()
		h.cut[s.ID] = lines[len(lines)-1].Seq
		h.mu.Unlock()
		h.emit(nil, "reset", map[string]string{"session": s.ID})
	}
}

// control asks the open page to do something (click, type, read the screen) and returns what it answered.
func (h *previewHub) control(a *App, w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST", http.StatusMethodNotAllowed)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil || !json.Valid(body) {
		http.Error(w, "a JSON object", http.StatusBadRequest)
		return
	}
	// these need no page: the editor uses them between scenes, when none may be open
	var req struct {
		Op   string `json:"op"`
		Text string `json:"text"`
	}
	if json.Unmarshal(body, &req) == nil {
		switch req.Op {
		case "clear":
			h.clear(a)
			_, _ = w.Write([]byte(`{"ok":true}`))
			return
		case "layout":
			// the scene's arrangement of the widget container; "" is the client's own
			info, err := a.Hello()
			if err == nil {
				for _, s := range info.Sessions {
					if err = a.SetWidgetLayout(s.ID, req.Text); err != nil {
						break
					}
					h.emit(nil, "widget-layout", map[string]string{"session": s.ID})
				}
			}
			if err != nil {
				http.Error(w, err.Error(), http.StatusConflict)
				return
			}
			_, _ = w.Write([]byte(`{"ok":true}`))
			return
		case "input":
			info, err := a.Hello()
			if err == nil && len(info.Sessions) == 0 {
				err = fmt.Errorf("no world is open")
			}
			if err == nil {
				id := info.Sessions[0].ID
				for _, s := range info.Sessions {
					if s.ID == info.Foreground {
						id = s.ID
					}
				}
				err = a.InputTyped(id, req.Text)
			}
			if err != nil {
				http.Error(w, err.Error(), http.StatusConflict)
				return
			}
			_, _ = w.Write([]byte(`{"ok":true}`))
			return
		}
	}
	ch := make(chan json.RawMessage, 1)
	h.mu.Lock()
	var page *previewPage
	for p := range h.pages {
		page = p
	}
	h.next++
	id := h.next
	h.asked[id] = ch
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.asked, id)
		h.mu.Unlock()
	}()
	if page == nil {
		http.Error(w, "the client's page is not open", http.StatusServiceUnavailable)
		return
	}
	page.send(map[string]any{"ask": id, "request": json.RawMessage(body)})
	select {
	case res := <-ch:
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(res)
	case <-time.After(10 * time.Second):
		http.Error(w, "the client's page did not answer", http.StatusGatewayTimeout)
	}
}

// previewSeed puts the editor's game in the data folder before the client reads it: a world $WPMU_PREVIEW_WORLD at
// 127.0.0.1:$WPMU_PREVIEW_PORT (connected once the engine runs), and $WPMU_PREVIEW_THEME as the theme.
func previewSeed() (world string, err error) {
	cfg, err := config.Open(os.Getenv("WPMU_HOME"))
	if err != nil {
		return "", err
	}
	if name := os.Getenv("WPMU_PREVIEW_WORLD"); name != "" {
		port, err := strconv.Atoi(os.Getenv("WPMU_PREVIEW_PORT"))
		if err != nil {
			return "", fmt.Errorf("WPMU_PREVIEW_PORT: %w", err)
		}
		w, err := cfg.SaveWorld(config.World{Name: name, Host: "127.0.0.1", Port: port, TLSVerify: "strict", Encoding: "auto", Via: "direct"})
		if err != nil {
			return "", err
		}
		world = w.ID
	}
	if theme := os.Getenv("WPMU_PREVIEW_THEME"); theme != "" {
		s := cfg.Settings()
		s.Theme = theme
		return world, cfg.SaveSettings(s)
	}
	return world, nil
}

// previewAllow answers what the linked packages ask to be allowed: they are the author's own, in a data folder that is
// thrown away, and a first-use question would sit over every scene. $WPMU_PREVIEW_ASK=1 leaves them on screen.
func previewAllow(ctx context.Context, a *App) {
	if os.Getenv("WPMU_PREVIEW_ASK") == "1" {
		return
	}
	t := time.NewTicker(200 * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			qs, err := a.PendingPermissions()
			if err != nil {
				continue
			}
			for _, q := range qs {
				_ = a.AnswerPermission(q.ID, "always")
			}
		}
	}
}

func runPreviewHost() int {
	fail := func(err error) int {
		fmt.Fprintln(os.Stderr, "preview host:", err)
		return 1
	}
	if os.Getenv("WPMU_HOME") == "" {
		return fail(fmt.Errorf("WPMU_HOME must name the preview's own data folder"))
	}
	hub := &previewHub{cut: map[string]uint64{}, pages: map[*previewPage]bool{}, asked: map[int]chan json.RawMessage{}}
	eventsEmit = hub.emit
	quitApp = func(context.Context) {}
	clip := &previewClipboard{}
	newClipboard = func(context.Context) mudlet.Clipboard { return clip }

	dist, err := fs.Sub(assets, "frontend/dist")
	if err != nil {
		return fail(err)
	}
	index, err := fs.ReadFile(dist, "index.html")
	if err != nil || !strings.Contains(string(index), "<script") {
		return fail(fmt.Errorf("this program was built without its front end (make preview-host)"))
	}
	page := strings.Replace(string(index), "<head>", `<head><script src="./__preview/bridge.js"></script>`, 1)

	world, err := previewSeed()
	if err != nil {
		return fail(err)
	}
	a := NewApp()
	a.sec = secrets.NewMemory()
	// ctx is never App's here, so what App.emit sends (the debugger's answers among it) goes to the pages this way
	a.emitHook = func(name string, payload any) { hub.emit(context.Background(), name, payload) }
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	a.mu.Lock()
	a.starting = make(chan struct{})
	starting := a.starting
	a.mu.Unlock()
	cfg, eng, err := a.build(ctx)
	// ctx stays out of App: everything that needs the Wails window checks for it
	a.mu.Lock()
	a.cfg, a.eng, a.initErr = cfg, eng, err
	a.mu.Unlock()
	close(starting)
	if err != nil {
		return fail(err)
	}
	eng.Start()
	a.watchFolders(ctx.Done())
	go previewAllow(ctx, a)
	if world != "" {
		// connected before a page is there, so the page opens on the game and measures its text area in full
		if _, err := a.Connect(ConnectTarget{WorldID: world}); err != nil {
			fmt.Fprintln(os.Stderr, "preview host: connect:", err)
		}
	}

	raw := make([]byte, 24)
	if _, err := rand.Read(raw); err != nil {
		return fail(err)
	}
	prefix := "/" + hex.EncodeToString(raw) + "/"
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return fail(err)
	}
	host := ln.Addr().String()
	files := http.StripPrefix(prefix, http.FileServerFS(dist))
	srv := &http.Server{ReadHeaderTimeout: 10 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != host || !strings.HasPrefix(r.URL.Path, prefix) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		switch strings.TrimPrefix(r.URL.Path, prefix) {
		case "", "index.html":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = io.WriteString(w, page)
		case "__preview/bridge.js":
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
			_, _ = w.Write(previewBridge)
		case "__preview/ws":
			hub.serveSocket(a, w, r)
		case "__preview/control":
			hub.control(a, w, r)
		default:
			files.ServeHTTP(w, r)
		}
	})}
	go func() { _ = srv.Serve(ln) }()
	line, _ := json.Marshal(map[string]string{"url": "http://" + host + prefix, "protocol": previewProtocol})
	fmt.Println(string(line))
	_, _ = io.Copy(io.Discard, os.Stdin)
	_ = srv.Close()
	eng.Close()
	return 0
}
