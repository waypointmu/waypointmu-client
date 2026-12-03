---
title: CMCP consoles and sound
order: 11
keywords: cmcp, cmcp-0.2, cobra, console, consoles, protocol, theme, themes, skin, skins, tng, klingon, romulan, ferengi, sound, audio, packs, alert, red alert, shake, ship, bridge, screens, splitter, log, compact, balanced, large, mute
aliases: cmcp, cobra, console, consoles, ship console, sound, sounds, audio, interface pack, interface packs
---

**CMCP** (the Cobra console protocol) lets a game send the *data* of its interface, not a picture of it. A game that speaks CMCP gets real consoles in your window: gauges, a radar, a damage-control schematic, buttons that send the game's own commands, a ship-wide red alert, and sound. The game is still a text game: your input line is never covered, and a game that does not speak CMCP is unaffected.

## The cmcp-0.2 extension

CMCP 0.2 comes through the **cmcp-0.2** extension, one of the libraries the client downloads on first run (see [Getting started](help:getting-started#the-libraries)); it is the same extension wpmu uses. When a game turns GMCP on, the extension starts for that world and the game's screens appear. Without it the client says so once and the game stays text only; **Help > Libraries** or `/fetch_libs` downloads it.

*Preferences > Game interfaces*: **Let games draw their consoles** is on by default. A world can have its own choice in the world editor (**CMCP version**).

## What you see

- **The screen above, the text below.** The game's screen is drawn above the output, with a **splitter** between them: drag it to give the text more or less room. Your choice is remembered.
- **Sizes**: compact, balanced (the default) or large. **LOG** expands the text beside the screen; **SCREEN OFF** gives the window back to the text.
- **The screen menu** switches between the screens you may use. Buttons send the game's real commands.
- **Skins**: tng, klingon, romulan and ferengi. By default the look follows what the ship or console suggests; choose a fixed one in Preferences.
- **Alerts.** On red or yellow alert the look recolours and pulses; a hit shakes the display. Each can follow the theme, or be on or off, and reduced motion calms it down.
- **Interface packs.** A game announces its screens, themes and sound packs; the extension fetches them, checks their hash and caches them in `~/.wpmu/cmcp`. A pack is data: it cannot run code.

A game running on this machine (its address is this computer) may serve its packs over plain http, for development; any other game must use https.

## Sound

CMCP sends sound *events* (`red_alert`, `phaser_fire`, `hail_incoming`...), not audio files. The client plays each one from your own sound folder (*Preferences > Sound & media > Local sound folder*; only ever read), else from the game's sound pack, else the bell. Only the tab in front is heard. Sound & media has the volume, a volume per category and **Test sound**.

See also [Layouts](help:layouts).
