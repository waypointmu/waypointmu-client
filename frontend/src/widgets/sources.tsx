// What a world offers the widget container: the docked windows of its packages (base GMCP) and its
// GMCP+ widgets, as one list. Only here do the two differ. Where a game or a package asked for
// them to be is not read: placement is the player's.
import { useMemo, type ReactNode } from 'react';
import { useModel, treeById } from '../model/store';
import type { Layout, Placement } from '../model/types';
import type { PanelView } from '../api/types';
import { edgeOf } from '../model/dock';
import { attentionMark, modelWindows } from '../model/ModelWindows';
import { ServerWidgetBody, WidgetBody } from './WidgetBody';
import { arrange, isHidden, removeWidget, useGplus } from '../gplus/store';
import type { SourceActions } from './WidgetMenu';
import { useUserWidgets } from './userWidgets';
import { popOutPanel } from '../devtools/winnav';
import '../../packages/model-view/src/model.css';
import '../model/model.css';
import '../../packages/model-view/src/gplus/gplus.css';
import '../gplus/gplus.css';
import './userWidgets.css';

export interface OfferedWidget {
  /** unique in the world, and the same next session: what the arrangement holds */
  id: string;
  title: string;
  mark?: ReactNode;
  popOut?: () => void;
  /** what only its source can do for it, for the widget's menu */
  actions?: SourceActions;
  content: ReactNode;
}

/** Whether a package's window goes in the container: a docked, titled, movable one. A float, a
 * locked adjustable or a chromeless strip stays where the window manager has it. */
export function containable(p: Placement, panels: readonly PanelView[] | undefined): boolean {
  if (edgeOf(p) === 'float') return false;
  const v = panels?.find((x) => x.window === p.window);
  return !v?.fixed && (!v?.chrome || v.chrome === 'title');
}

export function containedWindows(layout: Layout | undefined, panels: readonly PanelView[] | undefined): Placement[] {
  return modelWindows(layout).filter((p) => containable(p, panels));
}

export function useOfferedWidgets(session: string): OfferedWidget[] {
  const layout = useModel((s) => s.layouts[session]);
  const trees = useModel((s) => s.trees);
  const panels = useModel((s) => s.panels[session]);
  const popped = useModel((s) => s.popped);
  const model = useGplus((s) => s.by[session]?.model);
  const hidden = useGplus((s) => isHidden(s, session));
  const mine = useUserWidgets((s) => s.by[session]?.widgets);
  return useMemo(() => {
    const out: OfferedWidget[] = [];
    const seen = new Set<string>();
    for (const p of containedWindows(layout, panels)) {
      if (!layout || seen.has(p.window)) continue;
      // the window manager's own tab groups come apart here: tabs are the player's
      for (const win of p.tabs?.length ? p.tabs : [p.window]) {
        if (seen.has(win) || popped.includes(`${session}\u0000${win}`)) continue;
        const tid = layout.trees?.[win] ?? '';
        const t = treeById(trees, tid);
        if (!t?.root) continue;
        seen.add(win);
        const title = layout.titles?.[win] || t.surface.title || win;
        const m = attentionMark(panels?.find((v) => v.window === win));
        out.push({
          id: `win:${win}`,
          title,
          mark: m && (
            <span className={`mw-attn ${m.cls}`} title={m.label} aria-label={m.label}>
              {m.mark}
            </span>
          ),
          popOut: () => popOutPanel(session, win, title),
          content: <WidgetBody source={{ from: 'package', session, window: win, tree: tid, root: t.root, theme: layout.theme, state: layout.state }} />,
        });
      }
    }
    if (model && model.presentation !== 'text' && !hidden) {
      for (const w of model.widgets ?? []) {
        if (w.window) continue;
        out.push({
          id: `gp:${w.id}`,
          title: w.name || w.id,
          mark: w.pinned && (
            <span className="ws-pin" role="img" aria-label="Kept at every place" title="Kept at every place">
              ●
            </span>
          ),
          actions: {
            styles: w.styles ?? undefined,
            style: w.style,
            setStyle: (id) => void arrange(session, { op: 'style', id: w.id, value: id }),
            pinned: !!w.pinned,
            setPinned: (on) => void arrange(session, { op: 'pin', id: w.id, on }),
            remove: () => void removeWidget(session, w.id),
          },
          popOut: () => void arrange(session, { op: 'options', id: w.id, window: true }),
          content: <ServerWidgetBody session={session} widget={w} />,
        });
      }
    }
    // a widget that is on and has not been sent its data yet still has its window, saying so
    for (const u of mine ?? []) {
      const id = u.expect?.[0] ? `win:${u.expect[0]}` : '';
      if (!id || !u.enabled || seen.has(id.slice(4)) || out.some((w) => w.id === id) || popped.includes(`${session}\u0000${id.slice(4)}`)) continue;
      out.push({
        id,
        title: u.name || u.id,
        content: (
          <p className="uw-waiting" role="status">
            Waiting for data…
          </p>
        ),
      });
    }
    return out;
  }, [session, layout, trees, panels, popped, model, hidden, mine]);
}
