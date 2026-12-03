// Mudlet key bindings (a package's keys, tempKey) take Qt key codes and modifiers. The window
// offers a world in Mudlet mode the keys a binding commonly uses and the input line has no use for:
// the function keys, the keypad (with Qt's keypad modifier), and Alt (Option) with a letter or a
// digit. A key no binding takes is typed as usual (a keypad digit goes on the input line).

export const ModShift = 0x02000000;
export const ModControl = 0x04000000;
export const ModAlt = 0x08000000;
export const ModMeta = 0x10000000;
export const ModKeypad = 0x20000000;

const QT_F1 = 0x01000030;
const QT_ENTER = 0x01000005;
const QT: Record<string, number> = {
  ArrowLeft: 0x01000012,
  ArrowUp: 0x01000013,
  ArrowRight: 0x01000014,
  ArrowDown: 0x01000015,
  Home: 0x01000010,
  End: 0x01000011,
  PageUp: 0x01000016,
  PageDown: 0x01000017,
  Insert: 0x01000006,
  Delete: 0x01000007,
  Clear: 0x0100000b,
};

export interface KeyLike {
  key: string;
  code?: string;
  location?: number;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export interface QtKey {
  code: number;
  mods: number;
  /** what the key types when no binding takes it ('' = nothing) */
  text: string;
}

function mods(e: KeyLike): number {
  let m = 0;
  if (e.shiftKey) m |= ModShift;
  if (e.ctrlKey) m |= ModControl;
  if (e.altKey) m |= ModAlt;
  if (e.metaKey) m |= ModMeta;
  return m;
}

/** The Qt key of a keystroke the window offers to Mudlet bindings, or null for one it never does. */
export function qtKeyOf(e: KeyLike): QtKey | null {
  const f = /^F([1-9]|[12][0-9]|3[0-5])$/.exec(e.key);
  if (f) return { code: QT_F1 + Number(f[1]) - 1, mods: mods(e), text: '' };
  if (e.location === 3) {
    // the keypad: digits, operators, Enter, and with Num Lock off its arrows
    const m = mods(e) | ModKeypad;
    if (e.key === 'Enter') return { code: QT_ENTER, mods: m, text: '' };
    if (e.key.length === 1) return { code: e.key.toUpperCase().charCodeAt(0), mods: m, text: e.key };
    if (QT[e.key]) return { code: QT[e.key], mods: m, text: '' };
    return null;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.code) {
    // macOS Option composes a character: the physical key is what a binding names
    const k = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code);
    if (k) return { code: (k[1] ?? k[2]).charCodeAt(0), mods: mods(e), text: '' };
  }
  return null;
}

/** Alt+letter keys the in-window menu bar uses (File, Edit, View, Help) stay the menu's. */
const MENU_KEYS = new Set(['F', 'E', 'V', 'H']);

/**
 * Whether the window hands a keystroke to the Mudlet bindings instead of the input line: always
 * for the function keys and the keypad, for Alt+letter unless it opens a menu (Windows, Linux).
 */
export function mudletTakes(
  k: QtKey,
  e: KeyLike,
  menuBar = !/Mac/i.test(globalThis.navigator?.platform ?? ''),
): boolean {
  if (e.altKey && e.location !== 3 && !/^F\d+$/.test(e.key)) {
    return !(menuBar && !e.shiftKey && MENU_KEYS.has(String.fromCharCode(k.code)));
  }
  return true;
}
