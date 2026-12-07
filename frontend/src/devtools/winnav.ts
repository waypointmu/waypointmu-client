// Panel focus in the WaypointMU Client: the same operations as wpmu's /winnav (waypointmu
// docs/design/13-ui-api.md, "Panel focus"), the same keys (Ctrl-O, ^X n/p, the Ctrl-X family, Esc
// Esc), the View menu's items, and wpmu.ui.focus from scripts (the engine's "winnav" event).
import { dtApi } from './api';
import { DT_TABS, cycles, focusRing, panelWindows, useDevTools, type Place } from './store';
import { useHints } from './hints';
import { isTfBound, tfKeySeq } from '../lib/tfkeys';
import { useSessions, useUi } from '../state/stores';
import { useModel } from '../model/store';
import { oldestFlag } from '../model/dock';

let hintTimer: ReturnType<typeof setTimeout> | undefined;

/** Gives the focus to a place: the world's input line, or the panel's own input or body. */
export function focusPlace(p: Place, keepFocus = false): boolean {
  const s = useDevTools.getState();
  if (!focusRing().includes(p)) return false;
  s.setFocus(p);
  if (p.startsWith('win:')) {
    // the window manager's focus too: it clears the panel's attention flag (19 §3.4)
    const engine = useUi.getState().engine;
    const fg = useSessions.getState().fg;
    if (engine && fg)
      void engine
        .activate(fg, { tree: '', node: '', event: 'focus', window: p.slice(4) })
        .catch(() => undefined);
  }
  if (keepFocus) return true;
  requestAnimationFrame(() => {
    if (p.startsWith('win:')) {
      document.querySelector<HTMLElement>(`.model-window[data-window="${CSS.escape(p.slice(4))}"]`)?.focus();
    } else if (p === 'world') {
      document.querySelector<HTMLElement>('.inputline textarea, .inputline input')?.focus();
    } else {
      const panel = document.querySelector<HTMLElement>('.dt-panel');
      (panel?.querySelector<HTMLElement>('.dt-console-input') ?? panel)?.focus();
    }
  });
  return true;
}

/** Opens (focus: and focuses) or closes the docked panel. Opening leaves the focus on the world. */
export function openDevTools(open = true, focus = false): void {
  const s = useDevTools.getState();
  if (s.popped) {
    void dtApi.popOut(); // already its own window: bring it forward
    return;
  }
  const was = s.focus;
  s.setOpen(open);
  if (!open) focusPlace('world');
  else if (focus) focusPlace('devtools');
  else useDevTools.getState().setFocus(was === 'devtools' ? 'devtools' : 'world');
}

/** Tools > Developer Tools: open (the focus stays on the world; ^X n moves in) or close. */
export function toggleDevTools(): void {
  const s = useDevTools.getState();
  if (s.popped) {
    void dtApi.popOut();
    return;
  }
  openDevTools(!s.open);
}

/** What /devtools asks of the window (the engine's "devtools-cmd" event). */
export interface DevtoolsCmd {
  op?: 'open' | 'close' | 'toggle';
  /** a tab: console, net, events, elements, sources, storage, perf ("" keeps the current one) */
  panel?: string;
  /** -f: move the focus in */
  focus?: boolean;
}

/** /devtools [-f] [panel] opens the docked panel (on that tab), /devtools close closes it, as in wpmu. */
export function devtoolsCommand(c: DevtoolsCmd | null | undefined): void {
  if (!c?.op) return;
  if (c.op === 'close') {
    if (useDevTools.getState().open) openDevTools(false);
    return;
  }
  if (c.op === 'toggle') {
    toggleDevTools();
    return;
  }
  const tab = DT_TABS.find((t) => t.id === c.panel);
  if (tab) useDevTools.getState().setTab(tab.id);
  openDevTools(true, !!c.focus);
}

export function showNumbers(): void {
  useDevTools.getState().setHints(true);
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => useDevTools.getState().setHints(false), 2000);
}

