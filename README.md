# WaypointMU Client

The WaypointMU desktop client (Wails v2 + React), built on the [waypointmu](https://github.com/itsnotyoutoday/waypointmu) engine. It replaces squatClient, which is being retired together with squatClientDaemon; the terminal client is [wpmu](https://github.com/itsnotyoutoday/wpmu).

What carries over from squatClient, and in what order, is waypointmu `docs/design/12-squatclient-reuse.md`. This is phase 1: the window runs on the real engine through `waypointmu/front/gui` (the mock engine stays for offline work: open the dev URL with `?mock=1`).

## Launching it

Requirements: Go 1.27, Node 20 or newer, macOS (Linux and Windows build but are untested so far).

```sh
make dev     # a live window (wails dev): frontend hot reload, Go changes rebuild
make build   # build/bin/WaypointMU.app on macOS
make run     # build, then open the app
make test    # go test -race ./... and the frontend's vitest suite
make lint    # gofmt, go vet, tsc and eslint
```

The Makefile builds its own Wails CLI (v2.10.2) into `.tools/wails` from `tools/wails` the first time: a Wails CLI built with an older Go cannot load Go 1.27 packages ("package ... without types"). Bindings are not generated (`-skipbindings`): the frontend calls `window.go.main.App` directly (`frontend/src/api/wails.ts`).

`make dev` also serves the window at http://localhost:34115, with the Go bindings, for a browser.

## Libraries

Script libraries are never compiled into the binary (waypointmu ruling R6). The client shares wpmu's library folder, `~/.wpmu/libs`:

- **tf-lib** (TinyFugue's library: `stdlib.tf` and the help file): found through `$TFLIBDIR`, `$WPMU_SCRIPTLIBS/tf-lib`, or the install in `~/.wpmu/libs`. Without it the client says so; `/fetch_libs` downloads it from the WaypointMU registry (signed, sha256-checked).
- **cmcp-0.2** and **wpmu-ui**: found in `$WPMU_SCRIPTLIBS/<id>` (a waypointmu-libs checkout works: `WPMU_SCRIPTLIBS=~/src/waypointmu-libs`) or `~/.wpmu/libs`.

## Playing

The window starts on the Home tab, where TinyFugue commands run with no world. Connect with the Worlds dialog, Quick connect, or TF itself:

```
/addworld mygame alice secret 127.0.0.1 4101
/connect mygame
```

Everything typed goes through TinyFugue first (`/def`, `/bind`, `/set`, history, `%kecho`), then the send boundary (Lua and JS aliases). Game lines go through TF's triggers, then Lua's, then JavaScript's (decision C14). `/lua`, `/loadlua`, `/lua_reload`, `/js`, `/loadjs` and `/scripts on|off` work as in wpmu; Lua scripts live in `~/.wpmu/lua`, JS in `~/.wpmu/js`. `/help` reads TinyFugue's manual.

CMCP 0.2 comes only through the cmcp-0.2 extension: when a game turns GMCP on and cmcp-0.2 is installed, it runs for that world and its screens are drawn from the widget trees (a generic renderer for now). A local development game serving its CMCP definition over plain http needs `/set cmcp_dev_loopback_http=on` (or the world's "local development game" switch); either works only for a loopback host.

## User data

Settings and worlds live in the OS config folder under `WaypointMU/` (`WAYPOINTMU_CONFIG_DIR` overrides it). On the first start squatClient's `SquatClient/` folder (worlds, settings, window) is copied once and never changed. Game passwords are in the keychain under `com.itsnotyoutoday.waypointmu`; a password only squatClient has is copied over when first used.

## Layout

| Path | What it is |
|---|---|
| `main.go`, `app.go`, `menu*.go`, `native*`, `attention*`, `badge.go` | Wails wiring, the bound App, native menus, Dock badge, notifications |
| `internal/engine` | The engine assembly: loop, hub with the front/gui head, sessions, TinyFugue (lang/tf), Lua, JS, GMCP, widget trees and window managers, cmcp-0.2 |
| `internal/config`, `internal/secrets`, `internal/diag`, `internal/desktop` | User data, keychain, Help > Diagnostics, Linux desktop integration (from squatClient) |
| `frontend/` | The React window carried over from squatClient; `src/api/wails.ts` is the contract with `app.go`, `src/model/` follows and draws the widget trees |

Tests: `go test ./...`; `WPMU_LIVE=127.0.0.1:4101:alice:test go test -run TestLiveGame -v ./internal/engine` plays a real game.

Licence: GPL-3.0-or-later.
