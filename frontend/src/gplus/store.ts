// What the window holds of each world's GMCP+ screens, and what the player did with the text
// (expanded, screen off), kept for the session across screen changes.
import { create } from 'zustand';
import type { EngineAPI } from '../api/types';
import type { GpFrame, GpModel, GplusOp, GplusView } from '../api/gplus';
import type { GpWidget } from '../../packages/model-view/src/gplus';
import { getAudioEngine } from '../cmcp/audio';
import { useUi } from '../state/stores';

export interface WorldScreens {
  model: GpModel;
  /** composed drawings by their target */
  frames: Record<string, GpFrame | undefined>;
  /** the same by hash, as the engine names them */
  art: Record<string, GpFrame>;
  packages: string[];
}

/** The widget the player removed last in a world, as it was, for Undo. */
export interface Removed {
  w: GpWidget;
  /** its position among the widgets of its zone */
  index: number;
  /** where it was removed: Undo works there only */
  place: string;
}

export const placeKey = (m: GpModel): string => `${m.place.kind ?? ''}\n${m.place.id ?? ''}`;

interface Store {
  by: Record<string, WorldScreens | undefined>;
  expanded: Record<string, boolean>;
  off: Record<string, boolean>;
  gameEvent: Record<string, { type: string; n: number } | undefined>;
  removed: Record<string, Removed | undefined>;
  setRemoved(session: string, r?: Removed): void;
  /** false when a picture is missing: ask for the whole view */
  apply(v: GplusView): boolean;
  toggleExpand(session: string): void;
  toggleOff(session: string): void;
  event(session: string, type: string): void;
  reset(): void;
}

export const useGplus = create<Store>((set, get) => ({
  by: {},
  expanded: {},
  off: {},
  gameEvent: {},
  removed: {},
  setRemoved: (s, r) => set((x) => ({ removed: { ...x.removed, [s]: r } })),
  apply: (v) => {
    const { [v.session]: had, ...rest } = get().by;
    if (!v.model || !v.packages?.length) {
      if (had) set({ by: rest });
      return true;
    }
    const art: Record<string, GpFrame> = {};
    const frames: Record<string, GpFrame | undefined> = {};
    let whole = true;
    for (const [target, hash] of Object.entries(v.frames ?? {})) {
      const f = v.art?.[hash] ?? had?.art[hash];
      if (f) art[hash] = frames[target] = f;
      else {
        whole = false;
        frames[target] = had?.frames[target];
      }
    }
    set({ by: { ...rest, [v.session]: { model: v.model, frames, art, packages: v.packages } } });
    return whole;
  },
  toggleExpand: (s) => set((x) => ({ expanded: { ...x.expanded, [s]: !x.expanded[s] }, off: { ...x.off, [s]: false } })),
  toggleOff: (s) => set((x) => ({ off: { ...x.off, [s]: !x.off[s] } })),
  event: (s, type) => set((x) => ({ gameEvent: { ...x.gameEvent, [s]: { type, n: (x.gameEvent[s]?.n ?? 0) + 1 } } })),
  reset: () => set({ by: {}, expanded: {}, off: {}, gameEvent: {}, removed: {} }),
}));

/** Keeps the store and the sound engine following the engine. Returns the end of it. */
export function followGplus(engine: EngineAPI): () => void {
  const asked = new Set<string>();
  const whole = (session: string): void => {
    if (asked.has(session)) return;
    asked.add(session);
    void engine
      .gplusState(session)
      .then((v) => useGplus.getState().apply(v))
      .catch(() => undefined)
      .finally(() => asked.delete(session));
  };
  const offs = [
    engine.on('gplus.model', (v) => {
      if (!useGplus.getState().apply(v)) whole(v.session);
    }),
    engine.on('gplus.event', (e) => useGplus.getState().event(e.session, e.type)),
    engine.on('gplus.sound', (m) => getAudioEngine()?.handle(m)),
    engine.on('session-removed', (p) => useGplus.getState().apply({ session: p.id })),
  ];
  // a window that loads again
  void engine
    .listSessions()
    .then((ss) => ss.forEach((s) => whole(s.id)))
    .catch(() => undefined);
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const tell = (): void => void engine.gplusWindow(!!motion?.matches).catch(() => undefined);
  tell();
  motion?.addEventListener?.('change', tell);
  return () => {
    offs.forEach((f) => f());
    motion?.removeEventListener?.('change', tell);
  };
}

const say = (e: unknown): void => {
  const text = e instanceof Error ? e.message : String(e);
  useUi.getState().toast('warn', text.replace(/^gplus: /, ''));
};

/** One of the player's arrangement calls; a refusal is said. */
export function arrange(session: string, op: GplusOp): Promise<void> {
  const engine = useUi.getState().engine;
  return engine ? engine.gplusArrange(session, op).catch(say) : Promise.resolve();
}

/** The player's × (and the menu's Remove): the widget goes from this place and Undo is offered. */
export function removeWidget(session: string, id: string): Promise<void> {
  const model = useGplus.getState().by[session]?.model;
  const w = model?.widgets?.find((x) => x.id === id);
  if (!model || !w) return Promise.resolve();
  const index = model.widgets!.filter((x) => x.zone === w.zone).indexOf(w);
  const engine = useUi.getState().engine;
  if (!engine) return Promise.resolve();
  return engine
    .gplusArrange(session, { op: 'remove', id })
    .then(() => useGplus.getState().setRemoved(session, { w, index, place: placeKey(model) }))
    .catch(say);
}

/** Puts the removed widget back as it was. 'move' adds it, also one pinned from another place. */
export async function undoRemove(session: string): Promise<void> {
  const st = useGplus.getState();
  const r = st.removed[session];
  const model = st.by[session]?.model;
  if (!r || !model || r.place !== placeKey(model)) return;
  st.setRemoved(session);
  const { w } = r;
  const id = w.id;
  await arrange(session, { op: 'move', id, zone: w.zone, x: w.x, y: w.y, index: r.index });
  if (w.w || w.h) await arrange(session, { op: 'resize', id, w: w.w, h: w.h });
  if ((w.styles?.length ?? 0) > 1) await arrange(session, { op: 'style', id, value: w.style });
  await arrange(session, {
    op: 'options',
    id,
    collapsed: !!w.collapsed,
    titlebar: w.titlebar,
    textSize: w.textSize ?? 0,
    opacity: w.opacity ?? 0,
    tab: w.tab ?? '',
    window: !!w.window,
    locked: !!w.locked,
  });
  if (w.pinned) await arrange(session, { op: 'pin', id, on: true });
}

/** The player's Log Expand. It wins over a screen's script: lowering also lowers what it raised. */
export function toggleLog(session: string): void {
  const st = useGplus.getState();
  const raised = !!st.by[session]?.model.textport.expanded;
  if (raised) {
    if (st.expanded[session]) st.toggleExpand(session);
    void arrange(session, { op: 'raise', on: false });
  } else st.toggleExpand(session);
}

export const activate = (session: string, e: Parameters<EngineAPI['gplusActivate']>[1]): void => {
  void useUi.getState().engine?.gplusActivate(session, e).catch(say);
};
