// Developer Tools state: the docked panel (open, width, popped out), panel focus (the standard of
// waypointmu docs/design/13-ui-api.md: the world's input and every panel in one ring), and what
// the engine's hub sent.
import { create } from 'zustand';
import { useModel } from '../model/store';
import type { Placement } from '../model/types';
import { modelWindows } from '../model/ModelWindows';
import { useSessions } from '../state/stores';
import type { EventEntry, Frame, LogEntry, Msg, Result, SessionInfo, Snapshot } from './types';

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
  /** The highest hub sequence number the last snapshot held: a batch repeating it is skipped. */
  baseSeq: number;
  /** Whether the panel is attached to the engine's hub (the snapshot arrived). */
  attached: boolean;
  /** Why the panel has no data: attaching to the engine failed (shown in the panel, with Retry). */
  error: string | null;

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
  setError(e: string | null): void;
  setAttached(on: boolean): void;
  /** Empties what the streams sent (the panel switches between this window's hub and a host's). */
  reset(): void;
  /** An evaluation's result as the eval call returned it: shown at once, even if the hub's own
   * Console entry for it is late or never comes; that entry, when it comes, is not shown twice. */
  addResult(r: Result): void;
}

/** One evaluation, as both the eval call's Result and the hub's Console entry describe it. */
const evalKey = (r: Result): string => `${r.lang}\u0000${r.session}\u0000${r.code}\u0000${r.micros}`;

let localSeq = 0;

function maxSeq(s: Snapshot): number {
  let m = 0;
  for (const a of [s.net ?? [], s.events ?? [], s.logs ?? []] as { seq: number }[][]) {
    for (const x of a) if (x.seq > m) m = x.seq;
  }
  return m;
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
  baseSeq: 0,
  attached: false,
  error: null,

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
  setError: (error) => set({ error }),
  setAttached: (attached) => set(attached ? { attached, error: null } : { attached }),
  reset: () => set({ net: [], events: [], logs: [], held: [], sessions: [], baseSeq: 0, dropped: 0, attached: false }),
  // The hub's batches can arrive before the snapshot does (the panel subscribes, then attaches):
  // what came first and is newer than the snapshot is kept; evaluations shown from their eval call
  // and not in the snapshot are kept too.
  load: (s) => {
    const base = maxSeq(s);
    const st = get();
    const snapLogs = s.logs ?? [];
    const inSnap = new Set(snapLogs.filter((l) => l.result).map((l) => evalKey(l.result!)));
    set({
      net: keep([...(s.net ?? []), ...st.net.filter((f) => f.seq > base)]),
      events: keep([...(s.events ?? []), ...st.events.filter((e) => e.seq > base)]),
      logs: keep([
        ...snapLogs,
        ...st.logs.filter((l) => (l.seq < 0 ? !l.result || !inSnap.has(evalKey(l.result)) : l.seq > base)),
      ]),
      sessions: s.sessions ?? [],
      langs: s.langs && s.langs.length ? s.langs : st.langs,
      recording: s.recording,
      dropped: s.dropped,
      baseSeq: base,
      attached: true,
      error: null,
    });
  },
  addResult: (r) => {
    const k = evalKey(r);
    const logs = get().logs;
    if (logs.some((l) => l.result && evalKey(l.result) === k)) return;
    const entry: LogEntry = {
      seq: -++localSeq,
      t: Date.now(),
      session: r.session,
      level: r.error ? 'error' : 'info',
      source: r.lang,
      text: r.code,
      result: r,
    };
    set({ logs: keep([...logs, entry]) });
  },
  take: (batch) => {
    const st = get();
    let { net, events, logs, held, dropped, recording } = st;
    const seen = (x: { seq: number }): boolean => x.seq <= st.baseSeq;
    for (const m of batch) {
      switch (m.t) {
        case 'net':
        case 'event':
          if (st.paused) {
            held = [...held, m];
            break;
          }
          if (m.net && !seen(m.net)) net = [...net, m.net];
          if (m.event && !seen(m.event)) events = [...events, m.event];
          break;
        case 'log': {
          const l = m.log;
          if (!l || seen(l)) break;
          if (l.result) {
            // the eval call already showed it: keep that one, in its place
            const k = evalKey(l.result);
            if (logs.some((x) => x.result && evalKey(x.result) === k)) break;
          }
          logs = [...logs, l];
          break;
        }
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