/** A layout move on one of the foreground world's panels (the engine pins it and saves it). */
export function placePanel(window: string, op: string, arg = ''): boolean {
  const engine = useUi.getState().engine;
  const fg = useSessions.getState().fg;
  if (!engine || !fg) return false;
  void engine
    .panelPlace(fg, window, op, arg)
    .catch((e: unknown) => useUi.getState().toast('error', String(e)));
  return true;
}

/** Pops one of the foreground world's panels out into its own window (panelwin.go). */
export function popOutPanel(session: string, window: string, title: string): void {
  const engine = useUi.getState().engine;
  if (!engine) return;
  void engine
    .panelPopOut(session, window, title)
    .catch((e: unknown) => useUi.getState().toast('error', String(e)));
}

/** ^X a: the oldest flagged panel (a request, urgent or pending one first), shown if it is not, then focused. */
function attention(): boolean {
  const fg = useSessions.getState().fg;
  if (!fg) return false;
  const p = oldestFlag(useModel.getState().panels[fg] ?? []);
  if (!p) return false;
  if (p.state !== 'shown') placePanel(p.window, 'show');
  const place = `win:${p.window}` as Place;
  if (!focusPlace(place)) {
    // shown on the next layout: focus it then
    const off = useModel.subscribe((st) => {
      if (focusRing().includes(place) || !st.layouts[fg]) {
        off();
        focusPlace(place);
      }
    });
    setTimeout(off, 3000);
  }
  return true;
}

/** The next place in the ring that cycles (a game's panels are skipped; the world always stops). */
function step(ring: Place[], at: number, d: number): Place {
  for (let i = 1; i <= ring.length; i++) {
    const p = ring[(at + d * i + ring.length * i) % ring.length];
    if (p === 'world' || cycles(p)) return p;
  }
  return ring[at];
}

/** Window mode's keys on a world's panel: l r u d dock, f float, t tab with the panel beside it,
 * Enter applies, Esc drops it (nothing is moved until Enter, so Esc restores exactly). */
function arrangeKey(e: KeyboardEvent): boolean {
  const s = useDevTools.getState();
  const id = s.arrangeWin;
  if (!id) return false;
  e.preventDefault();
  const edges: Record<string, string> = { l: 'left', r: 'right', u: 'top', d: 'bottom' };
  if (e.key === 'Escape') {
    s.setArrangeWin('');
    return true;
  }
  if (e.key === 'Enter') {
    if (s.pending) placePanel(id, s.pending.op, s.pending.arg);
    s.setArrangeWin('');
    return true;
  }
  if (edges[e.key]) s.setPending({ op: 'dock', arg: edges[e.key] });
  else if (e.key === 'f') s.setPending({ op: 'float', arg: '' });
  else if (e.key === 't') {
    const wins = panelWindows();
    const i = wins.findIndex((w) => w.window === id);
    const other = wins[i + 1] ?? wins[i - 1];
    if (other) s.setPending({ op: 'tab', arg: other.window });
  } else if (e.key === '=') s.setPending({ op: 'reset', arg: '' });
  else if (e.key === 'Tab') {
    const wins = panelWindows();
    const i = wins.findIndex((w) => w.window === id);
    const next = wins[(i + 1) % Math.max(wins.length, 1)];
    if (next) s.setArrangeWin(next.window);
  }
  return true; // every other key is swallowed
}

