// Panel focus in the WaypointMU Client: the same operations as wpmu's /winnav (waypointmu
// docs/design/13-ui-api.md, "Panel focus"), the same keys (Ctrl-O, the Ctrl-X family), the View
// menu's items, and wpmu.ui.focus from scripts (the engine's "winnav" event).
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

export function openDevTools(open = true): void {
  const s = useDevTools.getState();
  if (s.popped) {
    void dtApi.popOut(); // already its own window: bring it forward
    return;
  }
  s.setOpen(open);
  if (open) focusPlace('devtools');
  else focusPlace('world');
}

export function toggleDevTools(): void {
  const s = useDevTools.getState();
  if (s.popped) {
    void dtApi.popOut();
    return;
  }
  if (!s.open) openDevTools(true);
  else if (s.focus !== 'devtools') focusPlace('devtools');
  else openDevTools(false);
}

export function showHints(): void {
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
      return focusPlace('world');
    case 'right':
      return s.focus === 'world' && focusPlace('devtools');
    case 'left':
      return s.focus === 'devtools' && focusPlace('world');
    case 'up':
    case 'down':
      return false;
    case 'goto': {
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
    case 'hints':
      showHints();
      return true;
    case 'focus': {
      const on = arg === 'on' ? true : arg === 'off' ? false : !s.focusMode;
      s.setFocusMode(on);
      return true;
    }
    case 'zoom':
      return false; // the window can be resized instead
  }
  return false;
}

let ctlX = false;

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

/** Runs the TinyFugue binding of seq (its /winnav) in the world in front. */
function runBinding(seq: string): void {
  const engine = useUi.getState().engine;
  const id = useSessions.getState().fg ?? '';
  void engine?.tfKey(id, rawSeq(seq), '', 0).catch(() => undefined);
}

/**
 * The panel keys are TinyFugue bindings (cairn-tf's cairn-kbbind.tf: Ctrl-O, the Ctrl-X family, to
 * /winnav), so users rebind them with /bind. The world's input line runs single bound keys itself;
 * this runs them from anywhere else (the DevTools panel), and runs Ctrl-X chords everywhere: Ctrl-X
 * is held until the next key shows the chord, which runs when TF binds it. While the panel
 * numbers show, a digit jumps there. Returns true when the key was used.
 */
export function panelKey(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return false;
  const s = useDevTools.getState();
  if (s.hints && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
    s.setHints(false);
    if (/^[1-9]$/.test(e.key)) {
      e.preventDefault();
      winnav('goto', e.key);
      return true;
    }
  }
  if (s.hints && e.key === 'Escape') {
    e.preventDefault();
    s.setHints(false);
    return true;
  }
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return false;
  const one = tfKeySeq(e) ?? (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 ? e.key : null);
  if (ctlX) {
    ctlX = false;
    const seq = one ? '^X' + one : null;
    if (seq && bound(seq)) {
      e.preventDefault();
      runBinding(seq);
      return true;
    }
    return false;
  }
  const plainCtrl = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
  if (plainCtrl && e.key.toLowerCase() === 'x' && !window.getSelection()?.toString()) {
    // Ctrl-X with a selection stays Cut
    ctlX = true;
    e.preventDefault();
    return true;
  }
  const inInput = !!(e.target as HTMLElement | null)?.closest?.('.inputline');
  if (!inInput && one && e.ctrlKey && bound(one)) {
    e.preventDefault();
    runBinding(one);
    return true;
  }
  return false;
}
