# WaypointMU Client

The WaypointMU desktop client is a modern client for MUDs, MUSHes and other text games, with a TinyFugue engine
underneath. Your scripts and libraries run as they are, so if you played with TinyFugue you are at home from the first
line. And around the game's text you get what a desktop can give: windows for chat, the room and its exits, your vitals
and a map that you arrange yourself, signed extensions, a real editor for MUSH objects, and your game's own colours,
kept the way the game sent them.

It runs on macOS, Linux and Windows. It is free and open source, and it is built on the same engine as
[`wpmu`](https://github.com/waypointmu/wpmu), the terminal client, so the two work hand in hand.

The name is the idea: a *waypoint* is a stop on the way. The client can sit at the desk in front of you, or be the
screen you pick up from a long-running relay on a server; either way it is the place where you meet the game.

**Website: [waypointmu.net](https://waypointmu.net/)** &nbsp;·&nbsp; [Releases](https://github.com/waypointmu/waypointmu-client/releases)
&nbsp;·&nbsp; **Try it in your browser: [play.waypointmu.net](https://play.waypointmu.net/)**

Not ready to install anything? The same engine runs in your browser as a WebAssembly build at
[play.waypointmu.net](https://play.waypointmu.net/): the Home tab, worlds, windows, layouts and packages, with your
files kept in the browser's own storage.

[![The WaypointMU client at first start: the Home tab with its start-up log, the tab bar, the Worlds button and the input line](docs/images/home-thumb.webp)](docs/images/home.webp)

## What it is

### 1. Feels like TinyFugue, runs its scripts

- **Full scripting compatibility.** The client reads and runs TinyFugue scripts and library files. Triggers, macros,
  hooks, timers and functions work as they do there, and TinyFugue's standard library is used unmodified. The scripting
  engine is the separate [gtfparser](https://github.com/waypointmu/gtfparser) module. The Home tab runs TinyFugue
  commands with no world open, as TinyFugue does.
- **More ways to script.** Lua and JavaScript run beside TinyFugue's own language. What you type goes through TinyFugue
  first, then the send boundary where Lua and JavaScript aliases live. What the game sends goes through TinyFugue's
  triggers, then Lua's, then JavaScript's.
- **One engine family.** The client, `wpmu` and the [web client](https://play.waypointmu.net/) share the [waypointmu](https://github.com/waypointmu/waypointmu)
  engine, so what a game sends and what a package does is the same in all of them. They also share one data folder: the
  libraries, `worlds.tf` and your startup file, so a world you add in one shows up in the other.
- **Modern connections.** Telnet with GMCP, MSDP, MSSP, MCCP, NAWS, TTYPE/MTTS, CHARSET and TLS, and MXP and Pueblo for
  the games that use them (`%mxp` and `%pueblo` can be set for all worlds or one). Games that speak GMCP+ can bring
  their own windows.

### 2. Windows that fit the game

Chat, the room and its exits, vitals and a map are windows of their own. Dock them around the text, float them, resize
them, or pop them out onto another monitor. The client keeps one arrangement for each world, and named layouts, which
you can save, switch and share, come with the layouts extension.

[![A connected world: the game's text in the middle with chat, the room and its exits, vitals bars and the map around it](docs/images/game-thumb.webp)](docs/images/game.webp)

#### Chat

[![The chat window: a strip of channels along the top, coloured channel names, a tell, and the Say on box underneath](docs/images/chat-thumb.webp)](docs/images/chat.webp)

Channels along the top, with your favourites and recent ones kept at hand and the rest in a More menu, and a
thread for each person you page. Messages are drawn the way the game's own channels look, with decorations and channel
titles learned from the game. Games that speak GMCP+ chat protocols are used as they are. On older games the client
learns the shape of a channel line, with a form in the world's settings to tell it more; its own tools (join, leave,
who is on) work through the game's commands, so it also works on a MUSH, with `@chat`, or a TinyMUX or Rhost game.

#### The quick actions bar

[![The quick actions bar: a row of buttons for the commands the room offers, with the room's exits in it](docs/images/quickbar-thumb.webp)](docs/images/quickbar.webp)

A bar of buttons for the commands you use most. The room adds its exits to it, and extensions can add their own
buttons. You choose its height with a slider and see the result as you move it.

#### Layouts

Arrange the windows once, then save the arrangement under a name. Switch layouts from the menu, and keep a different one
for each world.

[![The layouts menu, with a list of saved layouts for the world](docs/images/layouts-thumb.webp)](docs/images/layouts.webp)

#### Screens a game brings with it

A game that speaks GMCP+ can bring its own windows, drawn from its own data, and the client offers them to you the first
time they appear: add one, or say not now or never. Here a starship's Tactical console is manned: radar, weapons,
contacts and shields beside the game's own text, in the game's own style.

[![A starship Tactical console: a radar scope, weapons and their charge, a list of contacts and shields, with the game's text on the left](docs/images/console-thumb.webp)](docs/images/console.webp)

[![The Navigation console of the same ship: course, waypoints and contacts](docs/images/bridge-thumb.webp)](docs/images/bridge.webp)

### 3. Extensions that are signed, and ask first

The client's features beyond the text window arrive as packages: chat, the quick bar, the room, vitals, the map,
layouts and the Object Editor are all packages. A package is a signed `.mudcpk` file. The client checks the signature
against WaypointMU's trust root before it installs one, and the **Package Manager** shows what is installed, what is
running, where each one is active, and whether you or the project put it there.

[![The Package Manager listing libraries and packages with their versions, scope and trust](docs/images/packages-thumb.webp)](docs/images/packages.webp)

- **You decide what it can do.** When a script or package wants more than its world's sandbox allows, you are asked:
  allow once, always in this world, or never. Preferences > Security lists what you have allowed, and you can take it
  back.
- **Shipped packages are switched, not removed.** The packages that come with the client are turned on or off for a
  world, and restored with one click. Your own are installed from a file, a link or a registry name, or linked from a
  folder while you write them.
- **Browse the registry.** The Package Manager's Browse view lists everything in the signed WaypointMU registry (the
  widgets, libraries and extensions), with search and an Install button on each, so you can find a package without
  knowing its name.
- **Packages can add to each other.** An extension can offer buttons to the quick bar or windows to the layouts, through
  an interface they share, so a package you install can show up where you want it without editing anything.
- **Write your own.** Packages are plain files in Lua or JavaScript, using the same engine calls as the built-in ones.
  [WaypointMU Studio](https://github.com/waypointmu/waypointmu-studio) is the editor for them.

### 4. A softcode workbench: real editor, File Manager, mini IDE

MUSH code gets the tools it deserves, not a text box over the game.

The **Object Editor** opens an object's attributes in a code editor with highlighting, autocomplete and the keys you
expect, and saves them back to the game.

[![The Object Editor with a MUSH attribute open in the code editor, with highlighting and autocomplete](docs/images/editor-thumb.webp)](docs/images/editor.webp)

The **File Manager** (WaypointMU menu, File Manager...) is for softcode you keep in files. Point it at a project
folder, such as our own open-source CobraNet softcode below, and it treats the folder as a project:

- **A real editor for MUSH.** Highlighting for softcode, with nested brackets coloured to match, a bracket-balance check
  with squiggles and a gutter, and Format, Find, Go to line and Expand or Collapse in the editor's menu.
- **`#define`, `#ifndef` and `#include` understood.** The inactive side of a condition is greyed out. You choose a main
  file, and everything it includes becomes the project, so the editor can tell you "reaches 19 files".
- **Everything the project defines, in a table.** The Workbench drawer under the editor lists every command in the
  project with its kind, object, attribute, the file and line it came from, and its size.
- **Problems, before you send anything.** A dry run builds the project and lists what is wrong, such as an attribute
  that is not on the object or its parents, or an unclosed bracket, with a jump to the file and line.
- **Nothing is sent without your say.** Upload shows you the plan first and sends nothing until you confirm.

[![The File Manager on a project folder of CobraNet softcode: the file list on the left, commands.mush in the editor and the Workbench drawer with the table of commands below](docs/images/filemanager-thumb.webp)](docs/images/filemanager.webp)

[![Softcode in the editor: dense nested attributes with coloured brackets and the Problems tab open underneath](docs/images/softcode-editor-thumb.webp)](docs/images/softcode-editor.webp)

[![The Problems tab: a list of warnings from a dry-run build, each with the file and line](docs/images/softcode-problems-thumb.webp)](docs/images/softcode-problems.webp)

The **Define Manager** (Ctrl+Shift+D) lists every define the project uses, whether it is set in a file, tested by a
condition or passed in from outside. Filter them (all, on, off, defined in a file, undefined), search, add `NAME` or
`NAME=value`, switch each one on or off to see the build change, and jump to where it is set or tested. Save the
presets you use.

[![The Define Manager: every define in the project, with switches, filters and jump to where each is set](docs/images/softcode-defines-thumb.webp)](docs/images/softcode-defines.webp)

### 5. The game's colours stay the game's

Game colours are shown with the standard palette, as the game sent them. Themes dress the application, its windows and
its dialogs, and leave the text of the game alone. If you want more, two settings are yours to turn on: use the theme's
palette for game colours, or lighten colours that would be unreadable on your background. Logs, `/recall` and copied
text keep what the game sent, whichever you choose.

[![Preferences, on the output colours settings](docs/images/settings-thumb.webp)](docs/images/settings.webp)

### 6. Stay connected while you are away

Plenty of players keep a TinyFugue running in tmux or screen on a server, so the connection to the game stays up for
weeks. The client keeps that, and adds the desktop. Run [`wpmu`](https://github.com/waypointmu/wpmu) on the server with
its relay on, and connect the client to it. Close the client whenever you like: the relay keeps your game connections
and their scrollback, and you pick up exactly where you left off, from this computer or another, or from the terminal.
The link uses TLS with a pinned certificate, device keys and one-time pairing codes, and each paired device has a role:
viewer, operator or admin.

When more than one client is attached, one of them controls a session at a time, and the others look. You are told
whenever control changes hands, and you can take it back.

### 7. Works with a screen reader, and by keyboard

An accessible mode is built in, for screen-reader users and for anyone who prefers the keyboard. Turn it on and off with
**Alt+Shift+A** or `/accessibility`. In it the game's text, status changes and messages are announced, every control
can be reached and used without the mouse, and the window title says which world is in front and whether it is
connected. Only the client presents things differently; a game never has to send anything special. The game is told
"screen reader" in its terminal type information, and nothing else about you or your reader.

### 8. Tools for people who build games

- **Developer Tools** opens beside the game with Console, Network, Events, Elements, Sources, Storage and Performance
  views. The Network view shows the telnet options in force and every GMCP message as it arrives, which is what a game
  builder wants while writing a GMCP+ screen.

[![Developer Tools beside a connected world, on the Network view: the telnet options and the GMCP messages arriving, such as Char.Vitals and Room.Info](docs/images/devtools-thumb.webp)](docs/images/devtools.webp)

- **Help** opens in a window of its own, so it can sit on another monitor. `/help <topic>` switches it.
- **Report a Bug** (in the Tools menu) saves a zip of what is needed in your Downloads and opens the issue form. The
  app never posts anything for you and holds no credentials.
- **Remote control.** A tool such as an AI assistant can be allowed to look at the client and act in it, over a local
  endpoint that you have to turn on yourself, and that needs a token.

## Get it

Download the latest from the [releases page](https://github.com/waypointmu/waypointmu-client/releases). These are
betas, so they are marked pre-release.

| | |
|---|---|
| **macOS** | `WaypointMU-<version>.dmg`, signed and notarized by Apple. Open it and drag WaypointMU to Applications. The app checks for new versions itself. |
| **Linux** | Run `WayPointMU-Setup` from the [installer releases](https://github.com/waypointmu/waypointmu-installer/releases): a graphical wizard, a text wizard, or `--yes` for no questions. It installs the client, `wpmu` and their signed libraries, and updates them when you run it again. Or unpack the tarball from the client's releases page. |
| **Windows** | `WaypointMU-<version>-windows-amd64.exe` from the client's releases page: the program itself, no setup (the installer repository's installer sets it up with its libraries). |

The first time it starts, the client puts the libraries it needs in `~/.wpmu/libs` (`%APPDATA%\WaypointMU\libs` on
Windows). If one is missing it asks before it downloads anything, and tells you the version, size, licence and source.

## Quick start

1. Start it. You land on the Home tab, where TinyFugue commands work with no world.
2. Add a world with the **Worlds** dialog (Ctrl+O), or type it:

   ```
   /addworld mygame alice secret 127.0.0.1 4101
   /connect mygame
   ```

3. Open the chat, room and map windows from the Window menu and drag them where you like. Save the arrangement as a
   layout.
4. **Ctrl+K** opens quick search for commands, worlds and settings. **Help** has the rest.

An ended world keeps its window, as in TinyFugue: `/connect` there reconnects in the same tab with its scrollback.

## Your files

Everything is in one folder, shared with `wpmu`.

| | macOS and Linux | Windows |
|---|---|---|
| Data folder (`$WPMU_HOME` overrides) | `~/.wpmu` | `%APPDATA%\WaypointMU` |
| Worlds | `worlds.tf`, in TinyFugue's `/saveworld` format | the same |
| Startup files | `~/.wpmurc` (both clients), `~/.wpmu/clientrc` (this one) | `wpmurc.tf`, `clientrc.tf` |
| Settings | `client.json` | the same |
| History | `client-history/` | the same |

Passwords are kept in your operating system's keychain, never in these files. The full list, and what is shared with
`wpmu` and what is not, is in [`docs/DEVELOPING.md`](docs/DEVELOPING.md#files).

## The family

Everything is introduced at [waypointmu.net](https://waypointmu.net/). The client, `wpmu` and the web client share one engine and one set of packages.

- [`waypointmu`](https://github.com/waypointmu/waypointmu), the engine: connections, packages, GMCP+, widgets.
- [`gtfparser`](https://github.com/waypointmu/gtfparser), the TinyFugue scripting engine.
- [`wpmu`](https://github.com/waypointmu/wpmu), the terminal client and the relay.
- [`waypointmu-packages`](https://github.com/waypointmu/waypointmu-packages), the signed package registry.
- [`waypointmu-installer`](https://github.com/waypointmu/waypointmu-installer), the Linux installer.

## Building it and working on it

[`docs/DEVELOPING.md`](docs/DEVELOPING.md) has the requirements, `make dev` and `make build`, the layout of the code,
the developer aids and the bug-report path.

## Licence and credits

WaypointMU is free software, licensed GPL-3.0-or-later; see `LICENSE`.

- TinyFugue (GPL-2.0-or-later) is the program the scripting is compatible with; WaypointMU is not affiliated with it.
  TinyFugue's standard library is not compiled in: it is the `tf-lib` library, unmodified, from
  [waypointmu-libs](https://github.com/waypointmu/waypointmu-libs), and keeps its own copyright notices.
- The [PCRE2](https://www.pcre.org/) project, whose regular expression semantics the engine follows.
