---
title: Troubleshooting
order: 13
keywords: problem, error, cannot connect, colours, colors, password, history, ctrl-b, ctrl-f, garbled, accents, not working, libraries, tf-lib, disconnected, tfrc, startup
aliases: troubleshooting, problems, problem, trouble, faq, errors
---

Find the symptom, try the steps in order.

## Cannot connect

1. Check the **Host** and **Port** in the world. A typing mistake is the usual cause.
2. Try the other setting for **Use TLS**. A game that offers encryption on one port and plain text on another gives an error or silence on the wrong one.
3. If you see a certificate error and you trust the game, tick **Skip certificate verification** for that world. See [Connecting and worlds](help:connecting#encryption-tls).
4. If a world that needs a password fails at once, your operating system keychain may be locked. Unlock it and try again.
5. A tab that says **Disconnected** shows why the connection ended. Press **Reconnect**, or type `/connect` in that tab. See [When a connection ends](help:connecting#when-a-connection-ends).

## TinyFugue commands or the manual are missing

The libraries were not downloaded yet (the Home tab says so). Choose **Help > Libraries** or type `/fetch_libs`. See [The libraries](help:getting-started#the-libraries).

## My ~/.tfrc is not loaded

On purpose: the client reads `~/.wpmurc` and its own `clientrc`, never TinyFugue's file. Put `/load ~/.tfrc` in `clientrc`. See [Startup files](help:scripting#startup-files).

## Colours look different

The client shows the colours the game sends, but the 16 basic colours (plain `red`, `green`, `yellow` and so on, plus their bright versions) are not fixed shades. Every terminal and every theme chooses its own, so the same game can look different in different programs. Colours from the 256-colour palette and truecolour are exact everywhere.

- The default dark theme uses a classic terminal palette.
- If one colour is hard to read, set **Minimum contrast** in [Preferences](help:settings), choose another theme, or add a theme of your own. See [Themes](help:using#themes).
- If bold text looks too bright or too dull, try **Bold text uses bright colours**.

## Accents and symbols look garbled

The game is probably sending Latin-1. Set the world's **Encoding** to Latin-1; see [Connecting and worlds](help:connecting#text-encoding).

## A script stopped working

- `/scripts on` turns Lua and JavaScript back on if they were switched off (also `/scripts on -w world`).
- A script that keeps going over its time or memory limits is switched off; the output says so. The limits are in Preferences > Advanced.
- A script that was denied a permission stays denied for that world until you revoke the answer in Preferences > Security.

## Password lines

- Lines such as `connect name password`, `create name password` and `@password ...` are never saved in history.
- When a game asks for a password and turns echo off, the input line becomes a masked field with a lock icon. History is switched off while you type.
- A password you typed before these protections existed may still be in old history. Open the history browser (Ctrl-R) and delete the entry, or choose **Clear history**.

## History

- Up and Down step through what you sent earlier. If you typed some text first, only lines starting with it are offered.
- Ctrl-R opens the history browser with search. See [Using the client](help:using#history-browser).
- History is kept per world, so a world you never connected from this computer starts empty.

## Ctrl-B and Ctrl-F do not scroll

On the input line these are Emacs editing keys, as in TinyFugue: Ctrl-B moves the cursor back one character and Ctrl-F forward one. To scroll the output use PageUp and PageDown. To search the output use Cmd-F (Ctrl-Shift-F elsewhere). All keys are in [Keyboard shortcuts](help:keys).

## The output stopped moving

You scrolled up, so the client paused the output to let you read. The status bar shows **--More--** and a count of lines that arrived meanwhile. Press End or use the jump button to go back to live output. You can turn this off with **Pause output when scrolled up** in [Preferences](help:settings).

## Still stuck

Search this help (press `/` inside it), or report the problem in the repository linked in [About and credits](help:about#source-code).

## Sending a report

If a problem will not go away and you are asking someone for help, open **Help > Diagnostics**, choose **Copy** or **Save as file...** and send them the report. See [Diagnostics](help:diagnostics).
