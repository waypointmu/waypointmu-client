import type { ThemeLayout } from '../themes/schema';
// The player's arrangement of a world's widgets: a tree of client-owned snap regions beside the game
// text. Base-GMCP package windows and GMCP+ widgets are only ids here, so both are arranged alike.
import type { Look } from './WidgetMenu';

// Nothing a game or a package sends changes a region or a placement. Pure: no DOM, no store.

export interface Region {
  kind: 'region';
  id: string;
  name: string;
  /** the widgets in it, as tabs; also ones not offered at the moment, so they come back here */
  tabs: string[];
  active?: string;
  /** made by a Free-mode drop: it goes away when its last widget leaves */
  auto?: boolean;
}
export interface TextLeaf {
  kind: 'text';
}
export interface Split {
  kind: 'split';
  dir: 'row' | 'col';
  kids: TreeNode[];
  /** each kid's share of the split, summing to 1 */
  sizes: number[];
}
export type TreeNode = Region | TextLeaf | Split;
export type Leaf = Region | TextLeaf;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Arrangement {
  v: 1;
  mode: 'snap' | 'free';
  locked: boolean;
  root: TreeNode;
  /** floating widgets, as fractions of the space */
  floats: Record<string, Box>;
  closed: string[];
  collapsed: string[];
  /** where the input bar is: under the game text's column, or its own bar across the whole bottom */
  input: 'text' | 'full';
  /** how the player has each widget look: text size, opacity, title bar, lock */
  look?: Record<string, Look>;
  /** GMCP+ widgets whose placement from the old choices file has been taken over (migrate.ts) */
  migrated?: string[];
  /** regions kept drawn after a drop, empty or not: the ones that were drawn while the drag ran */
  kept?: string[];
  /** a region filling its column: alone in it, the others of the column hidden while it is so */
  fill?: string;
}

export function setLook(a: Arrangement, id: string, change: Look): Arrangement {
  const l: Look = { ...a.look?.[id], ...change };
  if (!l.text) delete l.text;
  if (!l.opacity) delete l.opacity;
  if (!l.locked) delete l.locked;
  if (!l.bare) delete l.bare;
  const look = { ...a.look };
  if (Object.keys(l).length) look[id] = l;
  else delete look[id];
  return { ...a, look };
}

function parseLooks(v: unknown): Record<string, Look> {
  const out: Record<string, Look> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, x] of Object.entries(v as Record<string, Record<string, unknown>>)) {
    if (!x || typeof x !== 'object') continue;
    const l: Look = {};
    if (typeof x.text === 'number' && x.text >= 6 && x.text <= 200) l.text = x.text;
    if (typeof x.opacity === 'number' && x.opacity > 0 && x.opacity < 1) l.opacity = x.opacity;
    if (x.locked === true) l.locked = true;
    if (x.bare === true) l.bare = true;
    if (Object.keys(l).length) out[k] = l;
  }
  return out;
}

export type Edge = 'left' | 'right' | 'top' | 'bottom';

export const TEXT = 'text';
export const leafKey = (l: Leaf): string => (l.kind === 'text' ? TEXT : l.id);

const region = (id: string, name: string): Region => ({ kind: 'region', id, name, tabs: [] });

/** Top, right and left are on to begin with; bottom is there to be turned on. An empty region takes no room. */
export function defaultRoot(): TreeNode {
  return {
    kind: 'split',
    dir: 'row',
    sizes: [0.2, 0.56, 0.24],
    kids: [
      region('left', 'Left'),
      { kind: 'split', dir: 'col', sizes: [0.22, 0.78], kids: [region('top', 'Top'), { kind: 'text' }] },
      {
        kind: 'split',
        dir: 'col',
        sizes: [1 / 3, 1 / 3, 1 / 3],
        kids: [region('right-top', 'Right top'), region('right-middle', 'Right middle'), region('right-bottom', 'Right bottom')],
      },
    ],
  };
}

export const EDGES: readonly Edge[] = ['top', 'right', 'left', 'bottom'];
const EDGE_NAMES: Record<Edge, string> = { top: 'Top', right: 'Right', left: 'Left', bottom: 'Bottom' };
export const edgeName = (e: Edge): string => EDGE_NAMES[e];

