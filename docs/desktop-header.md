# Desktop header (single row)

The desktop client has one header row: the WaypointMU pill, the world tabs as pills, and the tools. It
follows the look of the browser client's header (36px pills with a 999px radius, 40px hit boxes,
18px icons, 8px gaps) using the desktop's own copy of the icons (`frontend/src/components/chrome/icons.tsx`).
Nothing is imported from the web repo.

## Keeping the web unchanged

The browser build has its own frontend (waypointmu-web/webui) and imports only parts of this one through
the `@client` alias: `App`, `state/*`, `api`, `lib/{ui,titlebar,platform,runs,problems,mushcode,modules}`,
`screens/objectEditor`, `gplus/shape`, `components/tabs/TabMenu`, `components/ErrorBoundary`,
`components/help/HelpBrowser`, `components/dialogs/SettingsDialog`, `components/codeeditor/extensions`.

* All new code is in new files under `components/chrome/` (header, menus, status pill, icons, css, prefs).
* `App.tsx` mounts `DesktopHeader` only when `!isWebApp() && !uiOverrides().TopChrome`. The web installs
  both, so it takes the old branches untouched. `.dh-app` marks the desktop's root; the css that is not
  scoped to `.dh-row` hangs on it.
* Additive changes in files only reachable through `App`: `MenuBar.tsx` (exports `useMenus`, `Items`,
  optional `openMenu`/`onDone` props), `TabBar.tsx` (optional `variant="header"`), `SoundButtons.tsx`
  (optional `header` prop). With no new prop they render exactly as before.
* None of the files the web imports directly (other than `App.tsx`'s gate) are changed.

## Decisions

* Colours: only theme variables (`--ui-panel`, `--ui-panel-alt`, `--ui-border`, `--ui-text`, `--ui-accent`,
  `--ui-ok/warn/danger`); active/hover/state tints are `color-mix` of those. No new theme keys, so custom
  themes work unchanged. The WaypointMU theme gets its glass for the row in `theme-waypointmu.css`.
* Title bar modes: integrated = the row is the title bar (macOS: left room for the traffic lights from
  `--mac-lights-inset`; Windows/Linux: frameless, our own `WindowControls`, 1px resize edge); themed and
  system = the same row under the OS title bar, no spacer, no window buttons. Dragging: the integrated row
  sets `--wails-draggable: drag`; every pill, button and the tab track set `no-drag`; the `.dh-grow`
  spacer between tabs and tools stays draggable, double-click there still maximises (`titleBarDoubleClick`).
* macOS: the WaypointMU pill opens a popover: layouts (built-in and the user's), Layouts..., Focus Mode,
  Developer Mode, Settings, About. The native menu is untouched. No "New Window" (the client has none) and
  no profile switcher (does not exist).
* Windows/Linux: the pill opens the existing menu model (`useMenus()`: File, Edit, View, Tools, world menus,
  Window, Help, with their items, shortcuts, access keys and submenus) as a dropdown. Alt alone shows the
  classic `MenuBar` as an overlay under the row; Alt+letter opens that menu; Escape (no menu open), a choice
  or a click elsewhere hides it. "Always show the menu bar" (last entry of the dropdown) keeps it in the flow;
  stored in local storage (`wpmu.chrome.alwaysMenuBar`).
* Tabs: the same `TabBar` (status, unread badge, close, TabMenu context menu), `variant="header"` drops its
  trailing buttons and adds a state dot; they move to the right zone.
* Right zone: Worlds pill, Object Editor pill (when offered), mute (Alt+Shift+M still works), search scrollback,
  settings, help, connection status pill with an inspector (world, host:port, TLS, state, where it runs, since,
  lines kept). The engine reports no latency or byte counts, so none are shown.
* Dropped from the row: Quick Connect and Relays buttons (still in File > New Connection / Relays and
  Ctrl+Shift+N); no left "Search" pill (the web's opens a command palette the desktop does not have;
  scrollback search is the right-zone icon).
* The scripts' command strip (`AddonCommandsBar`) stays a strip under the header (names are free text, they
  would not fit one row), restyled as pills.
* The bottom StatusBar stays: it carries the scripts' status fields, --More--, suspended/resume, activity,
  timestamps and the clock; only its state text overlaps the status pill.
