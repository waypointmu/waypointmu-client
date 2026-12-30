# Developing the WaypointMU Client

Notes for working on the desktop client: building it, where things live, and the developer aids. For what the client
is and how to install it, see the [README](../README.md).

The client is a Wails v2 + React app on the [waypointmu](https://github.com/waypointmu/waypointmu) engine. It carries
over from squatClient (retired); what carried over, and in what order, is waypointmu `docs/design/12-squatclient-reuse.md`.

## Launching it

Requirements: Go 1.27, Node 20 or newer. macOS, Linux and Windows are all built and released.

```sh
make dev     # a live window (wails dev): frontend hot reload, Go changes rebuild
make build   # build/bin/WaypointMU.app on macOS
make run     # build, then open the app
make test    # go test -race ./... and the frontend's vitest suite
make lint    # gofmt, go vet, tsc and eslint
```

The Makefile builds its own Wails CLI (v2.10.2) into `.tools/wails` from `tools/wails` the first time: a Wails CLI built with an older Go cannot load Go 1.27 packages ("package ... without types"). Bindings are not generated (`-skipbindings`): the frontend calls `window.go.main.App` directly (`frontend/src/api/wails.ts`).

`make dev` also serves the window at http://localhost:34115, with the Go bindings, for a browser.

Speech to text is a compile-time opt-in (waypointmu `docs/design/18-input-emoji-speech.md`): every Makefile target (`dev`, `build`, `installer-windows`, `exe-windows`, `package-linux`) passes `-tags wpmu_speech`. A plain `go build` leaves it out and the window then shows no microphone. On macOS the recognizer is Apple's on-device speech recognition; macOS asks for the microphone and speech recognition the first time, attributed to the app bundle (open WaypointMU.app; a binary started from a terminal is refused with an explanation). Windows and Linux have no recognizer yet: the window shows no microphone there.

## Libraries

Script libraries are never compiled into the binary (waypointmu ruling R6). The client needs the same libraries as wpmu and shares its library folder (`~/.wpmu/libs`, recorded in `libs.lock`): **cairn-gtf** (WaypointMU's library over the engine's built-in `gtflib`) and **help**, which come with the app and install at the first start, and **mudlet-lua** (Mudlet's Lua library, downloaded when a world needs it). Each is a signed release in waypointmu-libs, listed in the WaypointMU registry.

No environment variable is needed. On the first start with a library missing, the window shows the **Libraries** dialog, wpmu's first-run prompt: what would be downloaded (version, size, licence, source), with Download and Not now. It is a notice and a consent to download, not a licence agreement. "Not now" is remembered in `~/.wpmu/libs.declined` (shared with wpmu); Tools > Libraries and `/fetch_libs` offer it again. Each download is checked against the registry's signature and its sha256; what is installed is used at once (cairn-gtf from the next start). For development, `$GTFLIB` (another gtflib folder) and `$WPMU_SCRIPTLIBS` (a waypointmu-libs checkout) are looked at first. An installed `tf-lib` or `cairn-tf` from an earlier version stays on disk and is never loaded.

## Playing

The window starts on the Home tab, where TinyFugue commands run with no world. Connect with the Worlds dialog, Quick connect (optionally with a character and password), or TF itself:

```
/addworld mygame alice secret 127.0.0.1 4101
/connect mygame
```

An ended world keeps its command window, as in TinyFugue: `/connect` (or any command) runs there in that world's context, and a reconnect continues in the same tab with its scrollback. A slim strip over the faded output says why it ended, with Reconnect and Close tab (Esc hides it). Reconnect opens it again as the world it was, so a quick connect or a TF world logs in again. `/reconnect [world]` typed in the tab runs the same code (it lives in waypointmu's TF host, so wpmu has it too) and also reaches an unnamed `/connect host port` world. A world's login template (world editor) replaces TinyFugue's `connect {name} {password}` when a game wants something else: one line per line, `{name}` and `{password}` substituted, the login delay between lines.

Everything typed goes through TinyFugue first (`/def`, `/bind`, `/set`, history, `%kecho`), then the send boundary (Lua and JS aliases). Game lines go through TF's triggers, then Lua's, then JavaScript's (decision C14). `/lua`, `/loadlua`, `/lua_reload`, `/js`, `/loadjs`, `/scripts on|off`, `/log` work as in wpmu. `/help` opens WaypointMU's own help (below). Each world's command history is kept on disk (`client-history/`) and survives a restart; lines carrying a password are not kept.

**MXP and Pueblo** are decoded as wpmu decodes them (`%mxp` and `%pueblo`: auto, on, off; a world can override them). A link that sends is sent to the game as if typed, through the send boundary but never through TinyFugue, so a link cannot run a client command; a prompt link fills the input line; a URL opens after asking.

**Help** opens in a window of its own (a second process of the app on a local socket, so it can sit beside the game or on another monitor; its place is remembered). `/help <topic>` switches it; an example from a help page is put on the active world's input line, never run. The pages are WaypointMU's help, the same as wpmu's: the `help` library package, installed like the other libraries (offered at first start; `/lib install help`) and read at run time, so nothing of it is bundled into the app, plus this client's own topics in `frontend/src/help/topics`. Without the package the window says `Help is not installed: /lib install help`. The tests read `testdata/libs/help`, the minimum help version this client requires (`make help-fixture`). TinyFugue's manual is not used; `/help copyright` shows the notices.

The client keeps one arrangement of widgets per world. Named layouts come with the waypoint-favlayouts extension.

**Permissions.** A script or package asking for more than its world's sandbox (06) gets a prompt: Allow once, Always allow in this world, Deny. Remembered grants are listed in Preferences > Security, where they can be revoked.

## Files

The client shares one data folder with wpmu (waypointmu `paths`, docs/design/06-preferences-security.md "Where the files are"). Passwords are in the OS keychain (`com.itsnotyoutoday.waypointmu`), never in these files.

| | macOS and Linux | Windows |
|---|---|---|
| Data folder (`$WPMU_HOME` overrides) | `~/.wpmu` | `%APPDATA%\WaypointMU` |
| Shared with wpmu | `libs/`, `libs.lock`, `libs.declined`, `cache/`, `lua/`, `js/`, `worlds.tf` | the same, in the data folder |
| Shared startup file (both clients) | `~/.wpmurc` | `wpmurc.tf` |
| The client's own startup file | `~/.wpmu/clientrc` | `clientrc.tf` |
| The client's settings | `client.json` (window, panes, theme, input and screen heights, Preferences, squatters, the client's own world fields) | the same |
| The client's history and grants | `client-history/`, `client-grants.json` | the same |
| wpmu only | `~/.tfrc`, `worldsets.tf`, `grants.tf` | `%USERPROFILE%\.tfrc`, ... |

