// Panel focus in the WaypointMU Client: the same operations as wpmu's /winnav (waypointmu
// docs/design/13-ui-api.md, "Panel focus"), the same keys (Ctrl-O, ^X n/p, the Ctrl-X family, Esc
// Esc), the View menu's items, and wpmu.ui.focus from scripts (the engine's "winnav" event).
import { dtApi } from './api';
import { focusRing, useDevTools, type Place } from './store';
import { isTfBound, tfKeySeq } from '../lib/tfkeys';
import { useSessions, useUi } from '../state/stores';

let hintTimer: ReturnType<typeof setTimeout> | undefined;

/** Gives the focus to a place: the world's input line, or the panel's own input or body. */
export function focusPlace(p: Place): boolean {
  const s = useDevTools.getState();
  if (!focusRing().includes(p)) return false;
  s.setFocus(p);
  requestAnimationFrame(() => {
    if (p === 'world') {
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

export function showNumbers(): void {
  useDevTools.getState().setHints(true);
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => useDevTools.getState().setHints(false), 2000);
}

/** Runs one /winnav operation; false when it cannot happen here. */
export function winnav(op: string, arg = ''): boolean {
  const s = useDevTools.getState();
  const ring = focusRing();
  const at = Math.max(0, ring.indexOf(s.focus));
  switch (op) {
    case 'next':
      return focusPlace(ring[(at + 1) % ring.length]);
    case 'prev':
    case 'previous':
      return focusPlace(ring[(at - 1 + ring.length) % ring.length]);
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
      const p = Number.isInteger(n) && n >= 1 ? ring[n - 1] : ring.find((r) => r === arg.toLowerCase());
      return !!p && focusPlace(p);
    }
    case 'close': {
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
      if (!s.open) return false;
      s.setArrange(s.width);
      focusPlace('devtools');
      return true;
    case 'menu':
      if (!s.open) return false;
      focusPlace('devtools');
      s.setMenu(true);
      return true;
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
    e.preventDefault();
    if (one) runSeq('^X' + one);
    return true; // an unknown chord is dropped
  }
  const plainCtrl = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
  if (plainCtrl && e.key.toLowerCase() === 'x' && !window.getSelection()?.toString()) {
    // Ctrl-X with a selection stays Cut
    if (bound('^X')) return false;
    ctlX = true;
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
