---
title: Commands
order: 7
keywords: commands, slash, /help, /reconnect, /lua, /js, /loadlua, /loadjs, /lua_reload, /scripts, /extensions, /fetch_libs, /log, /load, /connect, /quit, list of commands, builtin
aliases: commands, command, builtin, builtins, slash
---

Anything you type that starts with `/` is a command. Everything else is sent to the game.

## Handled by the window

| Command   | Meaning                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `/help`   | open this help; `/help topic` opens a topic and `/help words` searches                                                                          |
| `/upload` | choose a text file and send it line by line; `/upload ~/file.mush` names the file yourself; see [Uploading a file](help:using#uploading-a-file) |

`/help` works even when no world is connected. The browser accepts TinyFugue-style names: `/help def`, `/help /def`, `/help expressions`, `/help triggers`.

## WaypointMU commands

The same commands as in wpmu:

| Command                       | Meaning                                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------- |
| `/lua code`                   | run a line of Lua for the world in front; see [Lua and JavaScript](help:lua)                  |
| `/loadlua file`               | load a Lua script (a name without a folder is looked up in `~/.wpmu/lua`)                      |
| `/lua_reload`                 | reload the Lua scripts of the world in front                                                  |
| `/js code`                    | run a line of JavaScript for the world in front                                               |
| `/loadjs file`                | load a JavaScript module (a name without a folder is looked up in `~/.wpmu/js`)                |
| `/scripts on\|off [-w world]` | switch Lua and JavaScript off or on, everywhere or for one world (TinyFugue macros keep running) |
| `/extensions [list] \| on\|off <id> [-g] \| default <id> \| reload <id> \| dev <id> <folder>\|off` | list the client extensions, switch one in this world (`-g` every world), reload it, or load it from a development folder (Preferences > Extensions) |
| `/reconnect [world]`          | connect the world in front (or the one named) again at the address it last used, in the same tab; also an unnamed `/connect host port` world; see [When a connection ends](help:connecting#when-a-connection-ends) |
| `/fetch_libs`                 | download the libraries that are missing; see [Getting started](help:getting-started#the-libraries) |
| `/log`                        | TinyFugue's logging: write a world's output, or everything, to a file                         |

## TinyFugue commands

The rest are TinyFugue's. Open any of them with `/help name`.

| Area                | Commands                                                                                                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Output              | `/echo` `/send` `/beep` `/notify` `/gag` `/hilite`                                                                                                                                                 |
| Variables           | `/set` `/setenv` `/export` `/unset` `/let` `/listvar` `/shift`                                                                                                                                     |
| Evaluation          | `/eval` `/test` `/return` `/break` `/builtin`                                                                                                                                                      |
| Control flow        | `/if` `/elseif` `/else` `/endif` `/while` `/do` `/done` `/for`                                                                                                                                     |
| Macros and triggers | `/def` `/undef` `/undefn` `/untrig` `/undeft` `/unhook` `/nogag` `/nohilite` `/partial` `/list` `/purge` `/trigger` `/hook`                                                                        |
| Keys                | `/bind` `/unbind` `/dokey`                                                                                                                                                                         |
| Files               | `/load` `/save` `/require` `/quote`                                                                                                                                                                |
| Timers              | `/repeat` `/ps` `/kill`                                                                                                                                                                            |
| Worlds              | `/addworld` `/connect` `/dc` `/fg` `/world` `/unworld` `/renameworld` `/listworlds` `/listsockets` `/saveworld`                                                                                    |
| View                | `/limit` `/unlimit` `/relimit` `/recall` `/recordline` `/log` `/input` `/localecho` `/kecho` `/status_add` `/status_edit` `/status_rm` `/status_clear` `/histsize` |
| Information         | `/version` `/features` `/restrict` `/quit` (`/exit` ends a `/load`, as in TinyFugue)                                                                                                               |

Start at [the scripting language](help:scripting), especially [Commands](help:scripting/commands), and see [TinyFugue Script Compatibility](help:compat) for what behaves differently from TinyFugue.

The command language is the shared **gtfparser** engine, the same one wpmu uses, and it loads TinyFugue's own library. A TinyFugue command that only makes sense in a terminal says so when used.

Typing a command that does not exist prints an error, as in TinyFugue.

## What next

Read [the scripting language](help:scripting) to define your own commands with `/def`.
