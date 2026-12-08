---
title: Remote control for Claude Code
order: 15
keywords: remote, remote control, inspect, claude, mcp, screenshot, debugging
aliases: /remote, remote control
---

A tool on this computer, such as Claude Code, can look into the running window when you allow it. It is off by default and off again at the next start.

| Command            | Meaning                                                                |
| ------------------ | ---------------------------------------------------------------------- |
| `/remote`          | say whether it is on, the port, and the command that adds it to Claude |
| `/remote inspect`  | allow reading: worlds, text, traffic, screens, packages, a screenshot  |
| `/remote act`      | also allow sending lines, connecting, and operating views and widgets  |
| `/remote off`      | stop it                                                                |

`/remote` works only as a line you type in the input box, and asks in a system dialog before it turns anything on. Macros, triggers, scripts, packages and games cannot use it. You can also start the app with `--remote-inspect` or `--remote-act` (and `--remote-port N`; the default port is 47700).

While it is on a marker stays at the top of the window. It listens only on this computer and needs a secret token kept in your data folder. Passwords are removed from what it returns. Every request is logged in the `remote-control` folder.
