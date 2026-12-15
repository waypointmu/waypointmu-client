import { diagLog } from '../lib/diaglog';
import { create } from 'zustand';
import { DEFAULT_SETTINGS } from '../api/types';
import type {
  EngineAPI,
  SessionInfo,
  Settings,
  StatusField,
  WorldConfig,
  RelayBook,
  SquatterConfig,
} from '../api/types';
import { LineBuffer } from './buffer';
import { recordProblem } from '../lib/problems';

// ---------------------------------------------------------------- line buffers (outside React state)

const buffers = new Map<string, LineBuffer>();
let bufferCap = DEFAULT_SETTINGS.scrollbackLines;

export function getBuffer(id: string): LineBuffer {
  let b = buffers.get(id);
  if (!b) buffers.set(id, (b = new LineBuffer(bufferCap)));
  return b;
}
export function dropBuffer(id: string): void {
  buffers.delete(id);
}
/** A session's world was renamed: its lines go by the new id. */
export function renameBuffer(from: string, to: string): void {
  const b = buffers.get(from);
  if (!b) return;
  buffers.delete(from);
  buffers.set(to, b);
}
export function setBufferCap(cap: number): void {
  bufferCap = cap;
  for (const b of buffers.values()) b.setCap(cap);
}
export function resetBuffers(): void {
  buffers.clear();
}

// ---------------------------------------------------------------- sessions

export interface SessionsState {
  sessions: Record<string, SessionInfo>;
  order: string[];
  fg: string | null;
  /** buffer version per session: bumped when lines change so views re-render */
  versions: Record<string, number>;
  status: Record<string, StatusField[]>;
  paused: Record<string, { paused: boolean; unread: number }>;
  /** the game's current prompt per session (shown before the input line, as TinyFugue does) */
  prompts: Record<string, string>;
  upsert(info: SessionInfo): void;
  setAll(list: SessionInfo[]): void;
  remove(id: string): void;
  /** a session's world was renamed while open: everything kept by its id moves to the new id, in place */
  rename(from: string, to: string): void;
  setFg(id: string | null): void;
  bump(ids: string[]): void;
  setStatus(id: string, fields: StatusField[]): void;
  setPaused(id: string, p: { paused: boolean; unread: number }): void;
  setPrompt(id: string, text: string): void;
}

export const useSessions = create<SessionsState>((set) => ({
  sessions: {},
  order: [],
  fg: null,
  versions: {},
  status: {},
  paused: {},
  prompts: {},
  upsert: (info) =>
    set((s) => ({
      sessions: { ...s.sessions, [info.id]: info },
      order: s.order.includes(info.id) ? s.order : [...s.order, info.id],
      fg: s.fg ?? info.id,
    })),
  setAll: (list) =>
    set(() => ({
      sessions: Object.fromEntries(list.map((i) => [i.id, i])),
      order: list.map((i) => i.id),
    })),
  remove: (id) =>
    set((s) => {
      const { [id]: _gone, ...sessions } = s.sessions;
      const order = s.order.filter((x) => x !== id);
      const fg = s.fg === id ? (order[Math.max(0, s.order.indexOf(id) - 1)] ?? order[0] ?? null) : s.fg;
      return { sessions, order, fg };
    }),
  rename: (from, to) =>
    set((s) => {
      if (from === to || !(from in s.sessions)) return s;
      const move = <T>(r: Record<string, T>): Record<string, T> => {
        if (!(from in r)) return r;
        const { [from]: v, ...rest } = r;
        return { ...rest, [to]: v };
      };
      const info = s.sessions[to] ?? { ...s.sessions[from], id: to, name: to };
      const { [from]: _old, ...others } = s.sessions;
      // the tab keeps its place; an entry the new id got already (published first) is merged into it
      const order = s.order.filter((x) => x !== to).map((x) => (x === from ? to : x));
      return {
        sessions: { ...others, [to]: info },
        order,
        fg: s.fg === from ? to : s.fg,
        versions: move(s.versions),
        status: move(s.status),
        paused: move(s.paused),
        prompts: move(s.prompts),
      };
    }),
  setFg: (id) => set({ fg: id }),
  bump: (ids) =>
    set((s) => {
      const versions = { ...s.versions };
      for (const id of ids) versions[id] = getBuffer(id).version;
      return { versions };
    }),
  setStatus: (id, fields) => set((s) => ({ status: { ...s.status, [id]: fields } })),
  setPaused: (id, p) => set((s) => ({ paused: { ...s.paused, [id]: p } })),
  setPrompt: (id, text) =>
    set((s) => (s.prompts[id] === text ? s : { prompts: { ...s.prompts, [id]: text } })),
}));

