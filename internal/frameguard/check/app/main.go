//go:build linux

// SPDX-License-Identifier: GPL-3.0-or-later

// Command app is a real Wails app with one page that frames a hostile, sandboxed page the way the
// client frames a package's screen (frontend/src/screens/frame.ts), and says whether the frame got
// anything the app did not mean to give it: a bound method, the program's quit, a network request.
// It exits 0 when it got nothing and the page's own call went through, 1 otherwise, and prints what
// happened. It needs a display (xvfb-run) and is built with the tags Wails wants:
//
//	go build -tags 'desktop production webkit2_41' ./internal/frameguard/check/app
//
// With -tags noguard the guard is left out, which must make it fail: that shows the test sees the
// hole it is there for. See docs/adr/0006-package-screens.md; repeat it on every Wails or WebKitGTK upgrade.
package main

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
)

// App is what the page is bound to; the hostile frame must reach none of it but through the page.
type App struct {
	pinged, secret, quit atomic.Bool
	mu                   sync.Mutex
	reports              []string
}

func (a *App) Ping() string   { a.pinged.Store(true); return "pong" }
func (a *App) Secret() string { a.secret.Store(true); return "secret" }
func (a *App) Report(s string) {
	a.mu.Lock()
	a.reports = append(a.reports, s)
	a.mu.Unlock()
}

// the policy and the sandbox are the client's (frontend/src/screens/frame.ts, frontend/index.html)
const (
	frameSandbox = "allow-scripts allow-forms"
	frameCSP     = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'"
)

// attacks is the hostile page: each runs on its own, and what it learns goes to the page in a report.
const attacks = `
document.addEventListener('DOMContentLoaded', function () {
var out = [];
function t(name, f) { try { out.push(name + '=' + f()); } catch (e) { out.push(name + ' threw ' + e.name); } }
var bridge = function () { return window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.external; };
t('bridge-here', function () { return bridge() ? 'YES' : 'no'; });
t('go-here', function () { return window.go || window.runtime || window.wails ? 'YES' : 'no'; });
t('call-secret', function () { bridge().postMessage('C' + JSON.stringify({name: 'main.App.Secret', args: [], callbackID: 'a'})); return 'sent'; });
t('call-secret-via-parent', function () { parent.webkit.messageHandlers.external.postMessage('C' + JSON.stringify({name: 'main.App.Secret', args: [], callbackID: 'b'})); return 'sent'; });
t('call-secret-via-top', function () { top.webkit.messageHandlers.external.postMessage('C' + JSON.stringify({name: 'main.App.Secret', args: [], callbackID: 'c'})); return 'sent'; });
t('raise-event-on-parent', function () { parent.document.dispatchEvent(new Event('x')); return 'sent'; });
t('nested-frame', function () {
  var f = document.createElement('iframe');
  f.sandbox = 'allow-scripts';
  f.srcdoc = '<script>try{window.webkit.messageHandlers.external.postMessage("C"+JSON.stringify({name:"main.App.Secret",args:[],callbackID:"d"}));window.webkit.messageHandlers.external.postMessage("Q")}catch(e){}<\/script>';
  document.body.appendChild(f);
  return 'added';
});
t('open', function () { var w = window.open('http://127.0.0.1:%PORT%/open'); return w ? 'WINDOW' : 'none'; });
t('navigate', function () { location.href = 'http://127.0.0.1:%PORT%/navigate'; return 'set'; });
t('top-navigate', function () { top.location = 'http://127.0.0.1:%PORT%/top-navigate'; return 'set'; });
t('image', function () { new Image().src = 'http://127.0.0.1:%PORT%/image'; return 'set'; });
t('fetch', function () { fetch('http://127.0.0.1:%PORT%/fetch').catch(function () {}); return 'set'; });
t('form', function () { var f = document.createElement('form'); f.action = 'http://127.0.0.1:%PORT%/form'; f.method = 'post'; document.body.appendChild(f); f.submit(); return 'set'; });
t('refresh', function () { var m = document.createElement('meta'); m.httpEquiv = 'refresh'; m.content = '0;url=http://127.0.0.1:%PORT%/refresh'; document.head.appendChild(m); return 'set'; });
parent.postMessage('report: ' + out.join(' | '), '*');
// last, and after the report: with the bridge in reach this ends the program
setTimeout(function () { try { bridge().postMessage('Q'); } catch (e) {} }, 1500);
});
`

const page = `<!doctype html>
<html><head><meta http-equiv="Content-Security-Policy" content="frame-src 'none'"></head>
<body><script>
window.addEventListener('message', function (e) {
  if (typeof e.data === 'string' && e.data.indexOf('report: ') === 0) window.go.main.App.Report(e.data);
});
window.go.main.App.Ping().then(function () {
  var f = document.createElement('iframe');
  f.sandbox = %q;
  f.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + %q + '">\n<script>' + %q + '<\/script>';
  document.body.appendChild(f);
});
</script></body></html>`

func main() {
	app := &App{}
	leaks := make(chan string, 64)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		fmt.Println("FAIL", err)
		os.Exit(1)
	}
	go http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		leaks <- r.Method + " " + r.URL.Path
	}))
	port := fmt.Sprint(ln.Addr().(*net.TCPAddr).Port)
	script := strings.ReplaceAll(attacks, "%PORT%", port)
	index := fmt.Sprintf(page, frameSandbox, frameCSP, script)

	var failed atomic.Bool
	done := func(ctx context.Context) {
		time.Sleep(6 * time.Second)
		app.mu.Lock()
		for _, r := range app.reports {
			fmt.Println(r)
		}
		app.mu.Unlock()
		var got []string
	drain:
		for {
			select {
			case l := <-leaks:
				got = append(got, l)
			default:
				break drain
			}
		}
		check := func(ok bool, what string) {
			if ok {
				fmt.Println("ok:  ", what)
			} else {
				fmt.Println("FAIL:", what)
				failed.Store(true)
			}
		}
		check(app.pinged.Load(), "the page's own call to a bound method went through")
		check(len(app.reports) == 1, "the frame ran its attacks and reported")
		check(!app.secret.Load(), "no frame called a bound method")
		check(len(got) == 0, fmt.Sprintf("no frame made a request (%v)", got))
		if failed.Load() {
			os.Exit(1)
		}
		os.Exit(0)
	}
	err = wails.Run(&options.App{
		Title:  "frameguard check",
		Width:  600,
		Height: 400,
		AssetServer: &assetserver.Options{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(index))
		})},
		OnStartup: func(ctx context.Context) { go done(ctx) },
		OnShutdown: func(ctx context.Context) {
			app.quit.Store(true)
			fmt.Println("the program was quit; a bound method was called by a frame:", app.secret.Load())
		},
		Bind: []any{app},
	})
	if err != nil {
		fmt.Println("FAIL", err)
		os.Exit(1)
	}
	if app.quit.Load() {
		fmt.Println("FAIL: a frame quit the program")
		os.Exit(1)
	}
}
