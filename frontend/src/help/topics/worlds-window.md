---
title: The world manager
order: 2
keywords: world, worlds.tf, game type, cobramush, pennmush, detection, pin, duplicate, tls, ssl, encoding, utf-8, latin1, login, login template, password, keychain, host, port, auto-connect, groups, disconnect, disconnected, reconnect, ended, addworld, saveworld
aliases: world manager, world fields, passwords, keychain, disconnected, encoding
---

A **world** is a saved connection to a game. Open the world manager with Ctrl-O (Cmd-O on macOS) or from the menu. Select a world and press **Connect**, or double-click it.

## Where worlds are kept

The world list is `worlds.tf` in the client's data folder (`~/.wpmu`; on Windows `%APPDATA%\WaypointMU`). It is written in TinyFugue's `/saveworld` format and **shared with wpmu**: a world added in either client shows up in the other, and `/addworld`, `/saveworld` and `/connect` work on the same list. The client's own extra fields of a world (group, notes, login template, layout and overrides) are kept in its settings file, `client.json`, under the world's name, so nothing is lost when wpmu saves the list.

Passwords are not in either file: the client keeps them in your operating system's keychain.

## World fields

The editor has sections. Everything marked "follow" uses the matching setting in Preferences unless you choose something for this world.

| Section | Field | Meaning |
| --- | --- | --- |
| Connection | Name | what the tab shows; also the world's TinyFugue name (blanks become `_`). Two worlds cannot share a name, and `default` is TinyFugue's |
| | Group | optional folder name used to group the list (drag a world onto a group to move it) |
| | Host and Port | where the game listens: a host name or address only (no `telnet://`), and a port from 1 to 65535 |
| | Connect via | **Direct**, from this computer, or a paired relay that holds the connection; see [Relays](help:squatter) |
| | Encoding | how text from the game is decoded: UTF-8 (default) or Latin-1 |
| | TLS, Certificate | encrypt the connection; check the certificate (verify), pin the first one, or do not check (insecure) |
| | Auto-connect at startup | connect when the app starts |
| Login | Login template | what to send after connecting, when the game wants something other than `connect {name} {password}`; empty sends nothing |
| | Character name, Password | fill in `{name}` and `{password}`; the password is stored in the OS keychain (**Remove stored password** drops it) |
| | Login delay | milliseconds between the lines of a login |
| Game | Game type | what kind of game it is: detected, or chosen here; see below |
| | Layout | how the window is arranged for this world; see [Layouts](help:layouts) |
| | MXP, Pueblo | markup the game may send: follow, automatic, on or off |
| | CMCP version | which version of the console protocol this world speaks; see [CMCP consoles](help:cmcp-window) |
| | Local development game | a game on this computer that serves its files over plain http |
| Display and sound | Local echo | whether what you type is shown in the output |
| | Sounds off in this world | mute this world only |
| | Emoji, Typed emoticons | emoji shortcodes and the picker, and faces such as `:)` turned into emoji |
| Scripting | Lua mode | **Automatic** (Mudlet once a Mudlet package is installed), **Native** or **Mudlet** |
| | Lua, JavaScript | switch a language on or off for this world (TinyFugue scripts always run) |
| | Mudlet interfaces from the game, New panels from the game | what happens when the game offers an interface or a new panel |
| | Macro file | the TinyFugue file kept with the world (`/addworld`'s file); a `CONNECT` hook can `/load` it |
| | Script limits | this world's limits for Lua and JavaScript; blank follows Preferences |
| Packages | | where you will choose which packages run in this world (coming in a later version) |
| Notes | Notes | free text for yourself; shown when you point at the world in the list |

**Duplicate** copies a world (without its password); **Delete** asks first. If you pick another world with unsaved changes, the editor asks before it drops them.

## Game type

The game type decides which tools a world gets: the MU* family (PennMUSH, CobraMUSH, TinyMUX, TinyMUSH, RhostMUSH and other MU*s) gets the Object Editor and the softcode tools. Left on **Detect automatically**, the client works it out from what the game says about itself: its MSSP status report, GMCP `Cobra.Server`, the answer to a quiet `think [version()]` sent after you log in (hidden from the output), or its welcome text. For a connected world the menu shows what was detected and how sure the client is. A type you choose always wins; the tab's **Connection settings** can change it for one connection. `/gametype` shows and changes it from the command line; see [Game type](help:cmd-gametype).

## Encryption (TLS)

Tick **TLS** when the game offers an encrypted port. Certificates are checked strictly by default (**verify**). For a game with a self-signed certificate choose **pin**: the first certificate is remembered and a different one is refused; the editor shows the pinned fingerprint and **Forget pin** starts over. **insecure** does not check at all, so only use it for games you trust.

## Text encoding

UTF-8 is the default. It handles accented letters, emoji and box-drawing characters. Some older games send Latin-1; if accents look garbled, switch that world to Latin-1.

## Login templates

With a character and password and no template, the client logs in the TinyFugue way, sending `connect {name} {password}`. A game that wants something else gets a **login template** in the world editor: one line per line to send, `{name}` and `{password}` filled in, a short delay between lines. For example:

```
{name}
{password}
```

## Passwords and the keychain

Game passwords are saved in the operating system keychain (macOS Keychain, Windows Credential Manager, or the Secret Service on Linux), never in `worlds.tf` or `client.json`. If wpmu stored a password in `worlds.tf`, the client keeps it there and uses it. If the keychain cannot be reached, connecting to a world that needs a password fails with an error instead of sending an empty password.

Lines that look like logins or password changes are never saved in history; see [Passwords](help:using#passwords).

## Several connections

Each connection is a tab. Press Alt-1 to Alt-9 to switch, or Ctrl-Tab and Ctrl-Shift-Tab to cycle. A badge on a tab counts unread lines in background connections.

## When a connection ends

When the game closes the connection, or it is lost, the world **keeps its tab and its command window**, as in TinyFugue. The output fades and a slim strip across the top says **Disconnected**, the time and the reason, with two buttons:

- **Reconnect** connects again **in the same tab**, after the scrollback you already have. A saved world connects as it is saved now; a quick connect or a world made with `/addworld` connects as it was, and logs in again.
- **Close tab** closes it for good. A world a relay holds is forgotten there too, so it does not come back at the next start. **Close all ended** (here, and in a tab's right-click menu) does the same for every ended tab.

A world a [relay](help:squatter) holds reconnects from the relay's computer, so `localhost` there means that computer. Its strip then also has **Connect from this computer**. While a world is still connected, the tab's x is **Disconnect**: it closes the game connection, on the relay too. To leave a relay's worlds running, quit the client or use Suspend.

Escape hides the strip. You can keep typing in the tab: `/connect`, or any other command, runs there in that world's context. Nothing reconnects by itself.

`/reconnect` typed in the tab does what the **Reconnect** button does: it connects that world again at exactly the address it last connected to, in the same tab, and the login and `CONNECT` hooks run as for `/connect`. It also works for a world opened with `/connect host port`, which TinyFugue forgets when it ends, so `/connect` by name cannot reach it. `/reconnect name` does the same for another world. A world that is still connected is left alone (`/dc` first). wpmu has the same command.

## Worlds from scripts

Scripts can also define and connect worlds; see `/addworld`, `/connect`, `/world` and `/fg` in [Commands](help:command-reference).

## What next

Learn the command window in [Using the client](help:using). If a connection fails, see [Troubleshooting](help:troubleshooting-window#cannot-connect).