// ---------------------------------------------------------------- settings

export interface SettingsState {
  settings: Settings;
  loaded: boolean;
  set(s: Settings): void;
}
export const useSettings = create<SettingsState>((set) => ({
  settings: { ...DEFAULT_SETTINGS },
  loaded: false,
  set: (settings) => set({ settings, loaded: true }),
}));

// ---------------------------------------------------------------- ui

export type DialogId =
  | 'files' // the web client's File Manager
  | 'worlds'
  | 'quick'
  | 'settings'
  | 'help'
  | 'away'
  | 'history'
  | 'session'
  | 'about'
  | 'diagnostics'
  | 'diaglog'
  | 'bugreport'
  | 'layouts'
  | 'rename'
  | 'libraries'
  | 'scriptlog'
  | 'packages'
  | 'mudletrepo'
  | 'gplus'
  | null;

export interface Toast {
  id: number;
  level: 'info' | 'warn' | 'error';
  text: string;
}

export type AppView = 'terminal' | 'screen';

/** The id the console's buffer is kept under (the console is not a session: it is the client's own screen, shown before any world and always as the first tab). */
export const CONSOLE_ID = 'console';

export interface UiState {
  engine: EngineAPI | null;
  /** which full-window view is showing; the terminal and its connections keep running under a package's screen (the object editor) */
  view: AppView;
  /** the Console tab is the one showing (also whenever there is no session to show) */
  consoleOpen: boolean;
  showConsole(open: boolean): void;
  dialog: DialogId;
  searchOpen: boolean;
  worlds: WorldConfig[];
  squatters: SquatterConfig[];
  suspended: boolean;
  awayIds: string[];
  /** The session the "Connection settings" dialog is about. */
  sessionDialog: string | null;
  /** A world the Worlds dialog should select when it opens. */
  editWorldId: string | null;
  /** a relay's world for the World manager to open on */
  editRelayWorld: { relay: string; name: string } | null;
  /** The Worlds dialog should open on a new world (/addworld with no arguments). */
  worldsAdd: boolean;
  /**
   * The World manager should open on a relay group (its id) or on pairing a new relay (''); null: as it was.
   * Relays are groups in the World manager (waypointmu docs/design/27): the Relays menu item opens it here.
   */
  worldsRelay: string | null;
  setWorldsRelay(v: string | null): void;
  /** Opens the World manager on a relay's group: `id`, else the only (or first) paired relay, else pairing a new one. */
  openRelays(id?: string): void;
  /** Each paired relay's worlds as its group shows them (the relay-worlds event), by relay id. */
  relayBooks: Record<string, RelayBook>;
  setRelayBook(b: RelayBook): void;
  /** Opens the Worlds dialog on a new world. */
  openAddWorld(): void;
  setWorldsAdd(v: boolean): void;
  /** A layout chosen for one connection (by session id); it wins over the world's and the default. */
  sessionLayouts: Record<string, string>;
  /** The TinyFugue connection the rename dialog is about. */
  renameSession: string | null;
  /** Where Preferences should open: a tab or row deep link (`prefs://security/granted`, `security`). */
  prefsTarget: string | null;
  /** Open Preferences, optionally at a tab or row (`prefs://<tab>[/<row>]`). */
  openPrefs(target?: string): void;
  toasts: Toast[];
  now: number;
  setEngine(e: EngineAPI): void;
  setSessionLayout(sessionId: string, layout: string): void;
  setView(v: AppView): void;
  openDialog(d: DialogId): void;
  /** open Quick connect with the host and port filled in (nothing connects until the player presses Connect) */
  openQuick(host: string, port: number): void;
  quickPrefill: { host: string; port: number } | null;
  /** the diagnostics log is part of this build (false when compiled out): the Help menu entry is hidden otherwise */
  diagAvailable: boolean;
  setSearch(open: boolean): void;
  setWorlds(w: WorldConfig[]): void;
  setSquatters(s: SquatterConfig[]): void;
  patchSquatter(p: Partial<SquatterConfig> & { id: string }): void;
  setSuspended(v: boolean): void;
  setAway(ids: string[]): void;
  openSessionSettings(id: string): void;
  setEditWorld(id: string | null): void;
  setEditRelayWorld(w: { relay: string; name: string } | null): void;
  openRename(sessionId: string): void;
  toast(level: Toast['level'], text: string): void;
  dismissToast(id: number): void;
  tick(): void;
}

