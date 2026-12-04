---
title: Getting started
order: 1
keywords: first launch, quick connect, startrekkin, tutorial, begin, new user, libraries, download, fetch_libs
aliases: install, installing, start, quickstart, quick connect, first
---

This page takes you from a fresh install to your first connection.

## First launch

The window opens on the **Home** tab, the client's own command window. You can type commands there before any world is open; see [The Home tab](help:using#the-home-tab).

## The libraries

The client's script libraries are not built into the program. On the first start the **Libraries** dialog offers to download them; they are shared with wpmu, so if wpmu already fetched them you are not asked.

| Library    | What it gives you                                                 |
| ---------- | ----------------------------------------------------------------- |
| tf-lib     | TinyFugue's standard library                                      |
| cmcp-0.2   | the CMCP 0.2 console client; see [CMCP consoles](help:cmcp-window)       |
| wpmu-ui    | the widget toolkit consoles and script windows are drawn with     |
| mudlet-lua | Mudlet's Lua library, for Mudlet-style Lua scripts                |

The dialog shows each library's version, size, licence and source. It asks your consent to download; it is not a licence agreement.

- **Download** fetches them into `~/.wpmu/libs`. Each one is signed and its checksum (sha256) is checked before it is installed, and it is used at once: TinyFugue's library loads, and CMCP starts for worlds that turn GMCP on.
- **Not now** is remembered (in `~/.wpmu/libs.declined`, shared with wpmu), so you are not asked at every start.
- Later, choose **Tools > Libraries** or type `/fetch_libs` to download what is missing.

Without tf-lib, TinyFugue compatibility is limited and the Home tab says so. Without cmcp-0.2, games that draw CMCP consoles stay text only.

## Quick connect

1. Click **Quick connect** (or press Cmd-N on macOS, Ctrl-Shift-N elsewhere).
2. Enter the **Host** and **Port**. A good game to try is `startrekkin.net` on port `1701`.
3. Tick **Use TLS** only if the game offers an encrypted port.
4. Optionally enter a **Character** and **Password**: the client logs in for you, and logs in again when you reconnect.
5. Press **Connect**.

A new tab opens and the game's greeting appears. Type into the input line and press Enter to send what you typed to the game.

## Save a world

A **world** is a saved connection. It remembers the host, port, encryption, text encoding and an optional login so you can reconnect with a double-click.

1. Open the world manager with Ctrl-O (Cmd-O on macOS).
2. Add a world and fill in the details; see [Connecting and worlds](help:worlds-window).
3. Double-click the world to connect.

TinyFugue's own commands work too, on Home or in any tab:

```
/addworld mygame alice secret example.org 4201
/connect mygame
```

## Your first commands

Anything you type is sent to the game, except lines that start with `/`. Those are **commands** to the client itself.

| Type                   | What happens                                               |
| ---------------------- | ---------------------------------------------------------- |
| `/help`                | opens this help                                            |
| `/help keys`           | opens a topic; any word works                              |
| `/echo Hello`          | prints a note on your screen (nothing is sent to the game) |
| `/lua wpmu.echo("hi")` | runs a line of Lua                                         |

The full list is in [Commands](help:command-reference).

## Things to try next

- Scroll up with PageUp. Output pauses while you read and **--More--** shows in the status bar. Press End to return to live output. See [Using the client](help:using#scrollback-and-pausing).
- Search the output with Cmd-F (Ctrl-Shift-F elsewhere).
- Press Up to bring back lines you sent earlier, or Ctrl-R to search all of them.
- Try your first trigger. This highlights every line with "dragon" in it:

```
/def -t'*dragon*' -ahC#ff4040 dragon
```

## Where to find help

- Press F1 or type `/help` at any time.
- Type `/help` followed by a command name to read about it, for example `/help def`.
- If something misbehaves, see [Troubleshooting](help:troubleshooting-window).

## What next

Read [Connecting and worlds](help:worlds-window) to set up your games, then [Using the client](help:using) to learn the command window.
