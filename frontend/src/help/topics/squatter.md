---
title: Relays
order: 3
keywords: relay, relays, squatter, squatterd, daemon, persistent, session, remote attach, attach, headless, wpmu, pairing, suspend, resume, detach, while you were away
aliases: relays, squatter, squatters, squatterd, daemon, persistent, pairing, pair, attach, headless, suspend, resume, detach, relay, while you were away
---

A **relay** is a wpmu that holds your game connections for you, usually `wpmu --headless` on a server or on this computer (wpmu's own help calls it the squatter). The games never see you leave: the connections stay up while this window is closed, asleep or on another network, and the relay keeps recording what happens. This window **attaches** to it: each session the relay holds opens here as a tab, with its text, its CMCP screens and its layout, and what you type goes to the game through the relay.

## Pairing a relay

1. On the relay's machine, run wpmu with `/set squatter=on` in its startup file (`wpmu --headless` for one with no terminal).
2. Make a one-time pairing code there: in a wpmu terminal type `/pair`; for a headless wpmu run `wpmu --pair` in a shell on that machine. It prints the code, the **TLS fingerprint** and the address.
3. Here, open **Relays** (the cloud button at the right of the tab bar, or Session > Relays...; File on Windows and Linux). Choose **wpmu**, give it a name, the host (`localhost` for this computer), port **10328** unless `squatter_port` was changed, and the code. Choose **Pair**.
4. The window shows the fingerprint the relay presented. Compare it with the one wpmu printed: only if they are identical choose **Trust and pair**. Otherwise choose **Reject**: someone may be between you and the relay.

The sessions the relay holds open as tabs at once. The relay stays paired: next time the app starts it attaches by itself.

## The link

The status bar shows how this window is linked to the relay of the session in front:

| Link            | Meaning                                                                                                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Attached**    | live: text arrives as it happens and what you type is sent                                                                                                                    |
| **Detached**    | suspended: the session keeps running in the relay; nothing arrives until you resume                                                                                           |
| **Unreachable** | the connection to the relay was lost; it is retried by itself (unless turned off in Preferences > Relays), and at once when the window comes back or the network returns |

A tab whose link is not attached says so with a small badge. The Relays dialog lists every relay with its state; **Reconnect** retries one now and **Remove** forgets it on this device (the relay keeps its sessions; unpair the device there with `/squatter unpair`).

## Opening worlds on a relay

- **Quick connect** has **Connect on**: This computer, or a paired relay. A world opened on a relay keeps running there when this computer sleeps or quits.
- **Preferences > Connections > Open new worlds on** chooses where a plain `/connect` and Quick connect open worlds: this computer (the default) or a relay.
- **`/connect -r [relay] host port`** (or `/connect -r [relay] world`) opens one on a relay, `/connect -L host port` here, whatever the default. After `-r`, a word that names a paired relay is the relay; otherwise the relay you used last is taken, then your default relay, then the only one paired. A relay wins over a host of the same name: write `-r -- name port`, or quote the name, to mean the host. `/rconnect` and `/lconnect` are short for `-r` and `-L`. See `/help connect`.

A world the relay opened with no name of its own shows as **host:port @relay** (for example `localhost:4101 @Nexus`); hover over a tab to see where its world lives.

## Typing in a relay's world

The relay holds the game connection; the world's packages and scripts run here, on this computer, fed by what the relay passes on: game lines, prompts and GMCP go through your triggers, a package such as GUIFlex draws its windows in the world's tab, and gags and substitutions change what this window shows (the relay keeps the game's text). What you type in the tab runs here first: world commands such as `/def`, `/set`, `/lua` and `/js` and your aliases act on this computer, and what is left to send (game text, `/send`) goes to the relay. Commands about this computer and this window run here too, whatever tab you type them in: `/connect` (it opens the world here, or on a relay with `-r`), `/quit`, `/help`, `/devtools`, `/winnav`, `/hints`, `/emoji`, `/bugreport`, `/diaglog`, `/lib`, `/wpstate`, the world list (`/addworld`, `/unworld`...) and the like; the tab notes "on this computer". `/package` installs on this computer for that world; what the relay itself runs is managed on the relay.

When several displays show one relayed world, each runs its own packages. What you type always goes out, but sends your scripts make by themselves (triggers, timers, events) go out only from the session's primary display; on the others they are not sent, and the tab says so once. Gauges, maps and windows work on every display.

## Reconnecting a relay's world

When a relay's world ends, **Reconnect** in its strip asks the relay to connect it again, and the new connection replaces the tab. A relay running an older wpmu cannot do that for this window: the strip says so; update wpmu on the relay, or connect the world again there.

## Suspend and Resume

**Suspend** (Session menu, Cmd-Shift-D; File on Windows and Linux, Ctrl-Shift-D) detaches every session from this window and minimises it. The sessions keep running in the relay, recording everything. **Resume** (Cmd-Shift-R, or Resume in the status bar) attaches them again: what you missed is replayed from the relay's scrollback, nothing twice and nothing lost.

## While you were away

After a resume, or when a lost link comes back, the **While you were away** window lists each session that had new game text or ended in the meantime: how many new lines, the last one, and for an ended session why and when. **Go to** brings that session to the front.

## Security

The connection is TLS with the relay's certificate pinned by the fingerprint you confirmed: if it ever changes, the window refuses to connect (pair again if it was replaced on purpose). This device has its own key, kept in the system keychain; it signs every connect and never leaves the machine. A pairing code works once and expires after ten minutes. When a game turns echo off for a password, what you type goes to the relay marked secret: it is never recorded, echoed or logged there.

See also [Relays and routing](help:squatter/routing) and [TinyFugue on a relay](help:squatter/tinyfugue).
