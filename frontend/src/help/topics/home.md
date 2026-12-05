---
title: Home
order: 0
keywords: overview, welcome, index, start, contents, help, waypointmu
aliases: help, overview, index, contents, welcome
---

Welcome to the **WaypointMU Client**, a graphical client for MUDs, MUSHes and other MU* games. It remembers your worlds, keeps full-colour scrollback, and lets you automate things with TinyFugue-compatible commands, Lua or JavaScript. It runs on the same engine as **wpmu**, the WaypointMU terminal client, and shares its worlds, libraries and scripts.

This help is installed with the app as the help package, so it works offline, updates through the package system, and everything in it is searchable.

## Where to start

- New here? Read [Getting started](help:getting-started).
- Want to connect to a game? See [Connecting to a game](help:connecting) and [The world manager](help:worlds-window).
- Looking for a key? See [Keyboard shortcuts](help:keys).
- Something not working? See [Troubleshooting](help:troubleshooting) and [Troubleshooting the window](help:troubleshooting-window).
- Want to automate things with triggers and macros? Start with [the scripting language](help:lang-overview), then [Lua and JavaScript](help:lua).
- Unsure what a word means? See the [Glossary](help:glossary).

## All topics

- [Getting started](help:getting-started): first launch, the libraries, quick connect, your first commands.
- [The world manager](help:worlds-window): saved worlds, encryption, logins, passwords, disconnects.
- [Using the client](help:using): output, scrollback, the command window, history, tabs, themes, colours, links.
- [Keyboard shortcuts](help:keys)
- [Preferences](help:settings)
- [Commands in the window](help:window-commands): what the window adds, and the [Command reference](help:command-reference): every command, each with its own page.
- [The scripting language](help:lang-overview): macros, triggers, expressions, hooks, startup files; [Functions](help:fn-index) and [the TinyFugue library](help:lib-overview).
- [Lua scripting](help:lua) and [JavaScript scripting](help:javascript): the `wpmu` functions for larger scripts.
- [TinyFugue compatibility](help:compat): how the scripting language compares with TinyFugue.
- [CMCP console protocol](help:cmcp), [CMCP in the window](help:cmcp-window) and [Layouts](help:layouts)
- [What's new](help:whats-new), [Troubleshooting](help:troubleshooting), [Diagnostics](help:diagnostics), [Glossary](help:glossary)
- [Security and permissions](help:security), [Copyright and licence](help:copyright)
- [About and credits](help:about)

## Using this help

| To do this             | Do this                                                                                                                     |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Open help              | type `/help`, press F1 (Cmd-? on macOS), or choose Help in the menu; help opens in a window of its own                      |
| Open a topic           | `/help def`, `/help keys`, `/help lua` (a leading `/` is fine: `/help /def`)                                                |
| Search                 | type in the search box, or `/help some words`                                                                               |
| Move around            | click the topic tree, follow links, or press Alt-Left and Alt-Right for back and forward                                    |
| Jump to the search box | press `/`                                                                                                                   |
| Close                  | press Escape                                                                                                                |
| Try an example         | every code block has **Copy** and **Insert into input** buttons; Insert puts the text on your input line without sending it |

The help window can stay open beside the game while you play; **Insert into input** puts an example on the main window's input line.

These pages are WaypointMU's own help, the same as wpmu's `/help`: the topics under the sections below the window's own pages (Start here, Commands, Scripting language, Functions, Library, Lua and JavaScript, Console protocol, Reference, About) are shared by both clients.
