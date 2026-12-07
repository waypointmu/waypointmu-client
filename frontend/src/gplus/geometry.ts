// Where things go: the player's text beside or under a screen, and where a dragged widget lands.
// Pure, so the tests can check it without a DOM.
import type { GpWidget, GpZone } from '../../packages/model-view/src/gplus';
import type { Settings } from '../api/types';

export const GRID = 8;
export const snap = (v: number): number => Math.max(0, Math.round(v / GRID) * GRID);

export type Side = 'left' | 'right' | 'stacked';

export interface TextPlacement {
  side: Side;
  /** the text's share of the width (beside) or height (stacked) */
  share: number;
  /** beside: no wider than this many columns */
  maxCols: number;
}

/** Whether the player said where or how big the text is: then it wins over a package's screen. */
export const playerPlaces = (s: Settings): boolean =>
  (!!s.gplusTextSide && s.gplusTextSide !== 'auto') || (!!s.gplusTextSize && s.gplusTextSize !== 'balanced');

/** SPEC.3 3.2.13 rule 3. width is the area's in pixels, cell one character's. */
export function textPlacement(s: Settings, width: number, cell: number, hint?: string): TextPlacement {
  const asked = s.gplusTextSide && s.gplusTextSide !== 'auto' ? s.gplusTextSide : hint;
  const side: Side =
    asked === 'left' || asked === 'right' || asked === 'stacked' ? asked : width >= 120 * cell ? 'left' : 'stacked';
  const size = s.gplusTextSize || 'balanced';
  const stacked = { compact: 0.25, balanced: 0.35, large: 0.5 }[size];
  const beside = { compact: 0.38, balanced: 0.5, large: 0.62 }[size];
  const cols = s.gplusTextCols || 80;
  return { side, share: side === 'stacked' ? stacked : beside, maxCols: Math.max(60, Math.min(120, cols)) };
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The zone a pointer over the area means: an edge when near it, else floating. */
export function zoneAt(area: Box, x: number, y: number, edge = 90): GpZone {
  const ex = Math.min(edge, area.w / 5);
  const ey = Math.min(edge, area.h / 5);
  const d: [GpZone, number][] = [
    ['left', (x - area.x) / ex],
    ['right', (area.x + area.w - x) / ex],
    ['top', (y - area.y) / ey],
    ['bottom', (area.y + area.h - y) / ey],
  ];
  d.sort((a, b) => a[1] - b[1]);
  return d[0]![1] < 1 ? d[0]![0] : 'float';
}

/** The place among a zone's widgets a pointer means, from their middles. */
export function indexAt(middles: number[], at: number): number {
  const i = middles.findIndex((m) => at < m);
  return i < 0 ? middles.length : i;
}

/** The widgets of a zone, tab groups together, in arrangement order. */
export function groups(widgets: GpWidget[], zone: GpZone): GpWidget[][] {
  const out: GpWidget[][] = [];
  const tabs = new Map<string, GpWidget[]>();
  for (const w of widgets) {
    if (w.zone !== zone || w.window) continue;
    if (!w.tab) {
      out.push([w]);
      continue;
    }
    const g = tabs.get(w.tab);
    if (g) g.push(w);
    else {
      const first = [w];
      tabs.set(w.tab, first);
      out.push(first);
    }
  }
  return out;
}

/** A dock's thickness: the widest (tallest) of its widgets, within a share of the area. */
export function dockSize(list: GpWidget[][], zone: GpZone, room: number): number {
  if (list.length === 0) return 0;
  const side = zone === 'left' || zone === 'right';
  const all = list.flat();
  if (!side && all.every((w) => w.collapsed)) return 30;
  const want = Math.max(0, ...all.map((w) => (side ? w.w : w.h) ?? 0)) || (side ? 264 : 176);
  return Math.min(want, Math.max(120, Math.floor(room * (side ? 0.32 : 0.34))));
}