/** Runs one /winnav operation; false when it cannot happen here. */
export function winnav(op: string, arg = ''): boolean {
  const s = useDevTools.getState();
  const ring = focusRing();
  const at = Math.max(0, ring.indexOf(s.focus));
  const focusedWin = s.focus.startsWith('win:') ? s.focus.slice(4) : '';
  switch (op) {
    case 'next':
      return focusPlace(step(ring, at, 1));
    case 'prev':
    case 'previous':
      return focusPlace(step(ring, at, -1));
    case 'tab': {
      const p = panelWindows().find((w) => w.window === focusedWin);
      const tabs = p?.tabs ?? [];
      if (tabs.length < 2) return false;
      const i = tabs.indexOf(focusedWin);
      const next = tabs[(i + (arg === 'prev' ? tabs.length - 1 : 1)) % tabs.length];
      return placePanel(next, 'tab', focusedWin);
    }
    case 'dock':
      return !!focusedWin && placePanel(focusedWin, 'dock', arg);
    case 'float':
      return !!focusedWin && placePanel(focusedWin, 'float');
    case 'hide':
      return !!focusedWin && placePanel(focusedWin, 'hide') && focusPlace('world');
    case 'reset':
      return !!focusedWin && placePanel(focusedWin, 'reset');
    case 'world':
      s.setMenu(false);
      return focusPlace('world');
    case 'right':
      return s.focus === 'world' && focusPlace('devtools');
    case 'left':
      return s.focus === 'devtools' && focusPlace('world');
    case 'up':
    case 'down':
      return false;
    case 'goto': {
      if (arg.toLowerCase() === 'devtools' && !s.open) {
        openDevTools(true, true);
        return true;
      }
      const n = Number(arg);
      const p =
        Number.isInteger(n) && n >= 1
          ? ring[n - 1]
          : ring.find((r) => r === arg.toLowerCase() || r === `win:${arg}`);
      return !!p && focusPlace(p);
    }
    case 'close': {
      if (!arg && focusedWin) return placePanel(focusedWin, 'hide') && focusPlace('world'); // a world's panel is hidden, never destroyed
      const target = arg ? arg.toLowerCase() : s.focus;
      if (target !== 'devtools' || !s.open) return false;
      openDevTools(false);
      return true;
    }
    case 'numbers':
    case 'hints': // the old name
      showNumbers();
      return true;
    case 'focus': {
      const on = arg === 'on' ? true : arg === 'off' ? false : !s.focusMode;
      s.setFocusMode(on);
      return true;
    }
    case 'resize': {
      if (!s.open) return false;
      const m = /^([+-]?)(\d+)(%?)/.exec(arg.trim());
      if (!m) return false;
      const n = Number(m[2]);
      const w = m[3] ? (window.innerWidth * n) / 100 : m[1] ? s.width + (m[1] === '-' ? -n : n) : n;
      s.setWidth(w);
      return true;
    }
    case 'mode':
      if (focusedWin || (!s.open && panelWindows().length > 0)) {
        s.setArrangeWin(focusedWin || panelWindows()[0].window);
        return true;
      }
      if (!s.open) return false;
      s.setArrange(s.width);
      focusPlace('devtools');
      return true;
    case 'menu':
      if (focusedWin) {
        s.setMenu(true); // the panel menu on the world's panel (model/PanelMenu.tsx)
        return true;
      }
      if (!s.open) return false;
      focusPlace('devtools');
      s.setMenu(true);
      return true;
    case 'attention':
      return attention();
    case 'popout': {
      const fg = useSessions.getState().fg;
      if (!focusedWin || !fg) return false;
      popOutPanel(fg, focusedWin, useModel.getState().layouts[fg]?.titles?.[focusedWin] || focusedWin);
      return focusPlace('world');
    }
    case 'zoom':
      return false; // the window can be resized instead
  }
  return false;
}

/** The built-in panel keys (/bind notation), used when TinyFugue binds nothing to the sequence. */
const FALLBACKS: Record<string, [string, string?]> = {
  '^O': ['next'],
  '^Xo': ['next'],
  '^Xn': ['next'],
  '^XO': ['prev'],
  '^Xp': ['prev'],
  '^X0': ['close'],
  '^X^X': ['world'],
  '^Xx': ['world'],
  '^Xw': ['mode'],
  '^X/': ['numbers'],
  '^X?': ['numbers'],
  '^Xf': ['focus', 'toggle'],
  '^Xm': ['menu'],
  '^Xt': ['tab', 'next'],
  '^Xa': ['attention'],
  '^XT': ['tab', 'prev'],
  '^X-': ['resize', '-40'],
  '^X+': ['resize', '+40'],
  '^X=': ['resize', '+40'],
  '^X^[[A': ['up'],
  '^X^[[B': ['down'],
  '^X^[[C': ['right'],
  '^X^[[D': ['left'],
};
for (let d = 1; d <= 9; d++) FALLBACKS[`^X${d}`] = ['goto', String(d)];