At start the client sets `%wpmu_front` to `gui` (wpmu sets `tui`; Lua and JS see `wpmu.front`), loads cairn-gtf and the engine's `gtflib`, then runs the shared startup file and its own `clientrc`. It never reads `~/.tfrc`; put `/load ~/.tfrc` in `clientrc` to use it. A missing startup file is created as a commented starter (examples only). In the shared file, `/if (wpmu_front =~ "gui") ... /endif` runs only in the GUI; stock TinyFugue skips it.

The world list is `worlds.tf` in TinyFugue's `/saveworld` format, so wpmu loads and saves it with its own interpreter and a world added in either client shows up in the other. It holds what TinyFugue knows of a world; the client's richer fields live in `client.json`, keyed by the world's TF name, so a `/saveworld` from wpmu loses none of them. The client never writes a password there (a password wpmu put there is kept and used).

On the first start the client's earlier folder (`<OS config dir>/WaypointMU`), else squatClient's (`SquatClient/`), is read once and never changed: settings, window, squatters and worlds go to `client.json` and `worlds.tf`, each world's history to `client-history/`. A password only squatClient has is copied over when first used.

## Layout

| Path | What it is |
|---|---|
| `main.go`, `bind.go` | The Wails entry: the window's options, the `//go:embed` of `frontend/dist` and `build/appicon.png`, the build stamp the Makefile sets with `-ldflags -X main.version=...`. `bind.go` binds the app's types under their old names (see below) |
| `internal/app` | The bound `App` (`app.go`, `app_*.go`: every call the page makes, `window.go.main.App.*`), the native menu (`menu.go`), the pop-out windows (`helpwin.go`, `panelwin.go`, `devtoolswin.go`), the window list, remote control, the preview host (`previewhost.go`, `previewbridge.js`), bug reports; `entry.go` is what `main.go` calls |
| `internal/platform` | The native, per-OS layer under the app: title bar (`titlebar*`), Dock/taskbar attention and badge, notifications (`native_*`), window capture, the frame guard, the native Window and Edit menus (`menu_darwin.*`, `winlist_*`). cgo files keep their `.h`/`.m` beside them. It calls back into the app only through the hooks in `types.go` |
| `internal/engine` | The engine assembly: loop, hub with the front/gui head, sessions, TinyFugue (lang/tf), Lua, JS, GMCP and GMCP+, widget trees and window managers |
| `internal/config`, `internal/secrets`, `internal/diag`, `internal/desktop` | User data, keychain, Help > Diagnostics, Linux desktop integration (from squatClient) |
| `frontend/` | The React window carried over from squatClient; `src/api/wails.ts` is the contract with `internal/app/app.go`, `src/model/` follows and draws the widget trees |

