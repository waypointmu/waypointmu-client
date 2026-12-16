// The notice strip's state: the ^X prefix, and what a drag is doing. The GUI shows no keyboard
// hints (those are wpmu's); the saved hint settings in state.json's "gui" section are still read
// and written through the engine (waypointmu docs/design/19-window-management.md §8.5).
import { create } from 'zustand';
import type { HintSettings } from '../api/types';
import { useUi } from '../state/stores';

export type HintsMode = 'auto' | 'on' | 'off';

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
