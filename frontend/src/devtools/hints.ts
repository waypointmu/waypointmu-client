// The hint strip's text (waypointmu docs/design/19-window-management.md §8.4-8.5): the same records
// and choosing rules as the engine's hints service (waypointmu/hints), for the contexts the window
// sees: the ^X prefix, window mode, the numbers, the panel menu, a focused panel, the world with
// panels open. Keys are marked {like this} and drawn as key caps. The mode and the category switches
// are kept in state.json's "gui" section through the engine (§8.5), not in this window's storage.
import { create } from 'zustand';
import type { HintSettings } from '../api/types';
import { useUi } from '../state/stores';

export type HintsMode = 'auto' | 'on' | 'off';

interface Hint {
  id: string;
  context: string;
  category: string;
  priority: number;
  text: string;
}

const BUILTIN: Hint[] = [
  {
    id: 'windows:world',
    context: 'world',
    category: 'windows',
    priority: 10,
    text: '{^X n}/{p} switch · {^X /} numbers · {^X w} arrange · {^X 0} close · {Esc Esc} world',
  },
  {
    id: 'windows:prefix',
    context: 'prefix:^X',
    category: 'windows',
    priority: 70,
    text: '^X: {n} next · {p} prev · {/} numbers · {w} arrange · {m} menu · {0} close · {f} focus · {a} attention · {t} tab',
  },
  {
    id: 'windows:winmode',
    context: 'winmode',
    category: 'windows',
    priority: 70,
    text: '{l r u d} dock · {f} float · {t} tab · {=} reset · {Enter} keep · {Esc} cancel',
  },
  {
    id: 'windows:numbers',
    context: 'numbers',
    category: 'windows',
    priority: 70,
    text: 'type a number to jump · {Esc} cancel',
  },
  {
    id: 'windows:menu',
    context: 'menu',
    category: 'windows',
    priority: 70,
    text: '{arrows} move · {Enter} run · {Esc} close',
  },
  {
    id: 'devtools:panel',
    context: 'panel:client/devtools',
    category: 'devtools',
    priority: 50,
    text: '{Tab} next tab · {^X m} menu · {Esc Esc} world',
  },
];

interface HintsState {
  mode: HintsMode;
  off: Record<string, boolean>; // categories turned off
  prefix: boolean; // ^X typed, the chord pending
  /** what a mouse drag is doing ("38 cols · 42%"): shown before any hint while it lasts */
  drag: string;
  setMode(m: HintsMode): void;
  setPrefix(on: boolean): void;
  setCategory(cat: string, on: boolean): void;
  setDrag(text: string): void;
}

/** The settings as state.json keeps them (categories: false is off). */
export function hintSettingsOf(mode: HintsMode, off: Record<string, boolean>): HintSettings {
  const categories: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(off)) if (v) categories[k] = false;
  return { mode, categories };
}

const save = (): void => {
  const h = useHints.getState();
  void useUi
    .getState()
    .engine?.setHintSettings(hintSettingsOf(h.mode, h.off))
    .catch(() => undefined);
};

export const useHints = create<HintsState>((set, get) => ({
  mode: 'auto',
  off: {},
  prefix: false,
  drag: '',
  setMode: (mode) => {
    set({ mode });
    save();
  },
  setPrefix: (prefix) => set({ prefix }),
  setCategory: (cat, on) => {
    const off = { ...get().off };
    if (on) delete off[cat];
    else off[cat] = true;
    set({ off });
    save();
  },
  setDrag: (drag) => set({ drag }),
}));

/** Reads the saved settings (the window's start). */
export async function loadHintSettings(engine: { hintSettings(): Promise<HintSettings> }): Promise<void> {
  const hs = await engine.hintSettings();
  const off: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(hs.categories ?? {})) if (v === false) off[k] = true;
  useHints.setState({ mode: hs.mode === 'on' || hs.mode === 'off' ? hs.mode : 'auto', off });
}

/** View > Show Hints: auto or on becomes off; off becomes auto. */
export function toggleHints(): void {
  const h = useHints.getState();
  h.setMode(h.mode === 'off' ? 'auto' : 'off');
}

const specificity = (ctx: string): number =>
  ['winmode', 'menu', 'numbers'].includes(ctx) || ctx.startsWith('prefix:')
    ? 4
    : ctx.startsWith('panel:')
      ? 2
      : 1;

/** The hint to show for the active contexts, or null (auto shows only with panels open or a mode on). */
export function chooseHint(
  active: string[],
  places: number,
  mode: HintsMode,
  off: Record<string, boolean>,
): string | null {
  if (mode === 'off') return null;
  const c = BUILTIN.filter((h) => active.includes(h.context) && !off[h.category]).sort(
    (a, b) => b.priority - a.priority || specificity(b.context) - specificity(a.context),
  );
  const best = c[0];
  if (!best) return null;
  if (mode === 'auto' && places <= 1 && best.context === 'world') return null;
  return best.text;
}

/** Splits a hint's text at its {key} marks. */
export function hintSpans(text: string): { text: string; key: boolean }[] {
  const out: { text: string; key: boolean }[] = [];
  const re = /\{([^}]*)\}/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), key: false });
    out.push({ text: m[1], key: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), key: false });
  return out;
}