/** Which side's snap region this is, by its id (right-top is one of the right's); null for the player's own. */
export function regionEdge(id: string): Edge | null {
  return EDGES.find((e) => id === e || (e === 'right' && /^right-(top|middle|bottom)$/.test(id))) ?? null;
}

export function edgeOn(root: TreeNode, edge: Edge): boolean {
  return regions(root).some((r) => regionEdge(r.id) === edge);
}

/** Turns a side's snap regions on or off. Off, their widgets become tabs of a region that stays. */
export function setEdge(root: TreeNode, edge: Edge, on: boolean): TreeNode {
  if (on === edgeOn(root, edge)) return root;
  if (!on) return regions(root).reduce((t, r) => (regionEdge(r.id) === edge ? deleteRegion(t, r.id) : t), root);
  const add = region(edge, EDGE_NAMES[edge]);
  if (edge === 'top') return insertBeside(root, TEXT, 'top', add, 0.22);
  const dir = edge === 'bottom' ? 'col' : 'row';
  const s = edge === 'right' ? 0.24 : 0.2;
  return normalize(edge === 'left' ? { kind: 'split', dir, kids: [add, root], sizes: [s, 1 - s] } : { kind: 'split', dir, kids: [root, add], sizes: [1 - s, s] });
}

/** The order regions are filled and inherit in: the right's first, then left, top, the player's own, bottom. */
const rank = (r: Region): number => {
  const e = regionEdge(r.id);
  return e === 'right' ? 0 : e === 'left' ? 1 : e === 'top' ? 2 : e === 'bottom' ? 4 : 3;
};
const ranked = (n: TreeNode): Region[] => regions(n).sort((a, b) => rank(a) - rank(b));

let themeDefaults: ThemeLayout = {};

/** What the theme says a world starts with (themes/schema.ts ThemeLayout). Returns whether it changed. */
export function setLayoutDefaults(d: ThemeLayout | undefined): boolean {
  const next = d ?? {};
  if (JSON.stringify(next) === JSON.stringify(themeDefaults)) return false;
  themeDefaults = next;
  return true;
}

function themed(root: TreeNode): TreeNode {
  let out = root;
  for (const edge of EDGES) {
    const want = themeDefaults.regions?.[edge];
    if (want === undefined || want === null) continue;
    out = setEdge(out, edge, want !== false);
    if (typeof want !== 'number' || !Number.isFinite(want)) continue;
    const share = Math.min(0.6, Math.max(0.05, want));
    out = sized(out, edge, share);
  }
  return out;
}

/** Gives the child of a split that holds only that side's regions its share. */
function sized(n: TreeNode, edge: Edge, share: number): TreeNode {
  if (n.kind !== 'split') return n;
  const i = n.kids.findIndex((k) => k.kind !== 'text' && !leaves(k).some((l) => l.kind === 'text' || regionEdge(l.id) !== edge));
  if (i < 0 || n.kids.length < 2) return { ...n, kids: n.kids.map((k) => sized(k, edge, share)) };
  const total = n.sizes.reduce((a, b) => a + b, 0);
  const rest = total - n.sizes[i]!;
  if (rest <= 0) return n;
  return { ...n, sizes: n.sizes.map((s, j) => (j === i ? share : (s / rest) * (1 - share))) };
}

export function defaultArrangement(): Arrangement {
  return { v: 1, mode: 'snap', locked: false, root: themed(defaultRoot()), floats: {}, closed: [], collapsed: [], input: themeDefaults.input === 'full' ? 'full' : 'text' };
}

export function leaves(n: TreeNode): Leaf[] {
  return n.kind === 'split' ? n.kids.flatMap(leaves) : [n];
}
export function regions(n: TreeNode): Region[] {
  return leaves(n).filter((l): l is Region => l.kind === 'region');
}

function mapRegions(n: TreeNode, f: (r: Region) => Region): TreeNode {
  if (n.kind === 'split') return { ...n, kids: n.kids.map((k) => mapRegions(k, f)) };
  return n.kind === 'region' ? f(n) : n;
}

