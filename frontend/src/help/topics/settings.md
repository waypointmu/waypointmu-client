---
title: Preferences
order: 6
keywords: history size, editor, settings, preferences, font, theme, scrollback, contrast, timestamps, notifications, badge, taskbar, dark mode, high contrast, screen reader, encoding, linkify, security, grants, permissions, script limits, advanced, client.json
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
| Play   | Game interfaces | CMCP: whether games may draw consoles, console theme, alerts; see [CMCP consoles](help:cmcp)                       |
| Play   | Sound & media   | volume, a volume per category, test sound, sound era, local sound folder, game media                               |
| Code   | Scripting       | scripts folder, extra library folders, the libraries, Lua and JavaScript on or off, script errors                  |
| Code   | Packages        | installed packages, sources and updates                                                                            |
| Code   | Extensions      | installed extensions such as cmcp-0.2                                                                              |
| Safety | Security        | **granted permissions** (revoke them here), code the game sends, signatures and keys, disabled packages             |
| Safety | Accessibility   | screen reader mode, motion, minimum contrast                                                                       |
| Safety | Advanced        | **script limits** (time and memory a script may use), local development game                                       |

## Show what I type

_Show what I type_ (Input & editor) is TinyFugue's `kecho`: `/kecho on`, `/kecho off` or `/set kecho=on` change it from a script. A world can have its own choice (This world, or the world's **Local echo** field).

## Command history

_Command history size_ is how many entries each world keeps, 100 to 1,000,000 (default 20,000). History is stored on disk for each world and shared by all its tabs; older entries are dropped first. **Clear history** empties the current world's history after asking.

## Permissions

When a script or package asks for more than its world allows (a network address, for example), the client asks: **Allow once**, **Always in this world** or **Deny**. Remembered answers are listed in Security, where each can be revoked.

## Script limits

Advanced has the limits every Lua and JavaScript call runs under: how long a handler, an alias or a load may run, how much memory a script may use, and how often it may send. A script that keeps breaking them is switched off. `/scripts off` switches all scripts off at once; see [Commands](help:commands).

## Other places that hold settings

Worlds ([Connecting and worlds](help:connecting)), your startup files and scripts ([the scripting language](help:scripting)), and TinyFugue variables set with `/set`.

## What next

See [Keyboard shortcuts](help:keys) or [Using the client](help:using). If a preference does not seem to work, see [Troubleshooting](help:troubleshooting).
