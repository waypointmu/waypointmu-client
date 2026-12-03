---
title: The world manager
order: 2
keywords: world, worlds.tf, tls, ssl, encoding, utf-8, latin1, login, login template, password, keychain, host, port, auto-connect, groups, disconnect, disconnected, reconnect, ended, addworld, saveworld
aliases: world manager, world fields, passwords, keychain, disconnected, encoding
---

A **world** is a saved connection to a game. Open the world manager with Ctrl-O (Cmd-O on macOS) or from the menu. Select a world and press **Connect**, or double-click it.

## Where worlds are kept

The world list is `worlds.tf` in the client's data folder (`~/.wpmu`; on Windows `%APPDATA%\WaypointMU`). It is written in TinyFugue's `/saveworld` format and **shared with wpmu**: a world added in either client shows up in the other, and `/addworld`, `/saveworld` and `/connect` work on the same list. The client's own extra fields of a world (group, notes, login template, layout and overrides) are kept in its settings file, `client.json`, under the world's name, so nothing is lost when wpmu saves the list.

Passwords are not in either file: the client keeps them in your operating system's keychain.

## World fields

| Field                         | Meaning                                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| Name                          | what the tab shows; also the world's TinyFugue name (blanks become `_`)                                   |
| Group                         | optional folder name used to group the list                                                               |
| Host and Port                 | where the game listens                                                                                    |
| Connect via                   | **Direct**, from this computer, or a paired squatter that holds the connection; see [Squatter](help:squatter) |
| Layout                        | how the window is arranged for this world; see [Layouts](help:layouts)                                    |
| Local echo                    | whether what you type is shown in the output: follow the preference, on or off                            |
| CMCP version                  | whether this world may draw CMCP consoles; see [CMCP consoles](help:cmcp-window)                                 |
| Encoding                      | how text from the game is decoded: UTF-8 (default) or Latin-1                                             |
| Use TLS                       | encrypt the connection                                                                                    |
| Skip certificate verification | accept any certificate; only for games with a self-signed certificate                                     |
| Connect automatically         | connect when the app starts                                                                               |
| Login template                | what to send after connecting, when the game wants something other than `connect {name} {password}`       |
| Character name                | replaces `{name}`                                                                                         |
| Password                      | replaces `{password}`; stored in the OS keychain                                                          |
| Notes                         | free text for yourself                                                                                    |

## Encryption (TLS)

Tick **Use TLS** when the game offers an encrypted port. Certificates are checked strictly by default. Some games use a self-signed certificate; for those, tick **Skip certificate verification**. That removes the protection against someone impersonating the game, so only use it for games you trust.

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
- **Close tab** closes it.

Escape hides the strip. You can keep typing in the tab: `/connect`, or any other command, runs there in that world's context. Nothing reconnects by itself.

`/reconnect` typed in the tab does what the **Reconnect** button does: it connects that world again at exactly the address it last connected to, in the same tab, and the login and `CONNECT` hooks run as for `/connect`. It also works for a world opened with `/connect host port`, which TinyFugue forgets when it ends, so `/connect` by name cannot reach it. `/reconnect name` does the same for another world. A world that is still connected is left alone (`/dc` first). wpmu has the same command.

## Worlds from scripts

Scripts can also define and connect worlds; see `/addworld`, `/connect`, `/world` and `/fg` in [Commands](help:command-reference).

## What next

Learn the command window in [Using the client](help:using). If a connection fails, see [Troubleshooting](help:troubleshooting-window#cannot-connect).
