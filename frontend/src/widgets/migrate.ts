// Takes over, once per widget, where the player had a GMCP+ widget before the widgets had one
// container: the zone, size, tab, fold, text size, opacity, lock and title bar that the engine kept
// in the choices file. Afterwards the arrangement alone holds them. Pure.
import { addRegion, dropInto, edgeOn, floatAt, normalize, regionEdge, regions, setEdge, setLook, toggleCollapsed, type Arrangement, type Edge, type TreeNode } from './tree';

export interface SavedWidget {
  id: string;
  zone: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  tab?: string;
  collapsed?: boolean;
  titlebar?: boolean;
  textSize?: number;
  opacity?: number;
  locked?: boolean;
  saved?: boolean;
}

const offeredId = (id: string): string => `gp:${id}`;

/** Whether any of a world's GMCP+ widgets still has a saved placement to take over. */
export function toMigrate(a: Arrangement, widgets: readonly SavedWidget[]): boolean {
  return widgets.some((w) => w.saved && !a.migrated?.includes(offeredId(w.id)));
}

const holds = (n: TreeNode, id: string): boolean => (n.kind === 'split' ? n.kids.some((k) => holds(k, id)) : n.kind === 'region' && n.id === id);
const hasText = (n: TreeNode): boolean => (n.kind === 'split' ? n.kids.some(hasText) : n.kind === 'text');

/** Gives the dock that holds region `id` the share `frac` of the room it divides with the text. */
function dockShare(n: TreeNode, id: string, dir: 'row' | 'col', frac: number): TreeNode {
  if (n.kind !== 'split') return n;
  const i = n.kids.findIndex((k) => holds(k, id));
  if (i < 0) return n;
  const t = n.kids.findIndex(hasText);
  if (n.dir === dir && t >= 0 && t !== i) {
    const f = Math.min(0.6, Math.max(0.08, frac));
    const sizes = n.sizes.slice();
    sizes[i] = (f / (1 - f)) * sizes[t];
    return normalize({ ...n, sizes });
  }
  return { ...n, kids: n.kids.map((k, j) => (j === i ? dockShare(k, id, dir, frac) : k)) };
}

export function migrate(a: Arrangement, widgets: readonly SavedWidget[], space: { w: number; h: number }): Arrangement {
  const done = new Set(a.migrated ?? []);
  const placed = new Set([...regions(a.root).flatMap((r) => r.tabs), ...Object.keys(a.floats), ...a.closed]);
  let out = a;
  const groups = new Map<string, string>();
  const used = new Set<string>();
  for (const w of widgets) {
    const id = offeredId(w.id);
    if (!w.saved || done.has(id)) continue;
    done.add(id);
    // arranged in the container already: that is newer than the choices file
    if (placed.has(id)) continue;
    if (w.zone === 'float') {
      out = floatAt(out, id, { x: (w.x ?? 0) / space.w, y: (w.y ?? 0) / space.h, w: (w.w || 264) / space.w, h: (w.h || 240) / space.h });
    } else {
      const edge: Edge = w.zone === 'left' || w.zone === 'top' || w.zone === 'bottom' ? w.zone : 'right';
      const key = w.tab ? `${edge}\n${w.tab}` : '';
      let region = key ? groups.get(key) : undefined;
      if (!region) {
        if (!edgeOn(out.root, edge)) out = { ...out, root: setEdge(out.root, edge, true) };
        const side = regions(out.root).filter((r) => regionEdge(r.id) === edge);
        region = side.find((r) => !used.has(r.id) && r.tabs.length === 0)?.id;
        if (!region) {
          // one more cell along that edge, after the last
          const last = side[side.length - 1];
          const before = new Set(regions(out.root).map((r) => r.id));
          out = { ...out, root: addRegion(out.root, last.id, edge === 'left' || edge === 'right' ? 'bottom' : 'right', 0.5) };
          region = regions(out.root).find((r) => !before.has(r.id))!.id;
        }
        const across = edge === 'left' || edge === 'right';
        const px = across ? w.w : w.h;
        if (px && !side.some((r) => used.has(r.id))) out = { ...out, root: dockShare(out.root, region, across ? 'row' : 'col', px / (across ? space.w : space.h)) };
        used.add(region);
        if (key) groups.set(key, region);
      }
      out = dropInto(out, id, region);
    }
    if (w.collapsed && !out.collapsed.includes(id)) out = toggleCollapsed(out, id);
    const look = { text: w.textSize, opacity: w.opacity && w.opacity < 1 ? w.opacity : 0, locked: w.locked, bare: w.titlebar === false };
    if (look.text || look.opacity || look.locked || look.bare) out = setLook(out, id, look);
  }
  return { ...out, migrated: [...done] };
}
