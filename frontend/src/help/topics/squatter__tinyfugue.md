---
title: TinyFugue as a squatter
parent: squatter
order: 2
keywords: tinyfugue, tf-squatterd, remote, attach, wpmu, headless
aliases: tf-squatterd
---

wpmu is the TinyFugue-compatible engine of WaypointMU: your TinyFugue scripts, worlds and triggers run in it. Run it with `/set squatter=on` (or `wpmu --headless` with that in its startup file) and pair it as a squatter of type **wpmu**: see [Squatter](help:squatter). Its triggers and macros keep running in wpmu whether this window is attached or not.

The old TinyFugue bridge (tf-squatterd) and the stand-alone squatterd daemon belonged to the old client; this client attaches to wpmu.
