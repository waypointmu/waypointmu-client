---
title: Glossary
order: 14
keywords: glossary, terms, definitions, world, session, trigger, hook, macro, dbref, attribute, softcode, mush, mud, wpmu, library, extension
aliases: glossary, terms, definitions, dictionary
---

Short explanations of words used in this help and in MU* games.

## Client terms

**World**: a saved connection to a game: its name, host, port and login. See [Connecting and worlds](help:connecting).

**Session**: one live (or disconnected) connection. Each session has a tab.

**wpmu**: the WaypointMU terminal client. It shares this client's engine, data folder, world list, libraries and scripts.

**Library**: a downloaded part of the client that is not built into the program: tf-lib, cmcp-0.2, wpmu-ui and mudlet-lua. See [The libraries](help:getting-started#the-libraries).

**Extension**: a library that adds a feature to the client, such as cmcp-0.2 for CMCP consoles.

**Startup file**: a file of TinyFugue commands run when the client starts: `~/.wpmurc` and `clientrc`. See [Startup files](help:scripting#startup-files).

**Grant**: a permission you allowed a script, listed in Preferences > Security.

**Scrollback**: the lines you can scroll back to.

## Scripting terms

**Macro**: a named list of commands made with `/def`. You run it by typing `/name`.

**Trigger**: a macro that runs automatically when a line from the game matches a pattern. See [Macros: /def](help:scripting/macros-def).

**Hook**: a macro that runs when an event happens, such as connecting or disconnecting.

**Pattern**: the text a trigger looks for. A **glob** pattern uses `*` for any text and `?` for one character. A **regexp** is a regular expression.

**Variable**: a named value you set with `/set` and read with `%name`.

**Attribute** (in scripts): the colour and style of text, such as bold or red. See [Attributes](help:scripting/attributes).

**Script**: a Lua or JavaScript file that adds behaviour; see [Lua and JavaScript](help:lua).

## Game terms

**MU\***: MUDs, MUSHes, MUXes, MOOs and similar text games.

**MUSH**: a kind of MU* where players build objects and write programs in the game itself.

**Softcode**: the programs players write inside a MUSH, as opposed to the server's own code (hardcode).

**dbref**: the number that identifies every object in a MUSH, written with a hash sign, such as `#123`.

**Attribute** (in a MUSH): a named piece of text stored on an object, for example a description or a command. Not the same as a text attribute above.

**MXP**, **Pueblo**: markup a game can send for links and styles; see [Links in the output](help:using#links-in-the-output).

**GMCP**: a channel games use to send data (vitals, room, inventory) beside the text.

## What next

Back to the [Home](help:home) page.