/** One-kid splits become their kid, a split inside one of the same direction joins it, shares sum to 1. */
export function normalize(n: TreeNode): TreeNode {
  if (n.kind !== 'split') return n;
  const kids: TreeNode[] = [];
  const sizes: number[] = [];
  n.kids.forEach((k, i) => {
    const c = normalize(k);
    const s = n.sizes[i] > 0 ? n.sizes[i] : 1 / n.kids.length;
    if (c.kind === 'split' && c.dir === n.dir) {
      c.kids.forEach((g, j) => {
        kids.push(g);
        sizes.push(s * c.sizes[j]);
      });
    } else {
      kids.push(c);
      sizes.push(s);
    }
  });
  if (kids.length === 1) return kids[0];
  const sum = sizes.reduce((a, b) => a + b, 0);
  return { kind: 'split', dir: n.dir, kids, sizes: sizes.map((s) => s / sum) };
}

/** The tree without the leaves `drop` names; null when nothing is left. */
function without(n: TreeNode, drop: (l: Leaf) => boolean): TreeNode | null {
  if (n.kind !== 'split') return drop(n) ? null : n;
  const kids: TreeNode[] = [];
  const sizes: number[] = [];
  n.kids.forEach((k, i) => {
    const c = without(k, drop);
    if (c) {
      kids.push(c);
      sizes.push(n.sizes[i]);
    }
  });
  if (kids.length === 0) return null;
  return normalize({ kind: 'split', dir: n.dir, kids, sizes });
}

function newId(root: TreeNode): string {
  const have = new Set(regions(root).map((r) => r.id));
  for (let i = 1; ; i++) if (!have.has(`region-${i}`)) return `region-${i}`;
}

function freshName(root: TreeNode): string {
  const have = new Set(regions(root).map((r) => r.name));
  for (let i = 1; ; i++) if (!have.has(`Region ${i}`)) return `Region ${i}`;
}

/** Puts `add` on one side of the leaf `target`, taking `share` of its room. */
function insertBeside(root: TreeNode, target: string, edge: Edge, add: TreeNode, share: number): TreeNode {
  const dir = edge === 'left' || edge === 'right' ? 'row' : 'col';
  const first = edge === 'left' || edge === 'top';
  const s = Math.min(0.85, Math.max(0.1, share));
  const walk = (n: TreeNode): TreeNode => {
    if (n.kind === 'split') return { ...n, kids: n.kids.map(walk) };
    if (leafKey(n) !== target) return n;
    return { kind: 'split', dir, kids: first ? [add, n] : [n, add], sizes: first ? [s, 1 - s] : [1 - s, s] };
  };
  return normalize(walk(root));
}

/** Takes a widget out of every region and float. An emptied Free-made region goes with it. */
function detach(a: Arrangement, id: string): Arrangement {
  let root = mapRegions(a.root, (r) => {
    if (!r.tabs.includes(id)) return r;
    const tabs = r.tabs.filter((t) => t !== id);
    return { ...r, tabs, active: r.active === id ? tabs[0] : r.active };
  });
  root = without(root, (l) => l.kind === 'region' && !!l.auto && l.tabs.length === 0) ?? { kind: 'text' };
  const floats = { ...a.floats };
  delete floats[id];
  return { ...a, root, floats, closed: a.closed.filter((c) => c !== id) };
}

/**
 * The empty regions that keep their room: ones kept by a drop that share a column or row with a region
 * holding a widget, so a widget dropped in the top third of a column stays a third. An empty region on
 * its own (the left, the top, the bottom with nothing in them) takes no room.
 */
export function heldOpen(a: Arrangement, has: (r: Region) => boolean): Set<string> {
  const out = new Set<string>();
  const walk = (n: TreeNode): void => {
    if (n.kind !== 'split') return;
    if (n.kids.some((k) => k.kind === 'region' && has(k))) {
      for (const k of n.kids) if (k.kind === 'region' && !has(k) && a.kept?.includes(k.id)) out.add(k.id);
    }
    n.kids.forEach(walk);
  };
  walk(a.root);
  return out;
}

