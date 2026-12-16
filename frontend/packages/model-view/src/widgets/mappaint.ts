// The painters of the mapview's cell views (plain, tiles, rpg) and the overlays every view shares:
// the route, the current room, markers with name plates and health bars, line of sight and weather.
// Ground and walls of the tiled views are baked once into chunks at the pack's own resolution and
// blitted; everything that moves is drawn per frame.
import {
  at,
  edgesIn,
  hash,
  materialAt,
  noise,
  reach,
  CLOSED,
  DOOR,
  DX,
  DY,
  INDOOR,
  LOCKED,
  OPEN,
  WALL,
  type Cell,
  type Grid,
  type Material,
} from './mapcells';
import { COLOURS, type Pack, type Sprite, type Texture } from './mappack';
import type { Marker } from './mapscene';

type G = CanvasRenderingContext2D;

export interface Colours {
  bg: string;
  panel: string;
  border: string;
  text: string;
  accent: string;
  warn: string;
  danger: string;
  ok: string;
}

export interface View {
  w: number;
  h: number;
  dpr: number;
  /** Pixels to a cell. */
  k: number;
  /** The screen position of a cell coordinate (a cell's centre is its integer position). */
  px: (x: number) => number;
  py: (y: number) => number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A computed CSS colour as [r, g, b]. */
export function parts(c: string): [number, number, number] {
  if (c[0] === '#') {
    const n = parseInt(c.length === 4 ? c.replace(/[0-9a-f]/gi, '$&$&').slice(1) : c.slice(1, 7), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = c.match(/[\d.]+/g);
  if (!m || m.length < 3) return [128, 128, 128];
  const k = c.startsWith('color(') ? 255 : 1;
  return [Number(m[0]) * k, Number(m[1]) * k, Number(m[2]) * k];
}
const rgba = (c: [number, number, number], a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const mix = (
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const luminance = (c: [number, number, number]) => (c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11) / 255;

/** What lies outside the rooms: the theme's background, pushed away from the cells. */
export const voidColour = (th: Colours) => {
  const bg = parts(th.bg);
  return rgba(mix(bg, [0, 0, 0], luminance(bg) < 0.5 ? 0.35 : 0.1), 1);
};

/** Fills every cell edge to edge, snapped to device pixels so that joined cells have no seam. */
function eachCell(
  grid: Grid,
  v: View,
  fn: (c: Cell, x: number, y: number, w: number, h: number) => void,
): void {
  const snap = (n: number) => Math.round(n * v.dpr) / v.dpr;
  const one = (c: Cell) => {
    const x = snap(v.px(c.x - 0.5));
    const y = snap(v.py(c.y - 0.5));
    fn(c, x, y, snap(v.px(c.x + 0.5)) - x, snap(v.py(c.y + 0.5)) - y);
  };
  if ((v.x1 - v.x0 + 1) * (v.y1 - v.y0 + 1) > grid.cells.size) {
    for (const c of grid.cells.values()) if (c.x >= v.x0 && c.x <= v.x1 && c.y >= v.y0 && c.y <= v.y1) one(c);
  } else
    for (let y = v.y0; y <= v.y1; y++)
      for (let x = v.x0; x <= v.x1; x++) {
        const c = grid.cells.get(at(x, y));
        if (c) one(c);
      }
}

export function paintPlain(g: G, grid: Grid, v: View, th: Colours): void {
  g.fillStyle = voidColour(th);
  g.fillRect(0, 0, v.w, v.h);
  const bg = parts(th.bg);
  const fills = new Map<Material, string>();
  const fill = (m: Material) => {
    let f = fills.get(m);
    if (!f) fills.set(m, (f = rgba(mix(parts(COLOURS[m]), bg, 0.14), 1)));
    return f;
  };
  eachCell(grid, v, (c, x, y, w, h) => {
    g.fillStyle = c.room.slots.fill ? String(c.room.slots.fill) : fill(c.mat);
    g.fillRect(x, y, w, h);
  });
  if (v.k >= 22) {
    // a soft shade inside each wall gives the cells depth
    const d = v.k * 0.16;
    g.fillStyle = 'rgba(0,0,0,0.10)';
    eachCell(grid, v, (c, x, y, w, h) => {
      if (c.sides[0] === WALL) g.fillRect(x, y, w, d);
      if (c.sides[3] === WALL) g.fillRect(x, y, d, h);
      g.fillStyle = 'rgba(0,0,0,0.055)';
      if (c.sides[2] === WALL) g.fillRect(x, y + h - d * 0.7, w, d * 0.7);
      if (c.sides[1] === WALL) g.fillRect(x + w - d * 0.7, y, d * 0.7, h);
      g.fillStyle = 'rgba(0,0,0,0.10)';
    });
  }
  joins(g, grid, v, th);
  corridorLines(g, grid, v, th);
  if (v.k < 5) return;
  const text = parts(th.text);
  const wall = luminance(bg) < 0.5 ? mix(text, [255, 255, 255], 0.35) : mix(text, bg, 0.15);
  const lw = Math.min(4, Math.max(1, v.k / 15));
  const edges = edgesIn(grid, v.x0, v.y0, v.x1, v.y1);
  g.strokeStyle = rgba(wall, 0.92);
  g.lineWidth = lw;
  g.lineCap = 'square';
  g.beginPath();
  for (const e of edges) {
    const x = v.px(e.x - 0.5);
    const y = v.py(e.y - 0.5);
    const line = (a: number, b: number) => {
      if (e.axis === 0) {
        g.moveTo(x + a * v.k, y);
        g.lineTo(x + b * v.k, y);
      } else {
        g.moveTo(x, y + a * v.k);
        g.lineTo(x, y + b * v.k);
      }
    };
    if (e.state === WALL) line(0, 1);
    else {
      line(0, 0.24);
      line(0.76, 1);
    }
  }
  g.stroke();
  for (const e of edges) {
    if (e.state === WALL) continue;
    door(g, v, th, e.x, e.y, e.axis, e.state, lw);
  }
}

function door(
  g: G,
  v: View,
  th: Colours,
  ex: number,
  ey: number,
  axis: 0 | 1,
  state: number,
  lw: number,
): void {
  if (state === DOOR) return; // open: the jambs alone
  const x = v.px(ex - 0.5);
  const y = v.py(ey - 0.5);
  const t = lw * 1.7;
  const a = 0.26 * v.k;
  const len = 0.48 * v.k;
  const c = parts(state === LOCKED ? th.danger : th.warn);
  const box = (grow: number) => {
    g.beginPath();
    if (axis === 0) g.roundRect(x + a - grow, y - t / 2 - grow, len + 2 * grow, t + 2 * grow, t);
    else g.roundRect(x - t / 2 - grow, y + a - grow, t + 2 * grow, len + 2 * grow, t);
    g.fill();
  };
  g.fillStyle = rgba(c, 0.22);
  box(t * 0.8);
  g.fillStyle = rgba(c, 1);
  box(0);
  if (state === LOCKED && v.k >= 20) {
    // locked is told by shape too: a keeper across the bar
    const r = t * 1.05;
    const cx = axis === 0 ? x + v.k / 2 : x;
    const cy = axis === 0 ? y : y + v.k / 2;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fillStyle = rgba(c, 1);
    g.fill();
    g.beginPath();
    g.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
    g.fillStyle = 'rgba(10,8,12,0.85)';
    g.fill();
  }
}

function joins(g: G, grid: Grid, v: View, th: Colours): void {
  if (!grid.joins.length || v.k < 8) return;
  g.save();
  g.strokeStyle = rgba(parts(th.text), 0.45);
  g.lineWidth = Math.max(1, v.k * 0.05);
  g.setLineDash([v.k * 0.12, v.k * 0.1]);
  g.beginPath();
  for (const j of grid.joins) {
    if (
      Math.max(j.x1, j.x2) < v.x0 ||
      Math.min(j.x1, j.x2) > v.x1 ||
      Math.max(j.y1, j.y2) < v.y0 ||
      Math.min(j.y1, j.y2) > v.y1
    )
      continue;
    g.moveTo(v.px(j.x1), v.py(j.y1));
    g.lineTo(v.px(j.x2), v.py(j.y2));
  }
  g.stroke();
  g.restore();
}

const inView = (j: { x1: number; y1: number; x2: number; y2: number }, v: View) =>
  !(
    Math.max(j.x1, j.x2) < v.x0 ||
    Math.min(j.x1, j.x2) > v.x1 ||
    Math.max(j.y1, j.y2) < v.y0 ||
    Math.min(j.y1, j.y2) > v.y1
  );

/** A long way between two rooms, in the plain and nodes views: one solid line. */
function corridorLines(g: G, grid: Grid, v: View, th: Colours): void {
  if (!grid.corridors.length) return;
  g.save();
  g.strokeStyle = rgba(mix(parts(th.bg), parts(th.text), 0.55), 1);
  g.lineWidth = Math.max(1, v.k * 0.11);
  g.lineCap = 'butt';
  g.beginPath();
  for (const j of grid.corridors) {
    if (!inView(j, v)) continue;
    g.moveTo(v.px(j.x1), v.py(j.y1));
    g.lineTo(v.px(j.x2), v.py(j.y2));
  }
  g.stroke();
  g.restore();
}

/** A long way between two rooms, in the tiled views: a passage with a floor and two walls, from room to room. */
function corridorBands(g: G, grid: Grid, pack: Pack, v: View): void {
  if (!grid.corridors.length) return;
  const scale = v.k / pack.cell;
  const patterns = new Map<Material, CanvasPattern | string>();
  const fillOf = (m: Material) => {
    let f = patterns.get(m);
    if (f) return f;
    f = COLOURS[m];
    const t = pack.tex[m];
    if (t) {
      const c = document.createElement('canvas');
      c.width = t.w;
      c.height = t.h;
      const cg = c.getContext('2d');
      if (cg) {
        const img = cg.createImageData(t.w, t.h);
        new Uint32Array(img.data.buffer).set(t.px);
        cg.putImageData(img, 0, 0);
        const p = g.createPattern(c, 'repeat');
        if (p) {
          p.setTransform?.(new DOMMatrix([scale, 0, 0, scale, v.px(-0.5), v.py(-0.5)]));
          f = p;
        }
      }
    }
    patterns.set(m, f);
    return f;
  };
  const half = 0.23 * v.k;
  const wall = Math.max(1.5, v.k * 0.055);
  g.save();
  for (const j of grid.corridors) {
    if (!inView(j, v)) continue;
    const dx = j.x2 - j.x1;
    const dy = j.y2 - j.y1;
    // from just inside one room's edge to just inside the other's
    const cut = 0.5 / Math.max(Math.abs(dx), Math.abs(dy));
    const ax = v.px(j.x1 + dx * cut);
    const ay = v.py(j.y1 + dy * cut);
    const bx = v.px(j.x2 - dx * cut);
    const by = v.py(j.y2 - dy * cut);
    const len = Math.hypot(bx - ax, by - ay);
    const nx = (-(by - ay) / len) * half;
    const ny = ((bx - ax) / len) * half;
    g.beginPath();
    g.moveTo(ax + nx, ay + ny);
    g.lineTo(bx + nx, by + ny);
    g.lineTo(bx - nx, by - ny);
    g.lineTo(ax - nx, ay - ny);
    g.closePath();
    const from = grid.cells.get(at(j.x1, j.y1));
    g.fillStyle = fillOf(from?.mat ?? 'floor');
    g.fill();
    g.fillStyle = 'rgba(5,6,16,0.22)';
    g.fill();
    g.strokeStyle = 'rgba(5,6,16,0.55)';
    g.lineWidth = wall + 2;
    g.beginPath();
    g.moveTo(ax + nx, ay + ny);
    g.lineTo(bx + nx, by + ny);
    g.moveTo(ax - nx, ay - ny);
    g.lineTo(bx - nx, by - ny);
    g.stroke();
    g.strokeStyle = '#8d929e';
    g.lineWidth = wall;
    g.stroke();
  }
  g.restore();
}

/**
 * Exits with no known direction, in every view: a dotted line that bows, so that it does not read as a way north
 * or east, and the exit's name on it.
 */
export function paintNamed(g: G, grid: Grid, v: View, th: Colours): void {
  if (!grid.named.length || v.k < 8) return;
  const ink = parts(th.text);
  const bg = parts(th.bg);
  g.save();
  const size = Math.round(Math.min(12, Math.max(9, v.k * 0.19)));
  g.font = `600 ${size}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const j of grid.named) {
    if (!inView(j, v)) continue;
    const ax = v.px(j.x1);
    const ay = v.py(j.y1);
    const bx = v.px(j.x2);
    const by = v.py(j.y2);
    const len = Math.hypot(bx - ax, by - ay);
    if (!len) continue;
    const bow = Math.min(v.k * 0.7, len * 0.22);
    const cx = (ax + bx) / 2 - ((by - ay) / len) * bow * 2;
    const cy = (ay + by) / 2 + ((bx - ax) / len) * bow * 2;
    // the ends stop at the rooms' edges
    const trim = Math.min(0.3, (v.k * 0.5) / len);
    const point = (t: number): [number, number] => [
      (1 - t) ** 2 * ax + 2 * (1 - t) * t * cx + t * t * bx,
      (1 - t) ** 2 * ay + 2 * (1 - t) * t * cy + t * t * by,
    ];
    g.beginPath();
    for (let i = 0; i <= 24; i++) {
      const [x, y] = point(trim + ((1 - 2 * trim) * i) / 24);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.lineCap = 'round';
    g.setLineDash([]);
    g.strokeStyle = rgba(bg, 0.6);
    g.lineWidth = Math.max(3, v.k * 0.11);
    g.stroke();
    g.setLineDash([0.01, Math.max(4, v.k * 0.13)]);
    g.strokeStyle = rgba(ink, 0.95);
    g.lineWidth = Math.max(2, v.k * 0.055);
    g.stroke();
    if (!j.label || v.k < 22) continue;
    const name = j.label.length > 28 ? `${j.label.slice(0, 27)}…` : j.label;
    const [mx, my] = point(0.5);
    const w = g.measureText(name).width + size;
    const h = size + 6;
    g.setLineDash([]);
    g.beginPath();
    g.roundRect(mx - w / 2, my - h / 2, w, h, h / 2);
    g.fillStyle = rgba(bg, 0.9);
    g.fill();
    g.strokeStyle = rgba(ink, 0.4);
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = th.text;
    g.fillText(name, mx, my + 0.5);
  }
  g.restore();
}

const CHUNK = 8;

interface Chunk {
  ground: HTMLCanvasElement;
  walls: HTMLCanvasElement;
  water: boolean;
}

/** The baked ground and walls of one floor in one pack and theme. */
export class TileLayer {
  private chunks = new Map<string, Chunk | null>();
  private key: unknown[] = [];

  reset(grid: Grid, pack: Pack, th: Colours, rpg: boolean): void {
    const key = [grid, pack, th.bg, th.accent, th.warn, th.danger, rpg];
    if (key.length === this.key.length && key.every((v, i) => v === this.key[i])) return;
    this.key = key;
    this.chunks.clear();
  }

  paint(g: G, grid: Grid, pack: Pack, v: View, th: Colours): void {
    g.fillStyle = voidColour(th);
    g.fillRect(0, 0, v.w, v.h);
    const S = pack.cell;
    const scale = v.k / S;
    g.imageSmoothingEnabled = scale < 1;
    g.imageSmoothingQuality = 'medium';
    const snap = (n: number) => Math.round(n * v.dpr) / v.dpr;
    const found: Array<[Chunk, number, number]> = [];
    if (this.chunks.size > 600) this.chunks.clear();
    for (let cy = Math.floor(v.y0 / CHUNK); cy <= Math.floor(v.y1 / CHUNK); cy++)
      for (let cx = Math.floor(v.x0 / CHUNK); cx <= Math.floor(v.x1 / CHUNK); cx++) {
        const id = at(cx, cy);
        let c = this.chunks.get(id);
        if (c === undefined) this.chunks.set(id, (c = bake(grid, pack, th, cx, cy, this.key[6] as boolean)));
        if (c) found.push([c, cx, cy]);
      }
    for (const [c, cx, cy] of found) {
      const x = snap(v.px(cx * CHUNK - 0.5));
      const y = snap(v.py(cy * CHUNK - 0.5));
      g.drawImage(
        c.ground,
        x,
        y,
        snap(v.px((cx + 1) * CHUNK - 0.5)) - x,
        snap(v.py((cy + 1) * CHUNK - 0.5)) - y,
      );
    }
    const m = MARGIN * scale;
    for (const [c, cx, cy] of found) {
      const x = v.px(cx * CHUNK - 0.5) - m;
      const y = v.py(cy * CHUNK - 0.5) - m;
      g.drawImage(c.walls, x, y, c.walls.width * scale, c.walls.height * scale);
    }
    g.imageSmoothingEnabled = true;
    joins(g, grid, v, th);
    corridorBands(g, grid, pack, v);
  }
}

const MARGIN = 28;

function bake(grid: Grid, pack: Pack, th: Colours, cx: number, cy: number, rpg: boolean): Chunk | null {
  const S = pack.cell;
  const n = CHUNK * S;
  let any = false;
  for (let y = cy * CHUNK; y < (cy + 1) * CHUNK && !any; y++)
    for (let x = cx * CHUNK; x < (cx + 1) * CHUNK; x++)
      if (grid.cells.has(at(x, y))) {
        any = true;
        break;
      }
  if (!any) return null;
  const ground = document.createElement('canvas');
  ground.width = ground.height = n;
  const gg = ground.getContext('2d')!;
  const img = gg.createImageData(n, n);
  const out = new Uint32Array(img.data.buffer);
  // the theme's hue over the natural materials
  const bg = parts(th.bg);
  const ac = parts(th.accent);
  const hue = [0, 1, 2].map((i) => bg[i] * 4 + ac[i] * 0.6 + 40);
  const hm = (hue[0] + hue[1] + hue[2]) / 3;
  const amb = hue.map((h) => (rpg ? 0.98 : 0.97) * (0.7 + (0.3 * h) / hm));
  const [ar, ag, ab] = amb;
  let water = false;
  const tex = pack.tex;
  for (let j = 0; j < n; j++) {
    const wy = cy * n + j;
    for (let i = 0; i < n; i++) {
      const wx = cx * n + i;
      const m = materialAt(grid, wx, wy, S);
      if (!m) continue;
      const t: Texture = tex[m];
      const tx = ((wx % t.w) + t.w) % t.w;
      const ty = ((wy % t.h) + t.h) % t.h;
      const p = t.px[ty * t.w + tx];
      // broad, slow light and dark over the tiling, so that a large field does not read as a grid
      const l = 0.88 + noise(wx / 53, wy / 53, 5) * 0.26;
      let r = (p & 255) * ar * l;
      let gr = ((p >>> 8) & 255) * ag * l;
      let b = ((p >>> 16) & 255) * ab * l;
      if (m === 'water' || m === 'deep') {
        water = true;
        const up = materialAt(grid, wx, wy - 5, S);
        if (up && up !== 'water' && up !== 'deep' && hash(wx, wy, 9) > 0.45) {
          r = r * 0.4 + 120;
          gr = gr * 0.4 + 160;
          b = b * 0.4 + 165;
        }
      }
      out[j * n + i] =
        (0xff000000 | (Math.min(255, b) << 16) | (Math.min(255, gr) << 8) | Math.min(255, r)) >>> 0;
    }
  }
  gg.putImageData(img, 0, 0);

  const walls = document.createElement('canvas');
  walls.width = walls.height = n + 2 * MARGIN;
  const wg = walls.getContext('2d')!;
  wg.imageSmoothingEnabled = false;
  const ox = MARGIN - cx * n;
  const oy = MARGIN - cy * n;
  // contact shade inside the walls, on the ground
  for (let y = cy * CHUNK; y < (cy + 1) * CHUNK; y++)
    for (let x = cx * CHUNK; x < (cx + 1) * CHUNK; x++) {
      const c = grid.cells.get(at(x, y));
      if (!c) continue;
      const lx = (x - cx * CHUNK) * S;
      const ly = (y - cy * CHUNK) * S;
      const deep = Math.round(S * 0.25);
      for (let d = 0; d < 4; d++) {
        if (c.sides[d] === WALL || c.sides[d] >= CLOSED) {
          const a = d === 1 || d === 2 ? 0.26 : 0.46;
          for (let q = 0; q < deep; q++) {
            gg.fillStyle = `rgba(5,6,16,${a * (1 - q / deep) ** 1.5})`;
            if (d === 0) gg.fillRect(lx, ly + q, S, 1);
            else if (d === 2) gg.fillRect(lx, ly + S - 1 - q, S, 1);
            else if (d === 3) gg.fillRect(lx + q, ly, 1, S);
            else gg.fillRect(lx + S - 1 - q, ly, 1, S);
          }
        }
      }
    }
  // walls and doors: the edges this chunk owns (its north and west ones, and the outer rim)
  const x0 = cx * CHUNK;
  const y0 = cy * CHUNK;
  const edges = edgesIn(grid, x0, y0, x0 + CHUNK - 1, y0 + CHUNK - 1);
  const h = pack.pieces['wall-h'];
  const vv = pack.pieces['wall-v'];
  for (const e of edges) {
    const px = e.x * S + ox;
    const py = e.y * S + oy;
    wg.fillStyle = 'rgba(5,6,16,0.5)';
    if (e.axis === 0) wg.fillRect(px - 1, py, S + 4, 5);
    else wg.fillRect(px, py - 1, 5, S + 4);
  }
  for (const e of edges) {
    const px = e.x * S + ox;
    const py = e.y * S + oy;
    const piece = e.axis === 0 ? h : vv;
    const thick = e.axis === 0 ? (piece?.height ?? 4) : (piece?.width ?? 3);
    const off = Math.floor(thick / 2);
    const part = (from: number, len: number) => {
      if (e.axis === 0) {
        if (piece)
          wg.drawImage(
            piece,
            from % piece.width,
            0,
            Math.min(len, piece.width),
            thick,
            px + from,
            py - off,
            len,
            thick,
          );
        else {
          wg.fillStyle = '#8d929e';
          wg.fillRect(px + from, py - off, len, thick);
        }
      } else if (piece)
        wg.drawImage(
          piece,
          0,
          from % piece.height,
          thick,
          Math.min(len, piece.height),
          px - off,
          py + from,
          thick,
          len,
        );
      else {
        wg.fillStyle = '#8d929e';
        wg.fillRect(px - off, py + from, thick, len);
      }
    };
    if (e.state === WALL) {
      part(0, S);
      wg.fillStyle = 'rgba(160,166,180,0.55)';
      wg.fillRect(px - 1, py - 1, 2, 2);
    } else {
      const jamb = Math.round(S * 0.22);
      part(0, jamb);
      part(S - jamb, jamb);
      if (e.state === DOOR) continue;
      const c = parts(e.state === LOCKED ? th.danger : th.warn);
      const len = S - 2 * jamb;
      // light spilling from the door
      const mx = e.axis === 0 ? px + S / 2 : px;
      const my = e.axis === 0 ? py : py + S / 2;
      const glow = wg.createRadialGradient(mx, my, 0, mx, my, MARGIN);
      glow.addColorStop(0, rgba(c, 0.42));
      glow.addColorStop(1, rgba(c, 0));
      wg.globalCompositeOperation = 'lighter';
      wg.fillStyle = glow;
      wg.fillRect(mx - MARGIN, my - MARGIN, 2 * MARGIN, 2 * MARGIN);
      wg.globalCompositeOperation = 'source-over';
      wg.fillStyle = rgba(c, 1);
      if (e.axis === 0) wg.fillRect(px + jamb, py - 2, len, 4);
      else wg.fillRect(px - 2, py + jamb, 4, len);
      wg.fillStyle = rgba(mix(c, [255, 255, 255], 0.6), 0.9);
      if (e.axis === 0) wg.fillRect(px + jamb, py - 2, len, 1);
      else wg.fillRect(px - 2, py + jamb, 1, len);
      if (e.state === LOCKED) {
        wg.fillStyle = 'rgba(10,6,8,0.9)';
        wg.fillRect(mx - 3, my - 3, 6, 6);
        wg.fillStyle = rgba(mix(c, [255, 255, 255], 0.55), 1);
        wg.fillRect(mx - 1, my - 1, 2, 2);
      }
    }
  }
  return { ground, walls, water };
}

/** The route through the given rooms, in order, and a ring on the last. */
export function paintRoute(
  g: G,
  grid: Grid,
  ids: string[],
  v: View,
  colour: string,
  t: number,
  start: { x: number; y: number } | null,
): void {
  const cells = ids.map((id) => grid.byId.get(id)).filter((c): c is Cell => !!c);
  if (!cells.length) return;
  const c = parts(colour);
  g.save();
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const trace = () => {
    g.beginPath();
    let prev: { x: number; y: number } | null = start;
    if (prev) g.moveTo(v.px(prev.x), v.py(prev.y));
    for (const cell of cells) {
      if (prev && Math.abs(prev.x - cell.x) + Math.abs(prev.y - cell.y) <= 2.01)
        g.lineTo(v.px(cell.x), v.py(cell.y));
      else g.moveTo(v.px(cell.x), v.py(cell.y));
      prev = cell;
    }
    g.stroke();
  };
  g.strokeStyle = 'rgba(0,0,0,0.38)';
  g.lineWidth = Math.max(3, v.k * 0.2);
  trace();
  g.strokeStyle = rgba(c, 0.3);
  g.lineWidth = Math.max(2.5, v.k * 0.15);
  trace();
  g.strokeStyle = rgba(c, 1);
  g.lineWidth = Math.max(1.5, v.k * 0.065);
  g.setLineDash([v.k * 0.001, v.k * 0.25]);
  g.lineDashOffset = -t * v.k * 0.6;
  g.lineWidth = Math.max(2.5, v.k * 0.12);
  trace();
  g.setLineDash([]);
  const last = cells[cells.length - 1];
  const x = v.px(last.x);
  const y = v.py(last.y);
  g.beginPath();
  g.arc(x, y, v.k * 0.3, 0, Math.PI * 2);
  g.fillStyle = rgba(c, 0.18);
  g.fill();
  g.strokeStyle = rgba(c, 1);
  g.lineWidth = Math.max(1.5, v.k * 0.055);
  g.stroke();
  g.beginPath();
  g.arc(x, y, v.k * 0.1, 0, Math.PI * 2);
  g.fillStyle = rgba(c, 1);
  g.fill();
  g.restore();
}

/** The frame around the room the player is in, at a gliding position. */
export function paintHere(g: G, v: View, x: number, y: number, th: Colours, t: number): void {
  const cx = v.px(x);
  const cy = v.py(y);
  const s = v.k * 0.47;
  const c = parts(th.accent);
  const pulse = 0.5 + 0.5 * Math.sin(t * 3);
  const r = v.k * (1.05 + 0.08 * pulse);
  const glow = g.createRadialGradient(cx, cy, v.k * 0.1, cx, cy, r);
  glow.addColorStop(0, rgba(c, 0.38));
  glow.addColorStop(1, rgba(c, 0));
  g.fillStyle = glow;
  g.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  g.save();
  g.strokeStyle = rgba(c, 0.95);
  g.lineWidth = Math.max(1.5, v.k * 0.045);
  g.strokeRect(cx - s, cy - s, 2 * s, 2 * s);
  g.strokeStyle = rgba(mix(c, [255, 255, 255], 0.7), 1);
  g.lineWidth = Math.max(2, v.k * 0.075);
  g.lineCap = 'square';
  const l = s * 0.42;
  g.beginPath();
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    g.moveTo(cx + sx * s, cy + sy * (s - l));
    g.lineTo(cx + sx * s, cy + sy * s);
    g.lineTo(cx + sx * (s - l), cy + sy * s);
  }
  g.stroke();
  g.restore();
}

/** A marker to draw, at its gliding position (cells). */
export interface Figure {
  m: Marker;
  x: number;
  y: number;
  moving: boolean;
}

// where the figures of one room stand, by how many there are
const SLOTS: Array<Array<[number, number]>> = [
  [[0, 0]],
  [
    [-0.2, 0.04],
    [0.2, 0.04],
  ],
  [
    [0, -0.19],
    [-0.23, 0.17],
    [0.23, 0.17],
  ],
  [
    [-0.22, -0.18],
    [0.22, -0.18],
    [-0.22, 0.21],
    [0.22, 0.21],
  ],
  [
    [0, 0],
    [-0.27, -0.24],
    [0.27, -0.24],
    [-0.27, 0.26],
    [0.27, 0.26],
  ],
];

const RANK: Record<string, number> = { you: 0, party: 1, hostile: 2, npc: 3 };

/** Spreads the figures of each room over it, the player first; at most five to a room. */
export function arrange(figs: Figure[]): { shown: Figure[]; more: Map<string, number> } {
  const by = new Map<string, Figure[]>();
  for (const f of figs) {
    const a = by.get(f.m.room.id);
    if (a) a.push(f);
    else by.set(f.m.room.id, [f]);
  }
  const shown: Figure[] = [];
  const more = new Map<string, number>();
  for (const [room, list] of by) {
    list.sort((a, b) => (RANK[a.m.kind] ?? 9) - (RANK[b.m.kind] ?? 9) || (a.m.id < b.m.id ? -1 : 1));
    if (list.length > 5) more.set(room, list.length - 5);
    const here = list.slice(0, 5);
    const slots = SLOTS[here.length - 1];
    here.forEach((f, i) => shown.push({ ...f, x: f.x + slots[i][0], y: f.y + slots[i][1] }));
  }
  return { shown, more };
}

export function kindColour(kind: string, th: Colours): string {
  return kind === 'party' ? th.ok : kind === 'hostile' ? th.danger : kind === 'npc' ? th.warn : th.accent;
}

export function paintOrb(g: G, x: number, y: number, r: number, colour: string): void {
  const c = parts(colour);
  g.beginPath();
  g.arc(x + r * 0.15, y + r * 0.3, r, 0, Math.PI * 2);
  g.fillStyle = 'rgba(0,0,0,0.38)';
  g.fill();
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = 'rgba(8,8,14,0.9)';
  g.fill();
  const fill = g.createRadialGradient(x - r * 0.3, y - r * 0.35, 0, x, y, r);
  fill.addColorStop(0, rgba(mix(c, [255, 255, 255], 0.55), 1));
  fill.addColorStop(0.55, rgba(c, 1));
  fill.addColorStop(1, rgba(mix(c, [0, 0, 0], 0.3), 1));
  g.beginPath();
  g.arc(x, y, r * 0.78, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
}

/** Name plates, each kept clear of the ones before it, with a health bar where one is known. */
export function paintPlates(g: G, v: View, figs: Figure[], th: Colours, lift: (f: Figure) => number): void {
  if (v.k < 34) return;
  const size = Math.round(Math.min(13, Math.max(10, v.k * 0.16)));
  g.save();
  g.font = `600 ${size}px system-ui, sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  const taken: Array<[number, number, number, number]> = [];
  const bg = parts(th.bg);
  for (const f of figs) {
    if (!f.m.name || (!f.m.kind && f.m.hp === null)) continue;
    const name = f.m.name.length > 28 ? `${f.m.name.slice(0, 27)}…` : f.m.name;
    const w = g.measureText(name).width + size * 1.9;
    const h = size + 7 + (f.m.hp === null ? 0 : 5);
    const x = Math.round(v.px(f.x) - w / 2);
    let y = Math.round(v.py(f.y) - lift(f) - h);
    if (x > v.w || x + w < 0 || y > v.h || y + h < 0) continue;
    for (let tries = 0; tries < 6; tries++) {
      const hit = taken.find((b) => x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]);
      if (!hit) break;
      y = hit[1] - h - 2;
    }
    taken.push([x, y, w, h]);
    const kc = kindColour(f.m.kind, th);
    g.beginPath();
    g.roundRect(x, y, w, h, 6);
    g.fillStyle = rgba(bg, 0.86);
    g.fill();
    g.strokeStyle = rgba(parts(kc), 0.45);
    g.lineWidth = 1;
    g.stroke();
    const ty = y + (size + 7) / 2;
    g.beginPath();
    g.arc(x + size * 0.75, ty, size * 0.24, 0, Math.PI * 2);
    g.fillStyle = kc;
    g.fill();
    g.fillStyle = th.text;
    g.fillText(name, x + size * 1.3, ty + 0.5);
    if (f.m.hp !== null) {
      const bw = w - 12;
      g.fillStyle = 'rgba(0,0,0,0.55)';
      g.beginPath();
      g.roundRect(x + 6, y + size + 6, bw, 3, 2);
      g.fill();
      g.fillStyle = f.m.hp > 0.5 ? th.ok : f.m.hp > 0.25 ? th.warn : th.danger;
      if (f.m.hp > 0) {
        g.beginPath();
        g.roundRect(x + 6, y + size + 6, Math.max(3, bw * f.m.hp), 3, 2);
        g.fill();
      }
    }
  }
  g.restore();
}

/** Dims the rooms that cannot be seen from the player's room. */
export function paintSight(g: G, grid: Grid, v: View, seen: Set<Cell>, th: Colours): void {
  g.fillStyle = rgba(mix(parts(th.bg), [0, 0, 0], 0.6), 0.58);
  eachCell(grid, v, (c, x, y, w, h) => {
    if (!seen.has(c)) g.fillRect(x, y, w, h);
  });
}

export { reach };

interface Thing {
  s: Sprite;
  x: number;
  y: number;
  lamp: boolean;
}

/** Indoor rooms joined by open ways or doors are one building, under one roof. */
export interface Building {
  id: number;
  cells: Cell[];
  roof?: HTMLCanvasElement;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Town {
  of: Map<Cell, Building>;
  all: Building[];
  lamps: Array<[number, number]>;
  /** Roofs and standing things of a region, baked at the pack's resolution. */
  still?: {
    key: string;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    a: number;
    b: number;
    img: HTMLCanvasElement;
    lamps: Thing[];
  };
}

/** How far a baked region reaches past the view, in cells, and past its own cells, for tall things. */
const AHEAD = 6;
const TALL = 3;

function still(grid: Grid, town: Town, pack: Pack, v: View, lifted: Building | undefined, clear: Set<Cell>) {
  const key = `${lifted?.id ?? -1}|${[...clear]
    .map((c) => c.room.id)
    .sort()
    .join(' ')}|${v.k >= 14}`;
  const had = town.still;
  if (had && had.key === key && had.x0 <= v.x0 && had.y0 <= v.y0 && had.x1 >= v.x1 && had.y1 >= v.y1)
    return had;
  const [x0, y0, x1, y1] = [v.x0 - AHEAD, v.y0 - AHEAD, v.x1 + AHEAD, v.y1 + AHEAD];
  let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const cell of grid.cells.values())
    if (cell.x >= x0 && cell.x <= x1 && cell.y >= y0 && cell.y <= y1) {
      a = Math.min(a, cell.x);
      b = Math.min(b, cell.y);
      c = Math.max(c, cell.x);
      d = Math.max(d, cell.y);
    }
  if (a > c) [a, b, c, d] = [v.x0, v.y0, v.x0, v.y0];
  const S = pack.cell;
  const img = document.createElement('canvas');
  img.width = Math.min(8192, (c - a + 1 + 2 * TALL) * S);
  img.height = Math.min(8192, (d - b + 1 + 2 * TALL) * S);
  const g = img.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  const ox = (n: number) => (n - a + TALL + 0.5) * S;
  const oy = (n: number) => (n - b + TALL + 0.5) * S;
  for (const bd of town.all) {
    if (bd === lifted || bd.x1 < a || bd.x0 > c || bd.y1 < b || bd.y0 > d) continue;
    bd.roof ??= bakeRoof(grid, town, bd, pack);
    g.drawImage(bd.roof, ox(bd.x0 - 0.5) - 4, oy(bd.y0 - 0.5) - 4);
  }
  const roofed = (cell: Cell) => {
    const bd = town.of.get(cell);
    return !!bd && bd !== lifted;
  };
  const things =
    v.k >= 14 ? decor(grid, town, pack, { ...v, x0: a, y0: b, x1: c, y1: d }, clear, roofed) : [];
  things.sort((p, q) => p.y - q.y);
  for (const o of things) {
    const x = Math.round(ox(o.x));
    const y = Math.round(oy(o.y));
    g.beginPath();
    g.ellipse(
      x,
      y,
      Math.min(o.s.img.width * 0.36, S * 0.42),
      Math.min(o.s.img.width * 0.14, S * 0.14),
      0,
      0,
      Math.PI * 2,
    );
    g.fillStyle = 'rgba(0,0,0,0.32)';
    g.fill();
    g.drawImage(o.s.img, x - Math.round(o.s.ax), y - Math.round(o.s.ay));
  }
  return (town.still = { key, x0, y0, x1, y1, a, b, img, lamps: things.filter((o) => o.lamp) });
}

const ROOFED: ReadonlySet<Material> = new Set(['floor', 'wood']);
const towns = new WeakMap<Grid, Town>();

export function townOf(grid: Grid): Town {
  let town = towns.get(grid);
  if (town) return town;
  town = { of: new Map(), all: [], lamps: [] };
  for (const start of grid.cells.values()) {
    if (!ROOFED.has(start.mat) || town.of.has(start)) continue;
    const b: Building = {
      id: town.all.length,
      cells: [],
      x0: start.x,
      y0: start.y,
      x1: start.x,
      y1: start.y,
    };
    const todo = [start];
    town.of.set(start, b);
    while (todo.length) {
      const c = todo.pop()!;
      b.cells.push(c);
      b.x0 = Math.min(b.x0, c.x);
      b.y0 = Math.min(b.y0, c.y);
      b.x1 = Math.max(b.x1, c.x);
      b.y1 = Math.max(b.y1, c.y);
      for (let i = 0; i < 4; i++) {
        if (c.sides[i] === WALL) continue;
        const n = grid.cells.get(at(c.x + DX[i], c.y + DY[i]));
        if (n && ROOFED.has(n.mat) && !town.of.has(n)) {
          town.of.set(n, b);
          todo.push(n);
        }
      }
    }
    town.all.push(b);
  }
  // street lamps: at junctions and beside doors, well apart, about one to ten cells of street
  const spots: Array<{ c: Cell; rank: number }> = [];
  let streets = 0;
  for (const c of grid.cells.values()) {
    if (c.mat !== 'street') continue;
    streets++;
    const door = c.sides.some((v) => v >= DOOR);
    const walled = c.sides.filter((v) => v !== OPEN).length;
    if (!walled) continue; // the middle of a square is for walking
    spots.push({ c, rank: hash(c.x, c.y, 31) - (door ? 1 : 0) - (walled === 1 ? 0.5 : 0) });
  }
  spots.sort((a, b) => a.rank - b.rank);
  const most = Math.max(1, Math.round(streets / 10));
  for (const { c } of spots) {
    if (town.lamps.length >= most) break;
    if (town.lamps.some(([x, y]) => Math.max(Math.abs(x - c.x), Math.abs(y - c.y)) < 3)) continue;
    town.lamps.push([c.x, c.y]);
  }
  towns.set(grid, town);
  return town;
}

/** The corner of a cell against its walls, where a thing is out of the way. */
function corner(c: Cell): [number, number] {
  const west = c.sides[3] !== OPEN || c.sides[1] === OPEN;
  const north = c.sides[0] !== OPEN && c.sides[2] === OPEN;
  return [west ? -0.34 : 0.34, north ? 0.02 : 0.4];
}

const ROOFS = [
  [
    [74, 22, 24],
    [122, 38, 32],
    [168, 60, 38],
    [204, 90, 50],
    [232, 132, 74],
  ],
  [
    [14, 48, 58],
    [22, 82, 88],
    [34, 118, 116],
    [58, 156, 146],
    [112, 196, 178],
  ],
  [
    [86, 58, 16],
    [132, 94, 26],
    [176, 134, 40],
    [208, 170, 64],
    [234, 206, 110],
  ],
  [
    [42, 28, 62],
    [72, 48, 98],
    [104, 74, 136],
    [140, 108, 172],
    [184, 156, 208],
  ],
];

/** A building seen from outside: shingles over its cells, and a front wall along the south. */
function bakeRoof(grid: Grid, town: Town, b: Building, pack: Pack): HTMLCanvasElement {
  const S = pack.cell;
  const face = Math.round(S * 0.6);
  const M = 4;
  const c = document.createElement('canvas');
  c.width = (b.x1 - b.x0 + 1) * S + 2 * M;
  c.height = (b.y1 - b.y0 + 1) * S + 2 * M;
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  const has = (x: number, y: number) => {
    const n = grid.cells.get(at(x, y));
    return !!n && town.of.get(n) === b;
  };
  const seed = b.x0 * 31 + b.y0;
  const pal = ROOFS[Math.floor(hash(b.x0, b.y0, 77) * ROOFS.length)];
  const wall = pack.pieces[`face-${Math.floor(hash(b.x0, b.y0, 78) * 4)}`];
  const img = g.createImageData(c.width, c.height);
  const out = new Uint32Array(img.data.buffer);
  for (const cell of b.cells) {
    const front = !has(cell.x, cell.y + 1);
    const h = front ? S - face + 3 : S;
    // how far this column of roof runs, for the slope of the light
    let top = cell.y;
    while (has(cell.x, top - 1)) top--;
    let bot = cell.y;
    while (has(cell.x, bot + 1)) bot++;
    const run = (bot - top + 1) * S - face;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < S; i++) {
        const gx = cell.x * S + i;
        const gy = cell.y * S + j;
        const t = (gy - top * S) / Math.max(1, run);
        const row = Math.floor(gy / 5);
        const sx = gx + (row & 1) * 4;
        let shade = t < 0.2 ? 3 : t < 0.55 ? 2 : 1;
        const r = hash(Math.floor(sx / 8), row, seed);
        if (r > 0.78) shade++;
        else if (r < 0.18) shade--;
        if (gy % 5 === 0) shade++;
        if (gy % 5 === 4 || sx % 8 === 0) shade--;
        if (gy - top * S < 3) shade = 4;
        if (front && j >= h - 2) shade = 0;
        if ((i === 0 && !has(cell.x - 1, cell.y)) || (i === S - 1 && !has(cell.x + 1, cell.y))) shade = 0;
        const [cr, cg, cb] = pal[Math.min(4, Math.max(0, shade))];
        out[((cell.y - b.y0) * S + j + M) * c.width + (cell.x - b.x0) * S + i + M] =
          (0xff000000 | (cb << 16) | (cg << 8) | cr) >>> 0;
      }
  }
  g.putImageData(img, 0, 0);
  for (const cell of b.cells) {
    if (has(cell.x, cell.y + 1)) continue;
    const x = (cell.x - b.x0) * S + M;
    const y = (cell.y - b.y0 + 1) * S + M - face + 3;
    const fh = face - 3;
    if (wall)
      g.drawImage(
        wall,
        (Math.abs(cell.x) % 2) * (wall.width / 3),
        0,
        wall.width / 3,
        wall.height,
        x,
        y,
        S,
        fh,
      );
    else {
      g.fillStyle = '#cbb894';
      g.fillRect(x, y, S, fh);
    }
    g.fillStyle = 'rgba(8,4,8,0.45)';
    g.fillRect(x, y, S, 3);
    const door = pack.pieces['door-front'];
    if (cell.sides[2] >= DOOR && door) {
      const dh = fh - 1;
      const dw = Math.round((door.width * dh) / door.height);
      g.drawImage(door, x + Math.round((S - dw) / 2), y + 1, dw, dh);
    } else {
      const wx = x + Math.round(S * 0.28);
      const ww = Math.round(S * 0.44);
      g.fillStyle = '#3a2418';
      g.fillRect(wx - 1, y + 4, ww + 2, 9);
      g.fillStyle = '#ffcf6a';
      g.fillRect(wx, y + 5, ww, 7);
      g.fillStyle = '#e8953a';
      g.fillRect(wx, y + 10, ww, 2);
      g.fillStyle = '#3a2418';
      g.fillRect(wx + Math.floor(ww / 2), y + 5, 1, 7);
    }
  }
  return c;
}

/** What stands in the open: trees, bushes, lamps, goods against the walls. The same every visit. */
function decor(
  grid: Grid,
  town: Town,
  pack: Pack,
  v: View,
  clear: Set<Cell>,
  roofed: (c: Cell) => boolean,
): Thing[] {
  const out: Thing[] = [];
  const put = (name: string, x: number, y: number) => {
    const s = pack.sprites[name];
    if (s) out.push({ s, x, y, lamp: name === 'lamp' });
  };
  for (const [x, y] of town.lamps) {
    if (x < v.x0 - 2 || x > v.x1 + 2 || y < v.y0 - 2 || y > v.y1 + 3) continue;
    const c = grid.cells.get(at(x, y))!;
    const [ox, oy] = corner(c);
    put('lamp', x + ox * 1.15, y + oy);
  }
  const lit = new Set(town.lamps.map(([x, y]) => at(x, y)));
  for (let y = v.y0 - 1; y <= v.y1 + 2; y++)
    for (let x = v.x0 - 1; x <= v.x1 + 1; x++) {
      const c = grid.cells.get(at(x, y));
      if (!c || clear.has(c) || roofed(c) || lit.has(at(x, y))) continue;
      const r = (k: number) => hash(x, y, k);
      const walled = c.sides[0] !== OPEN || c.sides[1] !== OPEN || c.sides[3] !== OPEN;
      const goods = () => {
        const [cx, cy] = corner(c);
        // inside the cell's walls, so that nothing stands on a wall top
        const ox = cx * 0.68;
        const oy = Math.max(0.3, cy);
        const inward = ox < 0 ? 0.25 : -0.25;
        put(r(2) < 0.5 ? 'crate' : 'barrel', x + ox, y + oy);
        if (r(3) < 0.6) put(r(4) < 0.5 ? 'barrel' : 'crate', x + ox + inward, y + oy + 0.06);
      };
      switch (c.mat) {
        case 'forest':
          put(r(1) < 0.55 ? 'pine' : 'tree', x - 0.34, y - 0.16);
          if (r(2) < 0.75) put(r(3) < 0.5 ? 'pine' : 'tree', x + 0.36, y - 0.26);
          put('bush', x + (r(4) - 0.5) * 0.6, y + 0.42);
          break;
        case 'grass':
        case 'hills':
          if (r(1) < 0.38) put(r(2) < 0.75 ? 'tree' : 'pine', x + (r(3) < 0.5 ? -0.33 : 0.33), y - 0.2);
          if (r(5) < 0.5) put('bush', x + (r(6) - 0.5) * 0.7, y + 0.4);
          break;
        case 'street':
          if (walled && r(1) < 0.1) goods();
          break;
        case 'floor':
        case 'wood':
          if (walled && r(1) < 0.45) goods();
          break;
        case 'dirt':
          if (r(1) < 0.2) put('bush', x + (r(3) - 0.5) * 0.7, y + 0.35);
          break;
        default:
          break;
      }
    }
  return out;
}

const DAY: Array<[number, [number, number, number]]> = [
  [0, [70, 84, 150]],
  [5, [86, 96, 160]],
  [7, [255, 196, 160]],
  [9, [255, 250, 238]],
  [16, [255, 248, 228]],
  [19, [255, 172, 124]],
  [21, [116, 112, 184]],
  [24, [70, 84, 150]],
];

export function ambientAt(hour: number): [number, number, number] {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 1; i < DAY.length; i++)
    if (h <= DAY[i][0])
      return mix(DAY[i - 1][1], DAY[i][1], (h - DAY[i - 1][0]) / (DAY[i][0] - DAY[i - 1][0]));
  return DAY[0][1];
}

/**
 * The rpg view's buildings, standing things and characters, then the time of day and lamplight.
 * Returns the figures that can be seen: a roof hides who is under it, except in the player's building.
 */
export function paintWorld(
  g: G,
  grid: Grid,
  pack: Pack,
  v: View,
  all: Figure[],
  th: Colours,
  t: number,
  hour: number,
  route: string[],
): Figure[] {
  const scale = v.k / pack.cell;
  const town = townOf(grid);
  const you = all.find((f) => f.m.kind === 'you');
  const home = you ? grid.byId.get(you.m.room.id) : undefined;
  const lifted = home ? town.of.get(home) : undefined;
  const roofed = (c: Cell) => {
    const b = town.of.get(c);
    return !!b && b !== lifted;
  };
  const figs = all.filter((f) => {
    const c = grid.byId.get(f.m.room.id);
    return !c || !roofed(c);
  });
  g.imageSmoothingEnabled = scale < 1;
  const clear = new Set<Cell>();
  for (const id of route) {
    const c = grid.byId.get(id);
    if (c) clear.add(c);
  }
  for (const f of figs) {
    const c = grid.byId.get(f.m.room.id);
    if (c) clear.add(c);
  }
  const baked = still(grid, town, pack, v, lifted, clear);
  g.drawImage(
    baked.img,
    v.px(baked.a - TALL - 0.5),
    v.py(baked.b - TALL - 0.5),
    baked.img.width * scale,
    baked.img.height * scale,
  );
  const shadow = (x: number, y: number, w: number) => {
    g.beginPath();
    g.ellipse(x, y, Math.min(w * 0.36, v.k * 0.42), Math.min(w * 0.14, v.k * 0.14), 0, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,0.32)';
    g.fill();
  };
  // characters stand in front of everything that does not move
  const sc = scale * 0.95;
  for (const f of [...figs].sort((a, b) => a.y - b.y)) {
    const s = pack.sprites[f.m.token] ?? pack.sprites[f.m.kind] ?? pack.sprites.npc;
    if (!s || f.m.symbol) continue;
    const x = v.px(f.x);
    let y = v.py(f.y + 0.2);
    const w = s.img.width * sc;
    const h = s.img.height * sc;
    if (x + w < 0 || x - w > v.w || y + h < 0 || y - h > v.h) continue;
    shadow(x, y, w);
    const kc = parts(kindColour(f.m.kind, th));
    g.beginPath();
    g.ellipse(x, y, w * 0.48, w * 0.21, 0, 0, Math.PI * 2);
    g.strokeStyle = rgba(kc, 0.95);
    g.lineWidth = Math.max(1, scale * 1.1);
    g.stroke();
    g.fillStyle = rgba(kc, 0.2);
    g.fill();
    const sw = s.img.width;
    const sh = s.img.height;
    if (f.moving) {
      // four frames at 7 fps: the body bobs and the halves of the legs lift in turn
      const frame = Math.floor(t * 7) % 4;
      y -= frame % 2 ? sc : 0;
      const legs = Math.round(sh * 0.22);
      const top = sh - legs;
      const half = Math.floor(sw / 2);
      const lift = [2, 0, 0, 0][frame] * sc;
      const lift2 = [0, 0, 2, 0][frame] * sc;
      g.drawImage(s.img, 0, 0, sw, top, x - s.ax * sc, y - s.ay * sc, w, top * sc);
      g.drawImage(
        s.img,
        0,
        top,
        half,
        legs,
        x - s.ax * sc,
        y - (s.ay - top) * sc - lift,
        half * sc,
        legs * sc,
      );
      g.drawImage(
        s.img,
        half,
        top,
        sw - half,
        legs,
        x + (half - s.ax) * sc,
        y - (s.ay - top) * sc - lift2,
        (sw - half) * sc,
        legs * sc,
      );
    } else {
      const breath = Math.sin(t * 2.2 + f.m.id.length) > 0.55 ? sc : 0;
      g.drawImage(s.img, x - s.ax * sc, y - s.ay * sc - breath, w, h);
    }
  }
  g.imageSmoothingEnabled = true;
  const amb = ambientAt(hour);
  const dark = 1 - luminance(amb);
  g.save();
  if (dark > 0.04) {
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = rgba(amb, 1);
    g.fillRect(0, 0, v.w, v.h);
  }
  if (dark > 0.15) {
    g.globalCompositeOperation = 'lighter';
    const warm = mix(parts(th.warn), [255, 190, 110], 0.6);
    const glow = (x: number, y: number, r: number, a: number) => {
      if (x + r < 0 || x - r > v.w || y + r < 0 || y - r > v.h) return;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, rgba(warm, a));
      gr.addColorStop(0.45, rgba(warm, a * 0.35));
      gr.addColorStop(1, rgba(warm, 0));
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    };
    for (const o of baked.lamps)
      if (o.s.light) {
        const flicker = 1 + 0.05 * Math.sin(t * 5.3 + o.x) + 0.03 * Math.sin(t * 8.1 + o.y);
        glow(
          v.px(o.x) + (o.s.light[0] - o.s.ax) * scale,
          v.py(o.y) + (o.s.light[1] - o.s.ay) * scale,
          v.k * 1.9 * flicker,
          0.62 * dark,
        );
      }
    for (const b of town.all) {
      if (b === lifted || b.x1 < v.x0 - 1 || b.x0 > v.x1 + 1 || b.y1 < v.y0 - 1 || b.y0 > v.y1 + 1) continue;
      for (const c of b.cells) {
        const below = grid.cells.get(at(c.x, c.y + 1));
        if (!below || town.of.get(below) !== b) glow(v.px(c.x), v.py(c.y + 0.35), v.k * 0.8, 0.34 * dark);
      }
    }
    for (const f of figs) if (f.m.kind === 'you') glow(v.px(f.x), v.py(f.y), v.k * 2.3, 0.42 * dark);
  }
  g.restore();
  return figs;
}

/** Rain over the view, a stateless function of time. */
export function paintRain(g: G, v: View, t: number): void {
  const n = Math.min(520, Math.round((v.w * v.h) / 900));
  g.save();
  g.fillStyle = 'rgba(30,44,80,0.16)';
  g.fillRect(0, 0, v.w, v.h);
  for (const [speed, len, alpha, seed] of [
    [520, 11, 0.22, 1],
    [760, 17, 0.36, 2],
  ]) {
    g.strokeStyle = `rgba(190,215,255,${alpha})`;
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i < n / 2; i++) {
      const y =
        ((hash(i, seed, 3) * (v.h + 60) + t * speed * (0.85 + 0.3 * hash(i, seed, 5))) % (v.h + 60)) - 30;
      const x =
        ((((hash(i, seed, 4) * (v.w + 120) - y * 0.22) % (v.w + 120)) + v.w + 120) % (v.w + 120)) - 40;
      g.moveTo(x, y);
      g.lineTo(x - len * 0.22, y + len);
    }
    g.stroke();
  }
  g.restore();
}