Two things stay in the root on purpose. `//go:embed` can only reach files below its own folder, so the embed of `frontend/dist` and of `build/appicon.png` is in `main.go` and the app gets them through `app.Stamp`. And Wails names a binding after the Go package and type it is made from, so the page's `window.go.main.App`, `HelpApp`, `PanelApp` and `DevToolsApp` need types in package main: `bind.go` wraps each of `internal/app`'s in a type of the same name that embeds it (the methods are promoted, nothing in the page or in `previewbridge.js` changes). `-ldflags -X main.version` and the other stamps stay in package main for the same reason.

Tests: `go test ./...`; `WPMU_LIVE=127.0.0.1:4101:alice:test go test -run TestLiveGame -v ./internal/engine` plays a real game.

## Developer aids

**`WAYPOINTMU_SCREENSHOT`** takes screenshots of the real window, for documentation and visual checks, where nothing can click
(`internal/app/titlebar.go`). It is a developer aid only and does nothing unless set. Its parts, comma-separated:

| part | what it does |
|---|---|
| `fullscreen` | starts the window full screen |
| `dialog=<id>` | opens a dialog about 3 s after start, once the page listens: `settings`, `worlds`, `quick`, `squatters`, `history`, `about`, `libraries`, `packages`, `mudletrepo`, `diagnostics`, `bugreport`, `scriptlog`, `help`, or a Preferences link such as `prefs:security` |
| `capture=<file.png>` | a second after that, writes a PNG of the window to the file and prints `WAYPOINTMU_SCREENSHOT: wrote <file>` on stderr. It is the capture Tools > Report a Bug uses (`internal/app/bugreport.go`): the web view's own rendering at the screen's pixel density on macOS (WKWebView snapshot, no Screen Recording permission), PrintWindow on Windows; not available on Linux yet |

```
WAYPOINTMU_SCREENSHOT="dialog=settings,capture=/tmp/settings.png" build/bin/WaypointMU.app/Contents/MacOS/WaypointMU
```

Run it with `HOME` pointed at an empty folder to capture a first start without your own worlds and settings.

**Bug reports** (Tools > Report a Bug...; waypointmu `docs/design/20-bug-reports.md`) are saved as a zip in Downloads and filed through
the issue form `.github/ISSUE_TEMPLATE/bug-report.yml`; the app never posts anything and holds no credentials. The form's field ids
(`title`, `version`, `os`, `what`, `steps`, `expected`) are the query parameters `frontend/src/lib/bugreport.ts` fills in: change
both together.

Licence: GPL-3.0-or-later.

## The 3D renderer (wp-mudart-render)

The window draws 3D `mud3d` views with `wp-mudart-render`, which lives in a WaypointMU Studio checkout and is not copied
here. The Studio checkout must sit beside this one:

```
<folder>/waypointmu-client      this repository
<folder>/waypointmu-studio      frontend/packages/wp-mudart-render/
```

The folders are listed once, in
`frontend/tsconfig.json` under `compilerOptions.paths`; `vite.config.ts` reads them from there and uses the first that
exists. To keep the Studio somewhere else, add its folder to that list.