/** After a drop the regions that were drawn are remembered (see heldOpen). A drop also ends a fill. */
export function keepDrawn(a: Arrangement): Arrangement {
  const next: Arrangement = { ...a, kept: regions(a.root).map((r) => r.id) };
  delete next.fill;
  return next;
}

/** A region can fill its column when the other regions of that column are all empty. */
function fillable(root: TreeNode, id: string): boolean {
  let ok = false;
  const walk = (n: TreeNode): void => {
    if (n.kind !== 'split') return;
    if (n.dir === 'col' && n.kids.some((k) => k.kind === 'region' && k.id === id)) {
      ok = n.kids.every((k) => (k.kind === 'region' && k.id === id) || (k.kind !== 'text' && leaves(k).every((l) => l.kind === 'region' && l.tabs.length === 0)));
    }
    n.kids.forEach(walk);
  };
  walk(root);
  return ok;
}

/** Double-click on a title bar: the region fills its column, or goes back to its drawn size. */
export function toggleFill(a: Arrangement, id: string): Arrangement {
  if (a.fill === id) {
    const next: Arrangement = { ...a };
    delete next.fill;
    return next;
  }
  return fillable(a.root, id) ? { ...a, fill: id } : a;
}

/** Every offered widget has a place: one nobody placed yet goes to the first empty region, else the emptiest. */
export function place(a: Arrangement, offered: readonly string[]): Arrangement {
  const placed = new Set([...regions(a.root).flatMap((r) => r.tabs), ...Object.keys(a.floats), ...a.closed]);
  const fresh = offered.filter((id) => !placed.has(id));
  if (fresh.length === 0) return a;
  const here = new Set(offered);
  let root = a.root;
  for (const id of fresh) {
    let rs = ranked(root);
    if (rs.length === 0) {
      root = insertBeside(root, TEXT, 'right', region('right-top', 'Right top'), 0.3);
      rs = ranked(root);
    }
    const load = (r: Region): number => r.tabs.filter((t) => here.has(t)).length;
    const to = rs.reduce((best, r) => (load(r) < load(best) ? r : best), rs[0]);
    root = mapRegions(root, (r) => (r.id === to.id ? { ...r, tabs: [...r.tabs, id], active: load(r) ? r.active : id } : r));
  }
  return { ...a, root };
}

/** Drops a widget into a region: alone if it is empty, else as the front tab. */
export function dropInto(a: Arrangement, id: string, regionId: string): Arrangement {
  const d = detach(a, id);
  if (!regions(d.root).some((r) => r.id === regionId)) return a;
  return { ...d, root: mapRegions(d.root, (r) => (r.id === regionId ? { ...r, tabs: [...r.tabs, id], active: id } : r)) };
}

/** A Free-mode drop: the widget gets a new region on that side of the leaf. */
export function dropBeside(a: Arrangement, id: string, target: string, edge: Edge): Arrangement {
  const d0 = detach({ ...a, root: mapRegions(a.root, (r) => (r.id === target ? { ...r, auto: false } : r)) }, id);
  if (!leaves(d0.root).some((l) => leafKey(l) === target)) return a;
  const add: Region = { kind: 'region', id: newId(a.root), name: freshName(a.root), tabs: [id], active: id, auto: true };
  let root = insertBeside(d0.root, target, edge, add, target === TEXT ? 0.28 : 0.5);
  if (target !== TEXT) {
    const was = regions(a.root).find((r) => r.id === target);
    if (was?.auto) {
      const stays = was.tabs.some((t) => t !== id);
      root = mapRegions(root, (r) => (r.id === target ? { ...r, auto: stays } : r));
    }
  }
  return { ...d0, root };
}

export function floatAt(a: Arrangement, id: string, box: Box): Arrangement {
  const d = detach(a, id);
  const w = Math.min(1, Math.max(0.08, box.w));
  const h = Math.min(1, Math.max(0.08, box.h));
  return { ...d, floats: { ...d.floats, [id]: { w, h, x: Math.min(1 - w, Math.max(0, box.x)), y: Math.min(1 - h, Math.max(0, box.y)) } } };
}

