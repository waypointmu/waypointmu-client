---
title: Reporting a bug
order: 14
keywords: bug, bug report, report, issue, github, screenshot, crop, black out, redact, privacy, diagnostics, zip, tools menu
aliases: report a bug, bug report, report bug, screenshot, report a problem from the window
---

**Tools > Report a Bug...** collects a bug report into a zip and opens the issue form for the WaypointMU Client on GitHub, with the
version and your system filled in. The client sends nothing by itself: you look at everything first, the zip is saved in your
Downloads folder, and you drag it into the form in your browser and submit it.

## The three steps

1. **Describe.** A one-line summary and what happened are needed. Steps to reproduce and what you expected help a great deal. Do not
   type passwords: the issue is public.
2. **Attach.** Each attachment is your choice, for this report only.
   - **Diagnostics report**: the same report as [Diagnostics](help:diagnostics) (version, system, display, settings with secrets
     replaced, recent problems), without hostnames. It is ticked at first; untick it to leave it out.
   - **Diagnostics log**: the last 24 hours of the [diagnostics log](help:diagnostics-log) (errors, script errors with their stacks,
     connections, crashes), with passwords removed. Ticked when there is one; untick it to leave it out.
   - **DevTools capture**: what Developer Tools recorded of the conversation between the game and the client, offered when it
     recorded anything. It is ticked at first only if recording was on (Developer Tools, Network, Keep recording when closed). It holds
     the game's text; passwords in login lines and GMCP logins are replaced, and what you typed while the game hid your typing was
     never recorded.
   - **Screenshot**: none until you take one. Choose **The whole window** or one dialog (Settings, Worlds, Libraries and so on) and
     press **Take screenshot**. The report closes for a moment, the window is captured (for a dialog, the dialog is opened, captured
     and cropped to its frame) and the report comes back with the picture.
3. **Review and send.** Everything the report holds is shown: the issue form's fields as they will be filled in, and each file of the
   zip with its size and contents (for the DevTools capture, the list of what it recorded). Tick **I have read what will be
   included**, then choose **Save and open the issue form**, or **Save the zip only** to send it another way.

The issue is public. If you don't want to attach the file to a public issue, submit the issue without it and say so, or contact Nveid
at startrekkin.net port 1701 to arrange another private way to deliver it.

## Editing the screenshot

- **Black out**: drag over anything that must not be seen (a name, a channel, a private message). The rectangle is painted black into
  the picture itself; what was under it is gone, not hidden.
- **Crop**: drag over the part to keep.
- **Undo** goes back one change. **Remove screenshot** leaves it out; so does unticking **Screenshot**.

The screenshot shows what is on the screen. Look at it closely before you send it, and black out anything you would not post in public.

## What never goes in

- Passwords and lines typed while a game had echo off: the diagnostics report holds no game text, and its recent problems have
  anything secret-looking replaced by `[redacted]`; the diagnostics log never holds what you typed, and the DevTools capture never
  recorded what you typed with echo off.
- Hostnames, world names and characters: the diagnostics report leaves them out.
- A screenshot you did not take and keep in this report.

## Where it goes

The zip is named `waypointmu-bugreport-<version>-<date>.zip` and is saved in your Downloads folder (your home folder without one), which
opens with the zip selected. The form is on
[github.com/itsnotyoutoday/waypointmu-client/issues](https://github.com/itsnotyoutoday/waypointmu-client/issues). The repository is
public: anyone can read what you post there.

## Limits on each system

- **macOS** and **Windows**: screenshots are taken from the window itself; no screen recording permission is asked for.
- **Linux**: screenshots of the window are not available yet. Take one with your desktop's screenshot tool and add it in the issue
  form.

See also: [Diagnostics](help:diagnostics), [Reporting a problem](help:report-problem).
