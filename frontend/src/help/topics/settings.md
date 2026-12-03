---
title: Preferences
order: 6
keywords: history size, editor, settings, preferences, font, theme, scrollback, contrast, timestamps, notifications, badge, taskbar, dark mode, high contrast, screen reader, encoding, linkify, security, grants, permissions, script limits, advanced, client.json, lua, javascript, lua_mode, mudlet, script log, script errors, extensions, cmcp-0.2, developer mode, libraries
aliases: settings, preferences, options, config
---

Open **Preferences** with Ctrl-, (Cmd-, on macOS) or from the menu. Changes apply immediately and are kept in the client's settings file, `client.json`, in the data folder (`~/.wpmu`; on Windows `%APPDATA%\WaypointMU`).

The window has a search box and thirteen tabs in four groups. At the top you can switch between **All worlds** and **This world**: a choice made for this world overrides the general one.

## The tabs

| Group  | Tab             | What is there                                                                                                     |
| ------ | --------------- | ----------------------------------------------------------------------------------------------------------------- |
| Basics | General         | desktop notifications, the unread count on the Dock icon or taskbar button, taskbar flashing, diagnostics, about this build |
| Basics | Appearance      | theme, themes folder, font family and size, bold uses bright colours, timestamps, clickable bare URLs, layout      |
| Basics | Display         | scrollback lines in memory, pause output when scrolled up                                                          |
| Basics | Input & editor  | _Show what I type_, command history size and the current world's history, editor mode options, keys               |
| Play   | Connection      | defaults for new worlds, MXP and Pueblo                                                                            |
| Play   | Game interfaces | CMCP: whether games may draw consoles, console theme, alerts; see [CMCP consoles](help:cmcp-window)                       |
| Play   | Sound & media   | volume, a volume per category, test sound, sound era, local sound folder, game media                               |
| Code   | Scripting       | scripts folder, extra library folders, Lua and JavaScript on or off, the Lua dialect, **script limits**, script errors, the installed libraries |
| Code   | Packages        | installed packages, sources and updates                                                                            |
| Code   | Extensions      | the client extensions (cmcp-0.2, wpmu-ui): on or off per world, reload, updates, developer mode                     |
| Safety | Security        | **granted permissions** (revoke them here), code the game sends, signatures and keys, disabled packages             |
| Safety | Accessibility   | screen reader mode, motion, minimum contrast                                                                       |
| Safety | Advanced        | local development game                                                                                             |

## Show what I type

_Show what I type_ (Input & editor) is TinyFugue's `kecho`: `/kecho on`, `/kecho off` or `/set kecho=on` change it from a script. A world can have its own choice (This world, or the world's **Local echo** field).

## Command history

_Command history size_ is how many entries each world keeps, 100 to 1,000,000 (default 20,000). History is stored on disk for each world and shared by all its tabs; older entries are dropped first. **Clear history** empties the current world's history after asking.

## Permissions

When a script or package asks for more than its world allows (a network address, for example), the client asks: **Allow once**, **Always in this world** or **Deny**. Remembered answers are listed in Security, where each can be revoked.

## Languages

Scripting > Languages switches **Lua** and **JavaScript** on or off, in every world or (This world) in one. A language that is off does not run at all there: no Lua state, or no JavaScript realm and so no client extension and no CMCP screens. **TinyFugue** is always on. `/scripts off` stops Lua and JavaScript at once for the session; see [Commands](help:command-reference). **Lua dialect** (wpmu's `lua_mode`) is per world: _Native_ is the WaypointMU Lua API, _Mudlet_ runs Mudlet's Lua API for Mudlet scripts and packages.

## Script limits

Scripting > Script limits has the limits every Lua and JavaScript call runs under: how long a handler, an alias or a load may run, how much memory a script may use, how often it may send, and how many Mudlet windows and changes a world's Mudlet scripts may make. A script that keeps breaking them (3 hard breaches in 60 seconds by default) is switched off. Each limit shows its default and has a **Default** button; a world may set its own (This world, as `/worldset` does in wpmu). TinyFugue is exempt.

## Script errors

Scripting > Errors chooses where Lua and JavaScript errors show: in the output, in the **Script log** window (View > Script Log), or both, and whether stack traces are kept.

## Extensions

Extensions lists the client extensions: cmcp-0.2 (CMCP screens) and wpmu-ui (the toolkit they draw with), with their version, where they are loaded from, whether the release is signed, the permissions they ask for and hold, and whether they run in the current world. Switch one off in every world or in one (cmcp-0.2 off in a world: no CMCP screen there). **Load from a folder** runs a development copy in place of the installed one (unsigned: it asks first); **Reload** picks up your edits. The switches are shared with wpmu, and `/extensions` does the same from the input line.

## Other places that hold settings

Worlds ([Connecting and worlds](help:worlds-window)), your startup files and scripts ([the scripting language](help:lang-overview)), and TinyFugue variables set with `/set`.

## What next

See [Keyboard shortcuts](help:keys) or [Using the client](help:using). If a preference does not seem to work, see [Troubleshooting](help:troubleshooting-window).