export function close(a: Arrangement, id: string): Arrangement {
  // its tab stays where it was, so reopening puts it back there
  const floats = { ...a.floats };
  delete floats[id];
  const root = mapRegions(a.root, (r) => (r.active === id ? { ...r, active: r.tabs.find((t) => t !== id && !a.closed.includes(t)) } : r));
  return { ...a, root, floats, closed: [...a.closed.filter((c) => c !== id), id] };
}

export function reopen(a: Arrangement, id: string): Arrangement {
  const root = mapRegions(a.root, (r) => (r.tabs.includes(id) ? { ...r, active: id } : r));
  return { ...a, root, closed: a.closed.filter((c) => c !== id) };
}

export function activate(a: Arrangement, id: string): Arrangement {
  return { ...a, root: mapRegions(a.root, (r) => (r.tabs.includes(id) ? { ...r, active: id } : r)) };
}

export function toggleCollapsed(a: Arrangement, id: string): Arrangement {
  return { ...a, collapsed: a.collapsed.includes(id) ? a.collapsed.filter((c) => c !== id) : [...a.collapsed, id] };
}

// ---- what the region editor does, on the tree alone

export function renameRegion(root: TreeNode, id: string, name: string): TreeNode {
  const n = name.trim().slice(0, 48);
  return n ? mapRegions(root, (r) => (r.id === id ? { ...r, name: n, auto: false } : r)) : root;
}

export function splitRegion(root: TreeNode, id: string, dir: 'row' | 'col'): TreeNode {
  const add: Region = { kind: 'region', id: newId(root), name: freshName(root), tabs: [] };
  return insertBeside(mapRegions(root, (r) => (r.id === id ? { ...r, auto: false } : r)), id, dir === 'row' ? 'right' : 'bottom', add, 0.5);
}

/** A new empty region on one side of a leaf. */
export function addRegion(root: TreeNode, target: string, edge: Edge, share: number): TreeNode {
  return insertBeside(root, target, edge, { kind: 'region', id: newId(root), name: freshName(root), tabs: [] }, share);
}

/** Deletes a region; its widgets become tabs of another, or unplaced when it was the last one. */
export function deleteRegion(root: TreeNode, id: string): TreeNode {
  const gone = regions(root).find((r) => r.id === id);
  if (!gone) return root;
  const rest = without(root, (l) => l.kind === 'region' && l.id === id) ?? { kind: 'text' as const };
  const heir = ranked(rest)[0];
  if (!heir || gone.tabs.length === 0) return rest;
  return mapRegions(rest, (r) => (r.id === heir.id ? { ...r, tabs: [...r.tabs, ...gone.tabs], active: r.active ?? gone.active } : r));
}

/** Moves a leaf (a region, or the game text) to one side of another. */
export function moveLeaf(root: TreeNode, key: string, target: string, edge: Edge): TreeNode {
  if (key === target) return root;
  const leaf = leaves(root).find((l) => leafKey(l) === key);
  if (!leaf) return root;
  const rest = without(root, (l) => leafKey(l) === key);
  if (!rest || !leaves(rest).some((l) => leafKey(l) === target)) return root;
  return insertBeside(rest, target, edge, leaf, 0.4);
}

/** Moves the boundary between kids `i` and `j` of the split at `path` by `delta` of the split. */
export function resizeSplit(root: TreeNode, path: readonly number[], i: number, j: number, delta: number): TreeNode {
  if (root.kind !== 'split') return root;
  if (path.length > 0) {
    const [h, ...rest] = path;
    return { ...root, kids: root.kids.map((k, n) => (n === h ? resizeSplit(k, rest, i, j, delta) : k)) };
  }
  const both = root.sizes[i] + root.sizes[j];
  const min = Math.min(0.05, both / 2);
  const a = Math.min(both - min, Math.max(min, root.sizes[i] + delta));
  const sizes = root.sizes.slice();
  sizes[i] = a;
  sizes[j] = both - a;
  return { ...root, sizes };
}

// ---- geometry

export interface Placed {
  leaf: Leaf;
  box: Box;
}
export interface Divider {
  path: number[];
  i: number;
  j: number;
  dir: 'row' | 'col';
  /** the line between the two */
  box: Box;
  /** pixels that one whole share of the split is */
  per: number;
}
export interface Solved {
  leaves: Placed[];
  dividers: Divider[];
  /** the input bar's place, at the bottom: nothing is laid out under it */
  input: Box;
}

