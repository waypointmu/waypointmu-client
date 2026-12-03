---
title: Lua and JavaScript
order: 9
keywords: lua, js, javascript, wpmu, squat, plugins, scripting, api, loadlua, loadjs, lua_reload, scripts, quickjs, mudlet
aliases: lua, plugins, plugin, squat, wpmu, js, javascript
---

Next to [the TinyFugue language](help:scripting) the client runs **Lua 5.1** and **JavaScript**, on the same engine as wpmu. Use them for larger, more structured scripts and TinyFugue for quick triggers and for scripts you already have. They can call each other.

Lines from the game go through TinyFugue's triggers first, then Lua's, then JavaScript's. What you type goes through TinyFugue, then Lua and JavaScript aliases, then to the game.

Scripts run in a sandbox: they cannot read your files or run programs, and a script that runs too long or uses too much memory is stopped without freezing the client (the limits are in Preferences > Advanced). A script that asks for more, such as a network address, gets a permission prompt.

## Try it

Everything is in a table called `wpmu`. Type Lua straight onto the input line with `/lua`, JavaScript with `/js`:

```
/lua wpmu.echo("hello from Lua")
```

```
/js console.log("hello from JavaScript")
```

Scripts written for the older `squat` table still run: `squat` is a deprecated name for `wpmu` and will go in a later release.

## Script files

Lua scripts live in `~/.wpmu/lua` and JavaScript modules in `~/.wpmu/js` (on Windows in `%APPDATA%\WaypointMU`), shared with wpmu. Load one with `/loadlua name.lua` or `/loadjs name.js`; it runs for the world in front. `/lua_reload` reloads that world's Lua scripts. To load scripts every time, put the commands in a startup file or a `CONNECT` hook; see [Startup files](help:scripting#startup-files).

A first Lua script that answers a greeting:

```lua
wpmu.trigger{
  match = "* says, \"hello\"",
  fn = function(m) wpmu.send("say Hello, " .. m[1] .. "!") end,
}
```

`/scripts off` switches Lua and JavaScript off everywhere, `/scripts off -w world` for one world; `/scripts on` brings them back.

## The reference

The pages below this one describe the Lua `wpmu` functions. Use `/help wpmu.on` or any other name to jump to it.

## What next

- [The scripting language](help:scripting) for quick triggers.
- [Commands](help:commands) for `/lua`, `/loadlua`, `/js` and `/loadjs`.
