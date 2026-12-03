---
title: Squatter
order: 3
keywords: squatter, squatterd, daemon, persistent, session, relay, remote attach, attach, headless, wpmu, pairing, suspend, resume, detach, while you were away
aliases: squatterd, daemon, persistent, pairing, pair, attach, headless, suspend, resume, detach, relay, while you were away
---

A **squatter** is a wpmu that holds your game connections for you, usually `wpmu --headless` on a server or on this computer. The games never see you leave: the connections stay up while this window is closed, asleep or on another network, and the squatter keeps recording what happens. This window **attaches** to it: each session the squatter holds opens here as a tab, with its text, its CMCP screens and its layout, and what you type goes to the game through the squatter.

## Pairing a squatter

1. On the squatter's machine, run wpmu with `/set squatter=on` in its startup file (`wpmu --headless` for one with no terminal).
2. Make a one-time pairing code there: in a wpmu terminal type `/pair`; for a headless wpmu run `wpmu --pair` in a shell on that machine. It prints the code, the **TLS fingerprint** and the address.
3. Here, open **Squatters** (the cloud button at the right of the tab bar, or Session > Squatters...; File on Windows and Linux). Choose **wpmu**, give it a name, the host (`localhost` for this computer), port **10328** unless `squatter_port` was changed, and the code. Choose **Pair**.
4. The window shows the fingerprint the squatter presented. Compare it with the one wpmu printed: only if they are identical choose **Trust and pair**. Otherwise choose **Reject**: someone may be between you and the squatter.

The sessions the squatter holds open as tabs at once. The squatter stays paired: next time the app starts it attaches by itself.

## The link

The status bar shows how this window is linked to the squatter of the session in front:

| Link            | Meaning                                                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Attached**    | live: text arrives as it happens and what you type is sent                                                                                                                                |
| **Detached**    | suspended: the session keeps running in the squatter; nothing arrives until you resume                                                                                                    |
| **Unreachable** | the connection to the squatter was lost; it is retried by itself (unless turned off in Preferences > Squatters), and at once when the window comes back or the network returns |

A tab whose link is not attached says so with a small badge. The Squatters dialog lists every squatter with its state; **Reconnect** retries one now and **Remove** forgets it on this device (the squatter keeps its sessions; unpair the device there with `/squatter unpair`).

## Suspend and Resume

**Suspend** (Session menu, Cmd-Shift-D; File on Windows and Linux, Ctrl-Shift-D) detaches every session from this window and minimises it. The sessions keep running in the squatter, recording everything. **Resume** (Cmd-Shift-R, or Resume in the status bar) attaches them again: what you missed is replayed from the squatter's scrollback, nothing twice and nothing lost.

## While you were away

After a resume, or when a lost link comes back, the **While you were away** window lists each session that had new game text or ended in the meantime: how many new lines, the last one, and for an ended session why and when. **Go to** brings that session to the front.

## Security

The connection is TLS with the squatter's certificate pinned by the fingerprint you confirmed: if it ever changes, the window refuses to connect (pair again if it was replaced on purpose). This device has its own key, kept in the system keychain; it signs every connect and never leaves the machine. A pairing code works once and expires after ten minutes. When a game turns echo off for a password, what you type goes to the squatter marked secret: it is never recorded, echoed or logged there.

See also [Squatters and routing](help:squatter/routing) and [TinyFugue as a squatter](help:squatter/tinyfugue).
