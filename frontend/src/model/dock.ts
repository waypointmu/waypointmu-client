// The dock layout's geometry in the WaypointMU Client (waypointmu docs/design/19 §1, §2.6-2.7, §4):
// the window manager places a world's panels in cells of the window (the GUI head); the window
// draws them in pixels as fractions of that grid. Side docks run the full height (decision 5), top
// and bottom docks sit between them, floats are free boxes over everything. These helpers are pure
// so the tests can check them without a DOM.
import type { Layout, Placement, Rect } from './types';

export type Edge = 'left' | 'right' | 'top' | 'bottom';
export const EDGES: readonly Edge[] = ['left', 'right', 'top', 'bottom'];

/** The grid the boxes are in: the frame when it has a size, else the head. */
export function grid(l: Layout): { w: number; h: number } {
  const f = l.arrange?.frame;
  if (f && f.W > 0 && f.H > 0) return { w: f.W, h: f.H };
  return { w: l.head?.w || 80, h: l.head?.h || 24 };
}

/** Where a placement is drawn: a dock edge or "float" (a window with no edge goes on the right). */
export function edgeOf(p: Placement): Edge | 'float' {
  if (p.surface === 'float') return 'float';
  const e = p.edge as Edge | undefined;
  return e && EDGES.includes(e) ? e : 'right';
}

/** An edge's depth as a fraction of the window (its deepest slot). */
export function edgeFrac(l: Layout, wins: Placement[], e: Edge): number {
  const g = grid(l);
  const side = e === 'left' || e === 'right';
  const cells = Math.max(0, ...wins.filter((p) => edgeOf(p) === e).map((p) => (side ? p.box.W : p.box.H)));
  return Math.min(0.9, Math.max(0.05, cells / (side ? g.w : g.h)));
}

/** A float's box as fractions of the window. */
export function floatFrac(l: Layout, p: Placement): Rect {
  const g = grid(l);
  return { X: p.box.X / g.w, Y: p.box.Y / g.h, W: p.box.W / g.w, H: p.box.H / g.h };
}

/** A fractional box as UserPlace's float argument ("x,y,w,h"), kept inside the window. */
export function fracArg(r: Rect): string {
  const w = Math.min(1, Math.max(0.05, r.W));
  const h = Math.min(1, Math.max(0.05, r.H));
  const x = Math.min(1 - w, Math.max(0, r.X));
  const y = Math.min(1 - h, Math.max(0, r.Y));
  return [x, y, w, h].map((n) => n.toFixed(4)).join(',');
}

/** Pixels across a dock edge to the window manager's cells. */
export function pxToCells(px: number, framePx: number, cells: number): number {
  if (framePx <= 0) return 0;
  return Math.round((px / framePx) * cells * 10) / 10;
}

/** The hint strip's text while an edge is dragged: "38 cols · 42%". */
export function sizeLabel(e: Edge, cells: number, frac: number): string {
  const side = e === 'left' || e === 'right';
  return `${Math.round(cells)} ${side ? 'cols' : 'rows'} · ${Math.round(frac * 100)}%`;
}

/** What a dragged title is dropped on: an edge, the centre (float), another panel's title (tab), or nothing. */
export type Drop = { op: 'dock'; edge: Edge } | { op: 'float' } | { op: 'tab'; window: string } | null;

export interface DropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The drop target under the pointer (19 §2.7): another panel's title bar first (join its tabs),
 * then a band along each edge (15% deep), then the centre (float); elsewhere nothing, which cancels.
 */
export function dropAt(
  frame: DropRect,
  x: number,
  y: number,
  titles: { window: string; rect: DropRect }[] = [],
): Drop {
  for (const t of titles) {
    const r = t.rect;
    if (x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height) return { op: 'tab', window: t.window };
  }
  const fx = (x - frame.left) / frame.width;
  const fy = (y - frame.top) / frame.height;
  if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return null;
  const band = 0.15;
  const near: [number, Edge][] = (
    [
      [fx, 'left'],
      [1 - fx, 'right'],
      [fy, 'top'],
      [1 - fy, 'bottom'],
    ] as [number, Edge][]
  ).filter(([d]) => d < band);
  if (near.length > 0) return { op: 'dock', edge: near.sort((a, b) => a[0] - b[0])[0][1] };
  if (fx > 0.3 && fx < 0.7 && fy > 0.3 && fy < 0.7) return { op: 'float' };
  return null;
}

/** A float's edges and corners while it is resized: which sides move. */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const HANDLES: readonly Handle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/** A fractional box after a move (handle undefined) or a resize by (dx, dy), as fractions. */
export function dragBox(r: Rect, dx: number, dy: number, handle?: Handle): Rect {
  if (!handle) return { X: r.X + dx, Y: r.Y + dy, W: r.W, H: r.H };
  let { X, Y, W, H } = r;
  const min = 0.05;
  if (handle.includes('e')) W = Math.max(min, W + dx);
  if (handle.includes('s')) H = Math.max(min, H + dy);
  if (handle.includes('w')) {
    const nw = Math.max(min, W - dx);
    X += W - nw;
    W = nw;
  }
  if (handle.includes('n')) {
    const nh = Math.max(min, H - dy);
    Y += H - nh;
    H = nh;
  }
  return { X, Y, W, H };
}

/** The panel ^X a goes to: the oldest request or urgent flag, else the oldest activity. */
export function oldestFlag<T extends { attention?: string; since?: number; state?: string }>(ps: T[]): T | undefined {
  const flagged = ps.filter((p) => !!p.attention || p.state === 'pending');
  const hi = (p: T): boolean => p.attention === 'request' || p.attention === 'urgent' || p.state === 'pending';
  return flagged.sort((a, b) => Number(hi(b)) - Number(hi(a)) || (a.since ?? 0) - (b.since ?? 0))[0];
}