const hasText = (n: TreeNode): boolean => (n.kind === 'split' ? n.kids.some(hasText) : n.kind === 'text');

/**
 * Where each leaf is in `space`. A region `shown` refuses takes no room; `fixed` gives one its height
 * in a column. The input bar takes `input.h` from the bottom: of the whole space, or of the game
 * text's column (the outermost part holding the text that is not split side by side), so that no
 * region is ever below it.
 */
export function solve(
  root: TreeNode,
  space: Box,
  shown: (r: Region) => boolean,
  fixed: (r: Region) => number | undefined = () => undefined,
  input: { h: number; full: boolean } = { h: 0, full: false },
  fill?: string,
): Solved {
  const ih = Math.min(input.h, space.h);
  const out: Solved = { leaves: [], dividers: [], input: { x: space.x, y: space.y + space.h - ih, w: space.w, h: ih } };
  const box = input.full ? { ...space, h: space.h - ih } : space;
  let inputDue = !input.full;
  const visible = (n: TreeNode): boolean => (n.kind === 'text' ? true : n.kind === 'region' ? shown(n) : n.kids.some(visible));
  const walk = (n: TreeNode, at0: Box, path: number[]): void => {
    let b = at0;
    // a row split with several parts showing hands the bar on to the part with the text
    if (inputDue && hasText(n) && !(n.kind === 'split' && n.dir === 'row')) {
      inputDue = false;
      out.input = { x: b.x, y: b.y + b.h - ih, w: b.w, h: ih };
      b = { ...b, h: Math.max(0, b.h - ih) };
    }
    if (n.kind !== 'split') {
      out.leaves.push({ leaf: n, box: b });
      return;
    }
    // a filled region is alone in its column: the others of that column give way to it
    const only = fill && n.dir === 'col' && n.kids.some((k) => k.kind === 'region' && k.id === fill) ? fill : undefined;
    const idx = n.kids.map((k, i) => [k, i] as const).filter(([k]) => visible(k) && (!only || (k.kind === 'region' && k.id === only)));
    if (idx.length === 0) return;
    const row = n.dir === 'row';
    const whole = row ? b.w : b.h;
    const fix = idx.map(([k]) => (!row && k.kind === 'region' ? fixed(k) : undefined));
    const taken = fix.reduce<number>((s, f) => s + (f ?? 0), 0);
    const flex = idx.reduce((s, [, i], x) => s + (fix[x] === undefined ? n.sizes[i] : 0), 0);
    const room = Math.max(0, whole - taken);
    let at = row ? b.x : b.y;
    idx.forEach(([k, i], x) => {
      const len = fix[x] ?? (flex > 0 ? (room * n.sizes[i]) / flex : 0);
      const a = Math.round(at);
      const z = Math.round(at + len);
      walk(k, row ? { x: a, y: b.y, w: z - a, h: b.h } : { x: b.x, y: a, w: b.w, h: z - a }, [...path, i]);
      at += len;
      const next = idx[x + 1];
      if (next && fix[x] === undefined && fix[x + 1] === undefined) {
        out.dividers.push({
          path,
          i,
          j: next[1],
          dir: n.dir,
          per: flex > 0 ? room / flex : whole,
          box: row ? { x: Math.round(at), y: b.y, w: 0, h: b.h } : { x: b.x, y: Math.round(at), w: b.w, h: 0 },
        });
      }
    });
  };
  walk(root, box, []);
  return out;
}

export type DropTarget =
  | { op: 'tab'; region: string; box: Box }
  | { op: 'split'; target: string; edge: Edge; box: Box }
  | { op: 'float' };

/** The side of `b` a point is nearest to, and how near as a fraction. */
export function nearestEdge(b: Box, x: number, y: number): { edge: Edge; d: number } {
  const all: { edge: Edge; d: number }[] = [
    { edge: 'left', d: (x - b.x) / b.w },
    { edge: 'right', d: (b.x + b.w - x) / b.w },
    { edge: 'top', d: (y - b.y) / b.h },
    { edge: 'bottom', d: (b.y + b.h - y) / b.h },
  ];
  return all.sort((p, q) => p.d - q.d)[0];
}

