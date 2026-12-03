// Developer Tools state: the docked panel (open, width, popped out), panel focus (the standard of
// waypointmu docs/design/13-ui-api.md: the world's input and every panel in one ring), and what
// the engine's hub sent.
import { create } from 'zustand';
import { useModel } from '../model/store';
import type { Placement } from '../model/types';
import { modelWindows } from '../model/ModelWindows';
import { useSessions } from '../state/stores';
import type { EventEntry, Frame, LogEntry, Msg, SessionInfo, Snapshot } from './types';

export type DtTab = 'console' | 'net' | 'events' | 'elements' | 'sources' | 'storage' | 'perf';
export const DT_TABS: { id: DtTab; label: string }[] = [
  { id: 'console', label: 'Console' },
  { id: 'net', label: 'Network' },
  { id: 'events', label: 'Events' },
  { id: 'elements', label: 'Elements' },
  { id: 'sources', label: 'Sources' },
  { id: 'storage', label: 'Storage' },
  { id: 'perf', label: 'Performance' },
];

/** A place in the focus ring: the world's input, DevTools, or a world's panel ("win:<id>"). */
export type Place = 'world' | 'devtools' | `win:${string}`;

const KEEP = 5000;
const keep = <T>(a: T[]): T[] => (a.length > KEEP ? a.slice(a.length - KEEP) : a);

const ls = {
  get: (k: string): string | null => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string): void => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: not kept */
    }
  },
};

interface DevToolsState {
  open: boolean;
  popped: boolean; // in its own window (devtoolswin.go)
  width: number;
  tab: DtTab;
  focus: Place;
  focusMode: boolean; // the focused panel glows (13-ui-api "Focus mode"); kept in this window's storage
  hints: boolean; // the number badges (^X /, /winnav numbers)
  menu: boolean; // the panel menu (^X m)
  arrange: number | null; // window mode (^X w): the width to restore on Esc, null when off
  arrangeWin: string; // window mode on a world's panel: its window id ("" when off)
  pending: { op: string; arg: string } | null; // window mode's move, applied on Enter, dropped on Esc
  lang: string;
  world: string;
  paused: boolean;
  filters: Partial<Record<DtTab, string>>;

  net: Frame[];
  events: EventEntry[];
  logs: LogEntry[];
  held: Msg[];
  sessions: SessionInfo[];
  langs: string[];
  recording: boolean;
  dropped: number;

  setOpen(open: boolean): void;
  setPopped(p: boolean): void;
  setWidth(w: number): void;
  setTab(t: DtTab): void;
  setFocus(p: Place): void;
  setFocusMode(on: boolean): void;
  setHints(on: boolean): void;
  setMenu(on: boolean): void;
  setArrange(snapshot: number | null): void;
  setArrangeWin(id: string): void;
  setPending(p: { op: string; arg: string } | null): void;
  setLang(l: string): void;
  setWorld(w: string): void;
  setPaused(p: boolean): void;
  setFilter(t: DtTab, f: string): void;
  load(s: Snapshot): void;
  take(batch: Msg[]): void;
}

export const useDevTools = create<DevToolsState>((set, get) => ({
  open: false,
  popped: false,
  width: Number(ls.get('wpmu.devtools.width')) || 480,
  tab: 'console',
  focus: 'world',
  focusMode: ls.get('wpmu.focusMode') === 'on',
  hints: false,
  menu: false,
  arrange: null,
  arrangeWin: '',
  pending: null,
  lang: 'lua',
  world: '',
  paused: false,
  filters: {},
  net: [],
  events: [],
  logs: [],
  held: [],
  sessions: [],
  langs: ['tf', 'lua', 'js'],
  recording: false,
  dropped: 0,

  setOpen: (open) => set(open ? { open } : { open, focus: 'world', menu: false, arrange: null }),
  setPopped: (popped) => set({ popped, focus: popped ? 'world' : get().focus }),
  setWidth: (w) => {
    const width = Math.max(300, Math.min(Math.round(w), 1400));
    ls.set('wpmu.devtools.width', String(width));
    set({ width });
  },
  setTab: (tab) => set({ tab }),
  setFocus: (focus) => set({ focus, hints: false }),
  setFocusMode: (focusMode) => {
    ls.set('wpmu.focusMode', focusMode ? 'on' : 'off');
    set({ focusMode });
  },
  setHints: (hints) => set({ hints }),
  setMenu: (menu) => set({ menu }),
  setArrange: (arrange) => set({ arrange }),
  setArrangeWin: (arrangeWin) => set({ arrangeWin, pending: null }),
  setPending: (pending) => set({ pending }),
  setLang: (lang) => set({ lang }),
  setWorld: (world) => set({ world }),
  setPaused: (paused) => {
    if (!paused && get().held.length) {
      const held = get().held;
      set({ paused, held: [] });
      get().take(held);
      return;
    }
    set({ paused });
  },
  setFilter: (t, f) => set({ filters: { ...get().filters, [t]: f } }),
  load: (s) =>
    set({
      net: s.net ?? [],
      events: s.events ?? [],
      logs: s.logs ?? [],
      sessions: s.sessions ?? [],
      langs: s.langs && s.langs.length ? s.langs : get().langs,
      recording: s.recording,
      dropped: s.dropped,
    }),
  take: (batch) => {
    const st = get();
    let { net, events, logs, held, dropped, recording } = st;
    for (const m of batch) {
      switch (m.t) {
        case 'net':
        case 'event':
          if (st.paused) {
            held = [...held, m];
            break;
          }
          if (m.net) net = [...net, m.net];
          if (m.event) events = [...events, m.event];
          break;
        case 'log':
          if (m.log) logs = [...logs, m.log];
          break;
        case 'clear':
          if (!m.panel || m.panel === 'net') {
            net = [];
            dropped = 0;
          }
          if (!m.panel || m.panel === 'events') events = [];
          if (!m.panel || m.panel === 'console') logs = [];
          break;
        case 'state':
          if (m.recording !== undefined) recording = m.recording;
          break;
      }
    }
    set({ net: keep(net), events: keep(events), logs: keep(logs), held: keep(held), dropped, recording });
  },
}));

/** The focus ring as it stands: the world, the docked DevTools when it is shown, then the
 * foreground world's panels (the window manager's windows this window draws) in reading order. */
export function focusRing(): Place[] {
  const s = useDevTools.getState();
  const ring: Place[] = s.open && !s.popped ? ['world', 'devtools'] : ['world'];
  for (const w of panelWindows()) ring.push(`win:${w.window}`);
  return ring;
}

/** Whether next/prev stop at a place: a game's panels are reached by number or click only (19 §2.1). */
export function cycles(p: Place): boolean {
  if (!p.startsWith('win:')) return true;
  const fg = useSessions.getState().fg;
  const owner = fg ? (useModel.getState().layouts[fg]?.owners?.[p.slice(4)] ?? '') : '';
  return !owner.startsWith('pkg:') && !owner.startsWith('mudlet:');
}

/** The foreground world's panels, in reading order (left edge, then top). */
export function panelWindows(): Placement[] {
  const fg = useSessions.getState().fg;
  if (!fg) return [];
  return modelWindows(useModel.getState().layouts[fg])
    .slice()
    .sort((a, b) => a.box.X - b.box.X || a.box.Y - b.box.Y);
}
