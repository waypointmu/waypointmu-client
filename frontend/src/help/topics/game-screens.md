---
title: Game screens (GMCP+)
order: 11
keywords: gmcp+, gmcp plus, screens, widgets, immersive, layout button, packages, developer mode, /widget, sound
aliases: /widget, widget, widgets, game screens, gmcp+, layout settings
---

A game that speaks **GMCP+** can offer a package with screens and widgets. You are asked before one is installed. Your game text and input line are drawn where the screen places them; they are never hidden. A screen with no place for them gets them beside or under it. **Tools > Layout Settings** can put them left, right or below instead.

## Your text and input line

A screen or widget never makes the game text and input line smaller than a size you pick (**Preferences > Display > GMCP+ > Layout Settings > Game text size**), never covers them unless you float a widget there yourself, and never takes the keyboard from the input line.

Raise or lower the input line by dragging the grip on its top edge, or with `Alt+Shift+Up` and `Alt+Shift+Down`; each world remembers its own size. Double-click the grip to go back to automatic. **Multi-line** opens the editor, as in every world.

## Controls

The bar above a game's screen has:

- **Views**: where you are offers more than one view (a console with several functions, the deck of your ship), a button for each. Only the views of where you are now are there; to see another, go to its console.
- **Hide widgets** / **Hide screen** (`F4`): show the desktop. All widgets (also those in windows of their own), or the whole screen, go away so the text fills the window; press again and everything is back as it was. Data keeps arriving meanwhile.
- **Layout**: choose the view of this place (immersive screen, widgets, text only), tick the widgets you want, pin one to keep it everywhere, pick styles, reset. A dot means there are new widgets here.

Control letters of a screen work with `Alt+Shift+letter`, or the letter alone while the keyboard is in the screen.

## Widgets

Drag a widget by its title to an edge to dock it, or into the middle to float it. Its menu (the three dots, or a right click) has the same moves for the keyboard, tabs, a window of its own, title bar, lock, text size and see-through. Drag the corner to size it; `Alt+arrows` move a floating widget and `Alt+Shift+arrows` size it. A package cannot move, size or reopen what you arranged.

**Preferences > Display > GMCP+ > Layout Settings** has the default view, new-widget notices, where the text goes, the hide key and reset.

## The /widget command

| Command | Does |
| --- | --- |
| `/widget` | list the widgets offered here |
| `/widget add ID`, `/widget remove ID` | show or take away |
| `/widget move ID left` (right, top, bottom, `float X Y`) | place it |
| `/widget size ID W H`, `/widget style ID STYLE` | shape it |
| `/widget pin ID`, `unpin`, `lock`, `unlock`, `collapse`, `open` | |
| `/widget title ID off`, `window ID on`, `text ID 16`, `opacity ID 70`, `tab ID group` | |
| `/widget view immersive` (widgets, text), `/widget reset`, `/widget reset all` | |
| `/widget never ID`, `/widget offer ID` | stop or resume offering it |
| `/widget settings` | open Layout Settings |

## Developer mode

**Settings > Scripting > Package development** lets unsigned package files and folders run, after a warning. It is for people writing packages.
