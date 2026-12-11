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

/** The text's size the player chose. Large unless they say otherwise: this is a text game. */
export const textSize = (s: Settings): 'compact' | 'balanced' | 'large' => s.gplusTextSize || 'large';

const STACKED = { compact: 0.35, balanced: 0.45, large: 0.55 };
const BESIDE = { compact: 0.4, balanced: 0.5, large: 0.62 };

/** Whether the player said where the text goes: then no package places it. */
export const playerPlaces = (s: Settings): boolean => !!s.gplusTextSide && s.gplusTextSide !== 'auto';

const columns = (s: Settings): number => Math.max(60, Math.min(120, s.gplusTextCols || 80));

/** Beside a screen when the window is 120 cells wide, else under it. width is the area's in pixels, cell one character's. */
export function textPlacement(s: Settings, width: number, cell: number, hint?: string): TextPlacement {
  const asked = s.gplusTextSide && s.gplusTextSide !== 'auto' ? s.gplusTextSide : hint;
  const side: Side =
    asked === 'left' || asked === 'right' || asked === 'stacked' ? asked : width >= 120 * cell ? 'left' : 'stacked';
  const size = textSize(s);
  return { side, share: side === 'stacked' ? STACKED[size] : BESIDE[size], maxCols: columns(s) };
}

/**
 * The least the game text (output with its input line) may be, whatever a screen or a dock wants:
 * the player's share of the height, and never less than eight lines over the input line they sized;
 * across, sixty columns or the player's share. input is the input area's height in pixels.
 */
export function textMinimum(s: Settings, area: { w: number; h: number }, input: number, lineHeight: number, cell: number): { w: number; h: number } {
  const size = textSize(s);
  const h = Math.max(Math.round(STACKED[size] * area.h), input + 8 * lineHeight + 16);
  const w = Math.min(60 * cell + 24, Math.round(BESIDE[size] * area.w));
  // a window too small for that gives the text all it can
  return { w: Math.min(w, area.w), h: Math.min(h, Math.max(0, area.h - 40)) };
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A screen's textport smaller than this cannot hold a text game: the client places the text. */
export const tooSmall = (w: number, h: number): boolean => w < 300 || h < 80;

/**
 * The game text where the screen put its textport (SPEC.3 3.2.13 rule 3). It is that rectangle,
 * and grows upwards from it only for what the player (or the screen's own raise) asks: an input line
 * needing the room, a text size the player chose, or the raised state. top is as high as it may go.
 */
export function inTextport(port: Box, s: Settings, room: number, input: number, lineHeight: number, raised: boolean, top: number, width = 0): Box {
  const need = Math.max(
    input + 4 * lineHeight,
    s.gplusTextSize ? Math.round(STACKED[s.gplusTextSize] * room) : 0,
    raised ? Math.round(0.72 * room) : 0,
  );
  // text that already stands tall at one side is raised across the screen instead
  if (raised && need <= port.h && width > 0 && port.w < 0.7 * width) {
    const w = Math.round(0.7 * width);
    return { ...port, x: port.x + port.w / 2 < width / 2 ? port.x : port.x + port.w - w, w };
  }
  if (need <= port.h) return port;
  const bottom = port.y + port.h;
  const y = Math.max(top, bottom - need);
  return { x: port.x, y, w: port.w, h: bottom - y };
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
export function dockSize(list: GpWidget[][], zone: GpZone, room: number, spare = Infinity): number {
  if (list.length === 0) return 0;
  const side = zone === 'left' || zone === 'right';
  const all = list.flat();
  if (!side && all.every((w) => w.collapsed)) return Math.min(30, spare);
  const want = Math.max(0, ...all.map((w) => (side ? w.w : w.h) ?? 0)) || (side ? 264 : 176);
  // spare is what the game text leaves: a dock never takes more
  return Math.max(0, Math.min(want, Math.max(120, Math.floor(room * (side ? 0.32 : 0.34))), Math.floor(spare)));
}
