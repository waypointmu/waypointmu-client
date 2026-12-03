---
title: The scripting language
order: 8
keywords: tf, tinyfugue, scripting, macros, triggers, language, def, script, tf language, wpmurc, clientrc, tfrc, startup, wpmu_front
aliases: scripting, tf, tinyfugue, language, script, macro, macros, wpmurc, clientrc, startup
---

The WaypointMU Client's command language is **TinyFugue-compatible**. It runs on gtfparser, the engine wpmu uses, and loads TinyFugue's own standard library (tf-lib), so most TinyFugue scripts run here as written. A few things that only make sense in a terminal are not available; everything that differs is listed in [TinyFugue Script Compatibility](help:compat).

## The language in one page

Lines that start with `/` are commands; everything else is text for the game. A script is a plain text file (usually ending in `.tf`) of commands that you load with `/load`.

```
/set greeting=Hello
/echo %greeting, world
/def -t'* tells you: *' -ahCgreen tell = /echo Got a tell from %P1
```

- A **macro** is a named list of commands made with `/def`. With `-t` it becomes a **trigger** that runs when matching text arrives from the game. With `-h` it becomes a **hook** that runs on an event such as connecting.
- **Variables** are set with `/set` and read with `%name` or `%{name}`.
- **Expressions** go inside `$[...]` and `/if (...)`.

Lines from the game go through TinyFugue's triggers first, then Lua's, then JavaScript's; see [Lua and JavaScript](help:lua).

## Startup files

At start the client loads TinyFugue's library, then runs two startup files of TinyFugue commands:

| File                                | Read by                         | Windows                              |
| ----------------------------------- | ------------------------------- | ------------------------------------ |
| `~/.wpmurc`                         | both this client and wpmu       | `%APPDATA%\WaypointMU\wpmurc.tf`     |
| `~/.wpmu/clientrc`                  | only this client, after the first | `%APPDATA%\WaypointMU\clientrc.tf` |

A missing file is created as a commented starter, with examples only. The client **never reads `~/.tfrc`**, TinyFugue's own startup file (wpmu does). To use it here too, put this in `clientrc`:

```
/load ~/.tfrc
```

Both clients set the read-only variable `wpmu_front` before any startup file runs: `gui` in this client, `tui` in wpmu. A block in the shared file can run in one of them only; stock TinyFugue skips it:

```
/if (wpmu_front =~ "gui") /echo Hello from the WaypointMU Client%; /endif
```

Lua and JavaScript see the same value as `wpmu.front`. The data folder is `~/.wpmu` (on Windows `%APPDATA%\WaypointMU`); `WPMU_HOME` in the environment moves it.

## Defaults for every game

A setting you want on every connection belongs in a startup file, in a `CONNECT` hook, exactly as in TinyFugue:

```
/def -F -hCONNECT = /kecho on
```

Add `-w<world>` to limit a hook to one world. When several hooks match one event at the same priority, TinyFugue runs only one of them unless they are fall-through macros (`-F`), so use `-F` for hooks that should all run.

Whether what you type appears in the output can also be set without a script: Preferences > Input & editor, "Show what I type". In scripts it is TinyFugue's `kecho` variable: `/kecho on`, `/kecho off` or `/set kecho=on`. Like any TinyFugue variable it applies to every world, and once set it wins over the preference.

`/localecho on` and `/localecho off` are something else, as in TinyFugue: they ask the game whether it or the client echoes your typing (TELNET ECHO). `/localecho off` asks the game to echo, which is what a password prompt does (the input line then hides what you type); `/localecho on` asks it to stop.

## The reference

The pages below this one are the reference for the language, one chapter each. Use `/help name` to jump straight to a command or function, for example `/help def`, `/help strlen` or `/help expressions`. Every example has an **Insert into input** button so you can try it.

## What next

- [Commands](help:commands) lists everything that starts with `/`.
- [Lua and JavaScript](help:lua) are the other languages, for larger scripts.
- [TinyFugue Script Compatibility](help:compat) is for people who already know TinyFugue.