let ctlX = false;
let lastEsc = 0;

/** A key in /bind notation as raw bytes ("^X^[[C" -> "\x18\x1b[C"). */
export function rawSeq(notation: string): string {
  let out = '';
  for (let i = 0; i < notation.length; i++) {
    const c = notation[i];
    if (c === '^' && i + 1 < notation.length) {
      const n = notation[++i];
      out += n === '?' ? '\x7f' : String.fromCharCode(n.toUpperCase().charCodeAt(0) & 0x1f);
    } else out += c;
  }
  return out;
}

const bound = (seq: string): boolean => isTfBound(seq) || isTfBound(rawSeq(seq));

/** Runs the TinyFugue binding of seq in the world in front. */
function runBinding(seq: string): void {
  const engine = useUi.getState().engine;
  const id = useSessions.getState().fg ?? '';
  void engine?.tfKey(id, rawSeq(seq), '', 0).catch(() => undefined);
}

/** Runs a panel key: TF's binding when it has one, else the built-in default. */
function runSeq(seq: string): boolean {
  if (bound(seq)) {
    runBinding(seq);
    return true;
  }
  if (seq === '^Xe') {
    window.dispatchEvent(new Event('wpmu-emoji-pick')); // the emoji picker
    return true;
  }
  const fb = FALLBACKS[seq];
  if (fb) {
    winnav(fb[0], fb[1] ?? '');
    return true;
  }
  return false;
}

/**
 * The panel keys, before anything else sees the key: Esc Esc (two within half a second) always
 * gives the focus back to the world; Ctrl-O and the Ctrl-X chords run TF's bindings (cairn-tf's
 * cairn-kbbind.tf) or the built-in defaults; a Ctrl-X chord neither knows is dropped, never typed.
 * While the panel numbers show, a digit jumps there. Returns true when the key was used.
 */
export function panelKey(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return false;
  const s = useDevTools.getState();
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return false;
  if (arrangeKey(e)) return true;
  if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const now = Date.now();
    const twice = now - lastEsc <= 500;
    lastEsc = now;
    if (s.hints || s.menu) {
      s.setHints(false);
      s.setMenu(false);
      e.preventDefault();
      return true;
    }
    if (twice) {
      e.preventDefault();
      winnav('world');
      return true;
    }
    return false;
  }
  if (s.hints && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
    s.setHints(false);
    if (/^[1-9]$/.test(e.key)) {
      e.preventDefault();
      winnav('goto', e.key);
      return true;
    }
  }
  const one = tfKeySeq(e) ?? (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 ? e.key : null);
  if (ctlX) {
    ctlX = false;
    useHints.getState().setPrefix(false);
    e.preventDefault();
    if (one) runSeq('^X' + one);
    return true; // an unknown chord is dropped
  }
  const plainCtrl = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
  if (plainCtrl && e.key.toLowerCase() === 'x' && !window.getSelection()?.toString()) {
    // Ctrl-X with a selection stays Cut
    if (bound('^X')) return false;
    ctlX = true;
    useHints.getState().setPrefix(true); // the hint strip shows the ^X keys
    e.preventDefault();
    return true;
  }
  if (plainCtrl && e.key.toLowerCase() === 'o') {
    const inInput = !!(e.target as HTMLElement | null)?.closest?.('.inputline');
    if (inInput && bound('^O')) return false; // the input line runs its own bound keys
    if (bound('^O') || focusRing().length > 1) {
      e.preventDefault();
      return runSeq('^O');
    }
  }
  return false;
}
