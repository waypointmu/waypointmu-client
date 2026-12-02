# WaypointMU Client

The WaypointMU desktop client (Wails + React), built on the [waypointmu](https://github.com/itsnotyoutoday/waypointmu) engine. It replaces squatClient, which is being retired together with squatClientDaemon; the terminal client is [wpmu](https://github.com/itsnotyoutoday/wpmu).

Status: being set up. What carries over from squatClient, and in what order, is in waypointmu `docs/design/12-squatclient-reuse.md`: the client starts on squatClient's mock engine so the window runs before the engine is finished, then moves onto `waypointmu/front/gui`.

- Preferences: `docs/design/06-preferences-security.md`
- Widgets and display: `docs/design/04-widget-display-standard.md`
- CMCP 0.2 comes only through the built-in `cmcp-0.2` QuickJS extension.