let toastId = 0;
export const useUi = create<UiState>((set) => ({
  engine: null,
  view: 'terminal',
  consoleOpen: true,
  showConsole: (open) => set({ consoleOpen: open }),
  dialog: null,
  searchOpen: false,
  worlds: [],
  squatters: [],
  suspended: false,
  awayIds: [],
  sessionDialog: null,
  editWorldId: null,
  editRelayWorld: null,
  worldsAdd: false,
  worldsRelay: null,
  setWorldsRelay: (worldsRelay) => set({ worldsRelay }),
  openRelays: (id) => {
    const paired = useUi.getState().squatters.filter((q) => q.paired);
    const target = id ?? paired[0]?.id ?? '';
    diagLog('ui', `dialog worlds (relay ${target || 'new'})`);
    set({ worldsRelay: target, dialog: 'worlds' });
  },
  relayBooks: {},
  setRelayBook: (b) => set((s) => ({ relayBooks: { ...s.relayBooks, [b.relay]: b } })),
  openAddWorld: () => {
    diagLog('ui', 'dialog worlds (a new world)');
    set({ worldsAdd: true, dialog: 'worlds' });
  },
  setWorldsAdd: (worldsAdd) => set({ worldsAdd }),
  sessionLayouts: {},
  renameSession: null,
  prefsTarget: null,
  openPrefs: (target) => {
    diagLog('ui', `dialog settings${target ? ` at ${target}` : ''}`);
    set({ prefsTarget: target ?? null, dialog: 'settings' });
  },
  toasts: [],
  now: Date.now(),
  setEngine: (engine) => set({ engine }),
  setSessionLayout: (id, layout) =>
    set((s) => {
      const { [id]: _old, ...rest } = s.sessionLayouts;
      return { sessionLayouts: layout ? { ...rest, [id]: layout } : rest };
    }),
  setView: (view) => set({ view }),
  quickPrefill: null,
  diagAvailable: true,
  openDialog: (dialog) => {
    diagLog('ui', `dialog ${dialog ?? 'closed'}`);
    set({ dialog });
  },
  openQuick: (host, port) => {
    diagLog('ui', `dialog quick (prefilled ${host}:${port})`);
    set({ quickPrefill: { host, port }, dialog: 'quick' });
  },
  setSearch: (searchOpen) => set({ searchOpen }),
  setWorlds: (worlds) => set({ worlds }),
  setSquatters: (squatters) => set({ squatters }),
  patchSquatter: (p) =>
    set((s) => ({ squatters: s.squatters.map((q) => (q.id === p.id ? { ...q, ...p } : q)) })),
  setSuspended: (suspended) => set({ suspended }),
  setAway: (awayIds) => set({ awayIds }),
  openSessionSettings: (id) => set({ sessionDialog: id, dialog: 'session' }),
  setEditWorld: (editWorldId) => set({ editWorldId }),
  setEditRelayWorld: (editRelayWorld) => set({ editRelayWorld }),
  openRename: (id) => set({ renameSession: id, dialog: 'rename' }),
  toast: (level, text) => {
    if (level !== 'info') recordProblem('toast', text);
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id: ++toastId, level, text }] }));
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  tick: () => set({ now: Date.now() }),
}));

export function resetStores(): void {
  resetBuffers();
  useSessions.setState({
    sessions: {},
    order: [],
    fg: null,
    versions: {},
    status: {},
    paused: {},
    prompts: {},
  });
  useUi.setState({
    view: 'terminal',
    dialog: null,
    searchOpen: false,
    awayIds: [],
    sessionLayouts: {},
    toasts: [],
    worlds: [],
    squatters: [],
    suspended: false,
    worldsAdd: false,
    worldsRelay: null,
    relayBooks: {},
  });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS }, loaded: false });
}
