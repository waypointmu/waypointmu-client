// Each world's widget arrangement as the window holds it, loaded from and kept in the world's layout
// profile (app_gplus.go WidgetLayout), and the region editor's draft. Only the player's own gestures
// write here.
import { create } from 'zustand';
import { useSessions, useUi } from '../state/stores';
import { defaultArrangement, parse, setLayoutDefaults, type Arrangement, type TreeNode } from './tree';
import type { ThemeLayout } from '../themes/schema';

interface State {
  by: Record<string, Arrangement | undefined>;
  /** the region editor, open on one world with a draft of its tree */
  edit: { session: string; root: TreeNode } | null;
  /** the Widgets menu (reopen, mode, lock) */
  menu: boolean;
  setMenu(open: boolean): void;
  /** changes a world's arrangement and keeps it */
  change(session: string, f: (a: Arrangement) => Arrangement, keep?: boolean): void;
  /** puts back the arrangement as it was before the last kept change; false when there is none */
  undo(session: string): boolean;
  startEdit(session: string): void;
  draft(f: (root: TreeNode) => TreeNode): void;
  endEdit(save: boolean): void;
}

/** what each world's profile held when last read or written, to tell another writer from ourselves */
const saved = new Map<string, string>();
const writing = new Map<string, number>();
/** what each world's arrangement was before the last kept changes, for /widget undo */
const history = new Map<string, Arrangement[]>();
/** what it was when a drag began, which previews without keeping */
const before = new Map<string, Arrangement>();

function keepNow(session: string, a: Arrangement): void {
  const text = JSON.stringify(a);
  if (saved.get(session) === text) return;
  saved.set(session, text);
  const p = useUi.getState().engine?.setWidgetLayout?.(session, text);
  if (!p) return;
  writing.set(session, (writing.get(session) ?? 0) + 1);
  void p
    .catch((e: unknown) => useUi.getState().toast('warn', `The widget layout was not saved: ${e instanceof Error ? e.message : String(e)}`))
    .finally(() => writing.set(session, (writing.get(session) ?? 1) - 1));
}

/** Reads a world's arrangement: at first, and again when a saved layout was loaded over it. */
export function loadArrangement(session: string): void {
  if (writing.get(session)) return;
  const engine = useUi.getState().engine;
  const read = engine?.widgetLayout?.(session) ?? Promise.resolve('');
  void read
    .catch(() => '')
    .then((text) => {
      const had = useWidgets.getState().by[session];
      if (writing.get(session) || (had && (saved.get(session) ?? '') === text)) return;
      saved.set(session, text);
      useWidgets.setState((s) => ({ by: { ...s.by, [session]: parse(text) } }));
    });
}

/** The theme's starting layout. Only worlds with nothing saved take it: a player's arrangement always wins. */
export function applyThemeLayout(layout: ThemeLayout | undefined): void {
  if (!setLayoutDefaults(layout)) return;
  useWidgets.setState((s) => ({
    by: Object.fromEntries(Object.entries(s.by).map(([id, a]) => [id, saved.get(id) ? a : defaultArrangement()])),
  }));
}

export function forgetArrangements(): void {
  saved.clear();
  writing.clear();
  history.clear();
  before.clear();
  useWidgets.setState({ by: {}, edit: null, menu: false });
}

export const useWidgets = create<State>((set, get) => ({
  by: {},
  edit: null,
  menu: false,
  setMenu: (menu) => set({ menu }),
  change: (session, f, keep = true) => {
    const was = get().by[session] ?? defaultArrangement();
    const next = f(was);
    set({ by: { ...get().by, [session]: next } });
    if (!keep) {
      if (!before.has(session)) before.set(session, was);
      return;
    }
    const from = before.get(session) ?? was;
    before.delete(session);
    if (JSON.stringify(from) !== JSON.stringify(next)) history.set(session, [...(history.get(session) ?? []).slice(-19), from]);
    keepNow(session, next);
  },
  undo: (session) => {
    const last = history.get(session)?.pop();
    if (!last) return false;
    const now = get().by[session];
    // what was taken over from the choices file stays taken over
    const a: Arrangement = { ...last, ...(now?.migrated ? { migrated: now.migrated } : {}) };
    set({ by: { ...get().by, [session]: a } });
    keepNow(session, a);
    return true;
  },
  startEdit: (session) => {
    const a = get().by[session] ?? defaultArrangement();
    set({ edit: { session, root: a.root }, menu: false });
  },
  draft: (f) => {
    const e = get().edit;
    if (e) set({ edit: { ...e, root: f(e.root) } });
  },
  endEdit: (save) => {
    const e = get().edit;
    set({ edit: null });
    if (e && save) get().change(e.session, (a) => ({ ...a, root: e.root }));
  },
}));

/** Layout > Edit snap regions, and the Quick palette's entry. */
export function showSnapRegions(): void {
  const fg = useSessions.getState().fg;
  if (!fg) return;
  const ui = useUi.getState();
  if (ui.consoleOpen) return;
  useWidgets.getState().startEdit(fg);
}

/** The header's Layout menu, from the Quick palette. */
export function openWidgetMenu(): void {
  if (useSessions.getState().fg) useWidgets.getState().setMenu(true);
}
