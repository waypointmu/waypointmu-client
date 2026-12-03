---
title: Sending a diagnostics log
order: 16
keywords: diagnostics log, send log, logging, diaglog, crash, log level
aliases: send diagnostics log, diagnostics log, log file, bug report log, diaglog
---

The WaypointMU Client keeps a **diagnostics log** on your computer: errors and warnings (script errors with their stacks), crashes,
connections, library installs and updates, and each start. It helps with a problem that happened earlier, or one you cannot make
happen again. Nothing is sent anywhere by the client.

## Where it is

In the `diagnostics` folder of the data folder: `~/.wpmu/diagnostics/` (on Windows `%APPDATA%\WaypointMU\diagnostics\`). Each day has
its own file, `gui-YYYYMMDD.log`; wpmu writes `tui-YYYYMMDD.log` beside it. Files older than 14 days are deleted, and the oldest go
first when the folder grows past 50 MB.

## How much it keeps

Choose in **Preferences > General > Diagnostics log**:

- **Off**: nothing.
- **Errors and warnings**: errors, warnings and crashes.
- **Normal** (the default): and connections, library events and each start.
- **Verbose**: and details, such as what scripts print.

`/set diaglog=verbose` in a startup file or the input line changes it for that session; `/diaglog` shows the files, opens the folder,
prints the last lines or clears the log (see [Commands](help:command-reference)).

## What is never in it

The log notes events, not your session: it never holds what you type or what a game sends. Passwords in `connect` and `create`
lines, `@password`, world definitions, GMCP logins, tokens and keys are replaced by `[redacted]` before anything is written, and the
passwords of your saved worlds are replaced wherever they appear. A script error can still quote a script's own text, so read the log
before you send it to anyone.

## Sending it

**Help > Send Diagnostics Log...** shows the files and their sizes, lets you read the log (with a search), clear it or turn it off,
and walks you through sending it:

1. **What's included**: your log files (or today's only), the build and system, and a note if you write one.
2. **Save the file**: a zip, `waypointmu-diagnostics-<version>-<date>.zip`, in your Downloads folder or where you choose. Every line is
   checked for passwords once more on the way in.
3. **Tell us what happened**: opens the issue form for the WaypointMU Client on GitHub with the version, system, your note and the last
   errors filled in. Drag the zip into it.
4. **Done**: delete the zip, or keep it in case you are asked for it.

A GitHub issue is public: anyone can read it and the files attached to it. If you don't want to attach the file to a public issue,
submit the issue without it and say so, or contact Nveid at startrekkin.net port 1701 to arrange another private way to deliver it.

**Tools > Report a Bug...** attaches the last day of this log for you too: see [Reporting a bug](help:bugreport-window).
