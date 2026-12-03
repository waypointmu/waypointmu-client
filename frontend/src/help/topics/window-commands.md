---
title: Commands in the window
order: 7
keywords: slash, /help, /upload, window commands
aliases: window commands, /upload, upload
---

Anything you type that starts with `/` is a command; everything else is sent to the game. The window understands two commands itself, before the line reaches the scripting language. Every other command is documented in the [Command reference](help:command-reference), one page each, and works the same as in wpmu.

## Handled by the window

| Command   | Meaning                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `/help`   | open this help; `/help topic` opens a topic and `/help words` searches; see [/help](help:cmd-help)                                              |
| `/upload` | choose a text file and send it line by line; `/upload ~/file.mush` names the file yourself; see [Uploading a file](help:using#uploading-a-file) |

`/help` works even when no world is connected. Commands and functions are found with or without the slash or parentheses: `/help def`, `/help /def`, `/help strlen`, `/help expressions`, `/help triggers`.

## WaypointMU's own commands

Besides the TinyFugue-compatible commands, the client has: [/lua](help:cmd-lua), [/js and /loadjs](help:cmd-js), [/scripts](help:cmd-scripts), [/reconnect](help:cmd-reconnect), [/fetch_libs](help:cmd-fetch-libs) and [/extensions](help:cmd-extensions). wpmu has a few of its own that this client does not have yet: [/package](help:cmd-package), [/mudletrepo](help:cmd-mudletrepo), its panels, `/restart` and `/attach`.

Typing a command that does not exist prints an error, as in TinyFugue. A TinyFugue command that only makes sense in a terminal says so when used: see [Commands that are not supported](help:cmd-unsupported).

## What next

Read [the scripting language](help:lang-overview) to define your own commands with `/def`.
