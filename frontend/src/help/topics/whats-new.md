---
title: What's new
order: 12
keywords: new, changes, changelog, release, recent, updates, features, waypointmu, phase 2, wpmu
aliases: whats new, what's new, news, changes, changelog, new features
---

The WaypointMU Client is the desktop client of WaypointMU. This release puts the window on the **waypointmu engine**, the one wpmu runs on.

## The engine

- **TinyFugue-compatible commands** on the gtfparser engine, which runs TinyFugue's own library unchanged. See [Commands](help:command-reference).
- **Lua and JavaScript** with the `wpmu` API: `/lua`, `/loadlua`, `/lua_reload`, `/js`, `/loadjs`, and `/scripts on|off` to switch scripts off for one world or all. Lua scripts written for the old `squat` table still run (it is a deprecated name for `wpmu`). See [Lua and JavaScript](help:lua).
- **MXP and Pueblo links**: a send link is sent as if you typed it, a prompt link fills the input line. See [Links in the output](help:using#links-in-the-output).

## Shared with wpmu

- **Libraries**: tf-lib, cairn-tf and the help come with the app and are installed at the first start; mudlet-lua is downloaded when a world needs it, signed and checked, from the Libraries dialog (later: Tools > Libraries or `/fetch_libs`). See [Getting started](help:getting-started#the-libraries).
- **One data folder**, `~/.wpmu`: the world list `worlds.tf`, the libraries and your scripts are the same in both clients. Startup files: the shared `~/.wpmurc`, then the client's own `~/.wpmu/clientrc`. See [Startup files](help:startup).

## Relays

- **Relays** are groups in the World manager: each paired relay lists the worlds defined on it, live, edited there by an admin device; pairing and the relay's settings live on its group (**New group...** > **Relay**). `/connect -r` opens a world on one, a relay group's **Open new worlds on** makes it the default for `/connect` and Quick connect, and `/connect -L` opens one here. Commands about this computer (`/connect`, `/quit`, `/help`, `/devtools`...) typed in a relay's world run here. A relayed world's packages and scripts run on this computer too: GUIFlex installed for a world on a relay draws in its tab here, and only game text and what your scripts send go to the relay. Reconnect works on a relay's ended world. See [Relays](help:squatter).
- **`/devtools`** opens, closes and switches the docked Developer Tools, as in wpmu.
- **Packages and Libraries** moved to the Tools menu. The Mudlet repository is not in a menu: type `/mudletrepo` in a world, or use **Mudlet repository...** in the Package Manager.

## The window

- **Disconnects** keep the world's tab and command window, with a slim **Disconnected** strip and a Reconnect that continues in the same tab. See [When a connection ends](help:worlds-window#when-a-connection-ends).
- **Preferences** in a window of twelve tabs, and a **permission prompt** (Allow once, Always in this world, Deny) when a script asks for more. See [Preferences](help:settings).
- **History per world**, kept on disk, and **login templates** in the world editor.
- **Help in a window of its own**, beside the game.

## Not here yet

The Object Editor and the diagnostics log of the old client are not in the WaypointMU Client yet. Relays are: pair a `wpmu --headless` and its sessions open here (see [Relays](help:squatter)).

## What next

Back to the [Home](help:home) page.