export function sideBox(b: Box, edge: Edge, share: number): Box {
  switch (edge) {
    case 'left':
      return { ...b, w: b.w * share };
    case 'right':
      return { ...b, x: b.x + b.w * (1 - share), w: b.w * share };
    case 'top':
      return { ...b, h: b.h * share };
    default:
      return { ...b, y: b.y + b.h * (1 - share), h: b.h * share };
  }
}

/**
 * Where a dragged widget lands at (x, y). Snap: in a region or nowhere (it floats). Free: the middle
 * of a region joins its tabs, a side of a region or of the game text splits there.
 */
export function dropAt(placed: readonly Placed[], mode: 'snap' | 'free', x: number, y: number): DropTarget {
  const hit = placed.find((p) => x >= p.box.x && x < p.box.x + p.box.w && y >= p.box.y && y < p.box.y + p.box.h);
  if (!hit) return { op: 'float' };
  const { leaf, box } = hit;
  if (mode === 'snap') return leaf.kind === 'region' ? { op: 'tab', region: leaf.id, box } : { op: 'float' };
  const { edge, d } = nearestEdge(box, x, y);
  if (leaf.kind === 'text') return d < 0.16 ? { op: 'split', target: TEXT, edge, box: sideBox(box, edge, 0.28) } : { op: 'float' };
  return d < 0.27 ? { op: 'split', target: leaf.id, edge, box: sideBox(box, edge, 0.5) } : { op: 'tab', region: leaf.id, box };
}

// ---- reading what was saved

function validNode(n: unknown, depth: number, seen: { text: number; ids: Set<string> }): n is TreeNode {
  if (!n || typeof n !== 'object' || depth > 12) return false;
  const o = n as Record<string, unknown>;
  if (o.kind === 'text') return ++seen.text === 1;
  if (o.kind === 'region') {
    if (typeof o.id !== 'string' || !o.id || o.id === TEXT || seen.ids.has(o.id) || typeof o.name !== 'string') return false;
    seen.ids.add(o.id);
    return Array.isArray(o.tabs) && o.tabs.every((t) => typeof t === 'string');
  }
  if (o.kind !== 'split' || (o.dir !== 'row' && o.dir !== 'col')) return false;
  if (!Array.isArray(o.kids) || !Array.isArray(o.sizes) || o.kids.length === 0 || o.kids.length !== o.sizes.length) return false;
  return o.sizes.every((s) => typeof s === 'number' && Number.isFinite(s) && s >= 0) && o.kids.every((k) => validNode(k, depth + 1, seen));
}

/** A saved arrangement, or the default for none or a damaged one. */
export function parse(text: string): Arrangement {
  const d = defaultArrangement();
  if (!text) return d;
  try {
    const o = JSON.parse(text) as Partial<Arrangement>;
    const seen = { text: 0, ids: new Set<string>() };
    if (o.v !== 1 || !validNode(o.root, 0, seen) || seen.text !== 1) return d;
    const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    const floats: Record<string, Box> = {};
    for (const [k, b] of Object.entries(o.floats ?? {})) {
      if (b && [b.x, b.y, b.w, b.h].every((n) => typeof n === 'number' && Number.isFinite(n))) floats[k] = { x: b.x, y: b.y, w: b.w, h: b.h };
    }
    return { v: 1, mode: o.mode === 'free' ? 'free' : 'snap', locked: !!o.locked, root: normalize(o.root), floats, closed: strings(o.closed), collapsed: strings(o.collapsed), input: o.input === 'full' ? 'full' : 'text', ...(Object.keys(parseLooks(o.look)).length ? { look: parseLooks(o.look) } : {}), ...(strings(o.migrated).length ? { migrated: strings(o.migrated) } : {}), ...(strings(o.kept).length ? { kept: strings(o.kept) } : {}), ...(typeof o.fill === 'string' && o.fill ? { fill: o.fill } : {}) };
  } catch {
    return d;
  }
}
