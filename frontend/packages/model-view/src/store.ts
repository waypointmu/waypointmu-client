// The window's copy of the widget trees and each world's window-manager layout, fed by the GUI
// head's model stream (model.snapshot, model.update, model.layout) and App.Model() at start.
import { create } from 'zustand';
import { applyUpdate, SeqError } from './apply';
import type { Layout, ModelState, PanelsMsg, PanelView, PoppedPanel, Snapshot, TreeSnapshot, Update } from './types';

interface ModelStore {
  trees: TreeSnapshot[];
  /** session -> its window manager's arrangement for this window */
  layouts: Record<string, Layout>;
  /** the last update that could not be applied (shown nowhere; for tests and diagnostics) */
  error: string;
  /** session -> its panels' state and attention (model.panels; docs/design/19) */
  panels: Record<string, PanelView[]>;
  /** panels out in windows of their own ("<session>\u0000<window>"): the main window does not draw them */
  popped: string[];
  setPanels(m: PanelsMsg): void;
  setPopped(p: PoppedPanel, out: boolean): void;
  setSnapshot(s: Snapshot): void;
  /** Applies an update; false when it did not follow the copy (the caller fetches a snapshot). */
  applyUpdate(u: Update): boolean;
  setLayout(l: Layout): void;
  load(m: ModelState): void;
  reset(): void;
}

export const useModel = create<ModelStore>((set, get) => ({
  trees: [],
  layouts: {},
  error: '',
  panels: {},
  popped: [],
  setPanels: (m) => set({ panels: { ...get().panels, [m.session]: m.panels ?? [] } }),
  setPopped: (p, out) => {
    const k = poppedKey(p.session, p.window);
    const rest = get().popped.filter((x) => x !== k);
    set({ popped: out ? [...rest, k] : rest });
  },
  setSnapshot: (s) => {
    // the local engine and every attached one send their own snapshots: replace only that source's
    const src = s.source ?? '';
    const keep = get().trees.filter((t) => treeSource(t) !== src);
    set({ trees: [...keep, ...(s.trees ?? [])], error: '' });
  },
  applyUpdate: (u) => {
    try {
      set({ trees: applyUpdate(get().trees, u), error: '' });
      return true;
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
      if (e instanceof SeqError) return false;
      return false;
    }
  },
  setLayout: (l) => set({ layouts: { ...get().layouts, [l.session]: l } }),
  load: (m) => {
    const layouts: Record<string, Layout> = {};
    for (const l of m.layouts ?? []) layouts[l.session] = l;
    set({ trees: [...(m.snapshot?.trees ?? [])], layouts, error: '' });
  },
  reset: () => set({ trees: [], layouts: {}, panels: {}, error: '' }),
}));

/**
 * The engine a tree comes from: "" for the local engine, else the squatter id. A tree an attached
 * engine mounted by an update has no source field, but its id is "@<squatter>/<id>".
 */
export function treeSource(t: TreeSnapshot): string {
  if (t.source) return t.source;
  if (t.id.startsWith('@')) {
    const i = t.id.indexOf('/');
    if (i > 1) return t.id.slice(1, i);
  }
  return '';
}

/** The key of a popped-out panel in ModelStore.popped. */
export const poppedKey = (session: string, window: string): string => `${session}\u0000${window}`;

export function treeById(trees: readonly TreeSnapshot[], id: string): TreeSnapshot | undefined {
  return trees.find((t) => t.id === id);
}

/** What followModel reads: an engine, or anything that serves the same model stream. A source with
 * no panel state simply never calls the model.panels callback. */
export interface ModelSource {
  model(): Promise<ModelState>;
  on(event: 'model.snapshot', cb: (p: Snapshot) => void): () => void;
  on(event: 'model.update', cb: (p: Update) => void): () => void;
  on(event: 'model.layout', cb: (p: Layout) => void): () => void;
  on(event: 'model.panels', cb: (p: PanelsMsg) => void): () => void;
}

/**
 * Follows an engine's model stream into the store: loads App.Model(), then applies events. An
 * update that does not follow (a missed one) reloads the model. Returns the unsubscribe.
 */
export function followModel(engine: ModelSource): () => void {
  const st = useModel.getState;
  let dead = false;
  const reload = (): void => {
    void engine
      .model()
      .then((m) => {
        if (!dead) st().load(m);
      })
      .catch(() => undefined);
  };
  const offs = [
    engine.on('model.snapshot', (s) => st().setSnapshot(s)),
    engine.on('model.update', (u) => {
      if (!st().applyUpdate(u)) reload();
    }),
    engine.on('model.layout', (l) => st().setLayout(l)),
    engine.on('model.panels', (p) => st().setPanels(p)),
  ];
  reload();
  return () => {
    dead = true;
    offs.forEach((f) => f());
  };
}
