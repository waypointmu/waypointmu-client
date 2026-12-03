---
title: TinyFugue Script Compatibility
order: 10
keywords: compatibility, tinyfugue, differences, tf, matrix, not available, gui, gtfparser, tf-lib
aliases: compat, compatibility, differences, tf-compat, tinyfugue compatibility
---

The WaypointMU Client's command language runs on **gtfparser**, an independent implementation of the TinyFugue language that is compared side by side with a real TinyFugue 5.2 and that runs TinyFugue's own library files (tf-lib) unchanged, so most existing TinyFugue scripts run as written. It is the same engine as wpmu's. This page is the short version: what works the same, what is different and why, and what is not available. The pages below it list commands, functions, hooks and variables; when a table and `/help name` disagree, the command's own message wins.

## Summary

|                           | What it covers                                                                                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Works the same**        | the command syntax and nearly all commands, macros and triggers with all their options, substitution, expressions, most functions, the hooks, the editing keys and history |
| **Different, on purpose** | the window does the wrapping, scrolling and pausing; links from MXP and Pueblo never run TinyFugue commands; more colours                                                   |
| **Not available**         | features that only make sense in a terminal, and shell access                                                                                                              |

## What works the same

- The command syntax and most commands: `/def`, `/set`, `/let`, `/if`, `/while`, `/for`, `/eval`, `/test`, `/repeat`, `/quote`, `/load`, `/require` and more.
- Macro options `-t -m -h -p -n -F -g -a -P -b -w -E -c`, and glob, simple and regexp patterns.
- Substitution: `%{name}`, `%1` to `%9`, `%*`, `%L`, `%R`, `%P0` to `%P9`, `$[expr]`, `$(command)`.
- The expression language, its operators and functions, and the hook names.
- The Emacs-style editing keys, `/bind`, the input history and `kecho`.
- Worlds: `/addworld`, `/connect`, `/saveworld` and friends work on the shared world list.

## What is different, and why

- The client is a graphical program: the window wraps lines, scrolls, and pauses the output when you scroll up instead of TinyFugue's `--More--` prompt.
- A link the game sends (MXP or Pueblo) goes to the game as if typed but never through TinyFugue, so a game cannot run a client command.
- Colour attributes also accept 256-colour numbers and `#rrggbb` truecolour.
- Startup files are `~/.wpmurc` and the client's own `clientrc`, not `~/.tfrc`; see [Startup files](help:scripting#startup-files).

The detailed list is in [Differences from TinyFugue](help:compat/differences-from-tinyfugue).

## What is not available

Features that exist in TinyFugue only because it ran in a terminal are accepted and ignored or say they are not available here: terminal geometry, the split-screen layout, signals and shell commands such as `/sh`. Scripts that use them still load. See [What is not available yet](help:compat/what-is-not-available-yet).

## How to read the tables

Each entry is labelled **Matches** (tried against a real TinyFugue and identical), **Works** (built from the manual), **Partly**, **Not available yet**, **Handled by the app** or **Not applicable**. See [Reading the matrix](help:compat/reading-the-matrix).

## What next

Start with [the scripting language](help:scripting), or look up a single command in the tables below.