/** Nodes view: boxes with terrain tint and links as bars. */
export function paintNodes(
  g: G,
  grid: Grid,
  v: View,
  th: Colours,
  segs: Array<[number, number, number, number]>,
): void {
  g.fillStyle = voidColour(th);
  g.fillRect(0, 0, v.w, v.h);
  const bg = parts(th.bg);
  const text = parts(th.text);
  g.lineCap = 'butt';
  g.strokeStyle = rgba(mix(bg, text, 0.34), 1);
  g.lineWidth = Math.max(1, v.k * 0.13);
  g.beginPath();
  for (const [a, b, c, d] of segs) {
    g.moveTo(v.px(a), v.py(b));
    g.lineTo(v.px(c), v.py(d));
  }
  g.stroke();
  corridorLines(g, grid, v, th);
  if (v.k < 10) {
    eachCell(grid, v, (c, x, y, w, h) => {
      g.fillStyle = COLOURS[c.mat];
      const d = Math.max(2, w * 0.62);
      g.fillRect(x + (w - d) / 2, y + (h - d) / 2, d, d);
    });
    return;
  }
  eachCell(grid, v, (c, x, y, w, h) => {
    const d = w * 0.62;
    const bx = x + (w - d) / 2;
    const by = y + (h - d) / 2;
    const tint = parts(COLOURS[c.mat]);
    g.beginPath();
    g.roundRect(bx, by, d, d, d * 0.2);
    g.fillStyle = rgba(mix(bg, tint, INDOOR.has(c.mat) ? 0.5 : 0.62), 1);
    g.fill();
    g.strokeStyle = rgba(mix(tint, text, 0.42), 0.95);
    g.lineWidth = Math.max(1, v.k * 0.03);
    g.stroke();
    if (c.room.states.includes('locked')) {
      g.beginPath();
      g.arc(bx + d * 0.88, by + d * 0.12, d * 0.13, 0, Math.PI * 2);
      g.fillStyle = th.danger;
      g.fill();
    }
    if (c.room.label && v.k >= 30) {
      g.fillStyle = th.text;
      g.font = `600 ${Math.round(d * 0.42)}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(c.room.label, x + w / 2, y + h / 2, d * 0.9);
    }
    for (let i = 0; i < 4; i++) {
      const s = c.sides[i];
      if (s !== CLOSED && s !== LOCKED) continue;
      g.fillStyle = s === LOCKED ? th.danger : th.warn;
      const t = Math.max(2, v.k * 0.07);
      const l = d * 0.56;
      const cx = x + w / 2;
      const cy = y + h / 2;
      const r = d / 2 + t * 0.2;
      g.beginPath();
      if (i === 0) g.roundRect(cx - l / 2, cy - r - t / 2, l, t, t);
      if (i === 2) g.roundRect(cx - l / 2, cy + r - t / 2, l, t, t);
      if (i === 3) g.roundRect(cx - r - t / 2, cy - l / 2, t, l, t);
      if (i === 1) g.roundRect(cx + r - t / 2, cy - l / 2, t, l, t);
      g.fill();
    }
  });
}
