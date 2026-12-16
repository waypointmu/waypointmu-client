// The mapview's cell model: what each room's cell is made of and what each of its four sides is.
// The plain, tiles and rpg views are painters over this.
import type { Room, Scene } from './mapscene';

export type Material =
  | 'floor'
  | 'wood'
  | 'street'
  | 'ruins'
  | 'dirt'
  | 'grass'
  | 'hills'
  | 'forest'
  | 'swamp'
  | 'water'
  | 'deep'
  | 'sand'
  | 'snow'
  | 'rock'
  | 'cave'
  | 'sewer'
  | 'catacomb'
  | 'lava'
  | 'sky';

const words: Record<Material, string> = {
  floor: 'indoors indoor inside building metal room hall shop house chamber',
  wood: 'plank planks wooden inn tavern dock pier deck',
  street: 'city town road path trail street bridge lane village market square castle fort plaza alley cobble',
  ruins: 'ruins ruin',
  dirt: 'dirt mud yard earth',
  grass: 'field plateau grass grassland plain plains meadow farm garden park steppe moss lawn',
  hills: 'hill hills',
  forest: 'forest lightforest darkforest thickforest jungle taiga wood woods grove thicket tree trees',
  swamp: 'swamp marsh mire bog fen',
  water: 'water river stream swim noswim lake shallow shallows pool pond coast shore harbour harbor canal',
  deep: 'ocean underwater sea abyss',
  sand: 'desert dunes sandy beach wasteland sand dune waste barren',
  snow: 'tundra ice snow glacier arctic',
  rock: 'mountain mountains rock stone cliff cliffs peak crag',
  cave: 'cave cavern underground shadow crystal grotto tunnel mine mineshaft burrow subterranean underdark',
  sewer: 'sewer sewers cistern drain',
  catacomb: 'catacomb catacombs crypt tomb ossuary necropolis',
  lava: 'lava magma fire volcano molten brimstone inferno',
  sky: 'air cloud clouds sky astral void',
};

const byWord = new Map<string, Material>();
for (const [m, list] of Object.entries(words)) for (const w of list.split(' ')) byWord.set(w, m as Material);

const sectors: Record<string, Material> = {
  inside: 'floor',
  city: 'street',
  field: 'grass',
  forest: 'forest',
  hills: 'hills',
  mountain: 'rock',
  water_swim: 'water',
  water_noswim: 'water',
  underwater: 'deep',
  air: 'sky',
  desert: 'sand',
};

export const MATERIALS = Object.keys(words) as Material[];

/**
 * The material a terrain name stands for. The last word that is known wins ("City Sewers" is a
 * sewer, "Frozen Lake" is water); "deep" or "dark" before wood words stays a forest. A name in
 * `table` (a tile pack's aliases) comes first.
 */
export function materialFor(terrain: string, table?: Record<string, string>): Material {
  const raw = terrain.trim().toLowerCase();
  if (!raw) return 'floor';
  const own = table?.[raw];
  if (own && own in words) return own as Material;
  if (raw.startsWith('sect_')) return sectors[raw.slice(5)] ?? 'floor';
  const exact = byWord.get(raw);
  if (exact) return exact;
  const toks = raw.split(/[^a-z]+/).filter(Boolean);
  for (let i = toks.length - 1; i >= 0; i--) {
    const t = toks[i];
    const hit = byWord.get(t) ?? (t.endsWith('s') ? byWord.get(t.slice(0, -1)) : undefined);
    if (hit) return hit;
  }
  if (toks.includes('frozen')) return 'snow';
  if (toks.includes('deep')) return 'deep';
  return 'floor';
}

export const INDOOR: ReadonlySet<Material> = new Set(['floor', 'wood', 'cave', 'sewer', 'catacomb']);

// A side of a cell. A larger value is more shut: when the two rooms disagree, the larger is drawn.
export const WALL = 0;
export const OPEN = 1;
export const DOOR = 2; // a door standing open
export const CLOSED = 3;
export const LOCKED = 4;

export const DX = [0, 1, 0, -1]; // n e s w
export const DY = [-1, 0, 1, 0];
const DIR: Record<string, number> = { n: 0, north: 0, e: 1, east: 1, s: 2, south: 2, w: 3, west: 3 };

export function doorState(v: unknown): number {
  switch (v) {
    case 'locked':
    case 3:
      return LOCKED;
    case 'closed':
    case 2:
      return CLOSED;
    case 'door':
    case 'open-door':
    case 1:
      return DOOR;
    default:
      return OPEN;
  }
}

export interface Cell {
  x: number;
  y: number;
  room: Room;
  mat: Material;
  /** n, e, s, w: WALL, OPEN, DOOR, CLOSED or LOCKED. */
  sides: [number, number, number, number];
}

export interface Join {
  /** An exit between two rooms that are not neighbours by a side. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** An exit with no known direction, and the name it goes by. */
export interface Named extends Join {
  label: string;
}

export interface Grid {
  cells: Map<string, Cell>;
  /** Rooms touching at a corner. */
  joins: Join[];
  /** Ways between rooms with cells between them: drawn as corridors. */
  corridors: Join[];
  named: Named[];
  byId: Map<string, Cell>;
}

export const at = (x: number, y: number): string => `${x},${y}`;

export function deriveFloor(s: Scene, z: number, table?: Record<string, string>): Grid {
  const g: Grid = { cells: new Map(), joins: [], corridors: [], named: [], byId: new Map() };
  for (const r of s.byId.values()) {
    if (r.z !== z) continue;
    const x = Math.round(r.x);
    const y = Math.round(r.y);
    const given = (MATERIALS as string[]).includes(r.material) ? (r.material as Material) : null;
    const own = table?.[r.terrain.trim().toLowerCase()] ? materialFor(r.terrain, table) : null;
    const c: Cell = {
      x,
      y,
      room: r,
      mat: own ?? given ?? materialFor(r.terrain, table),
      sides: [WALL, WALL, WALL, WALL],
    };
    g.cells.set(at(x, y), c);
    g.byId.set(r.id, c);
  }
  // what a room says of its own sides (an exit to a room not mapped yet, a door)
  const said: Array<[Cell, number, number]> = [];
  const fixed = new Set<Cell>();
  for (const c of g.byId.values()) {
    const packed = c.room.sides;
    if (packed !== null) {
      // the package derived the sides itself: they are the answer
      fixed.add(c);
      for (let i = 0; i < 4; i++) c.sides[i] = [WALL, OPEN, CLOSED, LOCKED][(packed >> (2 * i)) & 3];
      for (const [d, v] of Object.entries(c.room.doors)) {
        const i = DIR[d.toLowerCase()];
        if (i !== undefined && v === 'open' && c.sides[i] === OPEN) c.sides[i] = DOOR;
      }
      continue;
    }
    for (const [d, v] of Object.entries(c.room.exits)) {
      const i = DIR[d.toLowerCase()];
      if (i !== undefined)
        said.push([c, i, doorState(c.room.doors[d] === 'open' ? 'door' : (c.room.doors[d] ?? v))]);
    }
  }
  for (const l of s.links) {
    const a = g.byId.get(l.from);
    const b = g.byId.get(l.to);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (l.named) {
      g.named.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, label: l.label });
      continue;
    }
    if (Math.abs(dx) + Math.abs(dy) !== 1) {
      (Math.max(Math.abs(dx), Math.abs(dy)) > 1 ? g.corridors : g.joins).push({
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
      });
      continue;
    }
    const i = dx === 1 ? 1 : dx === -1 ? 3 : dy === 1 ? 2 : 0;
    const v = doorState(l.door);
    if (!fixed.has(a)) said.push([a, i, v]);
    if (!fixed.has(b)) said.push([b, (i + 2) % 4, v]);
  }
  for (const [c, i, v] of said) {
    const state = Math.max(c.sides[i], v);
    c.sides[i] = state;
    const n = g.cells.get(at(c.x + DX[i], c.y + DY[i]));
    // the other side of the same edge, when the two rooms are joined
    if (n && !fixed.has(n) && n.sides[(i + 2) % 4] !== WALL) {
      const both = Math.max(state, n.sides[(i + 2) % 4]);
      c.sides[i] = both;
      n.sides[(i + 2) % 4] = both;
    }
  }
  return g;
}

/**
 * The edges to draw between from (x0, y0) and to (x1, y1), each once: axis 0 is the north edge of
 * cell (x, y) and axis 1 its west edge.
 */
export function edgesIn(g: Grid, x0: number, y0: number, x1: number, y1: number) {
  const out: Array<{ x: number; y: number; axis: 0 | 1; state: number }> = [];
  const add = (x: number, y: number, axis: 0 | 1) => {
    const here = g.cells.get(at(x, y));
    const there = g.cells.get(axis === 0 ? at(x, y - 1) : at(x - 1, y));
    if (!here && !there) return;
    let state: number;
    if (here && there) {
      const a = here.sides[axis === 0 ? 0 : 3];
      const b = there.sides[axis === 0 ? 2 : 1];
      state = Math.max(a, b);
    } else state = here ? here.sides[axis === 0 ? 0 : 3] : there!.sides[axis === 0 ? 2 : 1];
    if (state !== OPEN) out.push({ x, y, axis, state });
  };
  for (let y = y0; y <= y1 + 1; y++)
    for (let x = x0; x <= x1 + 1; x++) {
      if (x <= x1) add(x, y, 0);
      if (y <= y1) add(x, y, 1);
    }
  return out;
}

/** The cells reached from a room in at most `radius` steps without passing a wall or a shut door. */
export function reach(g: Grid, from: string, radius: number): Set<Cell> {
  const start = g.byId.get(from);
  const seen = new Set<Cell>();
  if (!start) return seen;
  seen.add(start);
  let edge = [start];
  for (let d = 0; d < radius && edge.length; d++) {
    const next: Cell[] = [];
    for (const c of edge)
      for (let i = 0; i < 4; i++) {
        if (c.sides[i] !== OPEN && c.sides[i] !== DOOR) continue;
        const n = g.cells.get(at(c.x + DX[i], c.y + DY[i]));
        if (n && !seen.has(n)) {
          seen.add(n);
          next.push(n);
        }
      }
    edge = next;
  }
  return seen;
}

export function hash(x: number, y: number, k: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(k | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function noise(x: number, y: number, k: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx *= fx * (3 - 2 * fx);
  fy *= fy * (3 - 2 * fy);
  const a = hash(ix, iy, k);
  const b = hash(ix + 1, iy, k);
  const c = hash(ix, iy + 1, k);
  const d = hash(ix + 1, iy + 1, k);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/**
 * Auto-tiling: the material of the pixel (px, py), in art pixels with `size` to a cell. Ground
 * meets the neighbouring ground along a noisy edge, but never through a wall or a door, and indoor
 * floors keep their edges. null is outside every room.
 */
export function materialAt(g: Grid, px: number, py: number, size: number): Material | null {
  const x = Math.floor(px / size);
  const y = Math.floor(py / size);
  const c = g.cells.get(at(x, y));
  if (!c) return null;
  if (INDOOR.has(c.mat)) return c.mat;
  const jx = px + (noise(px / 7, py / 7, 61) - 0.5) * size * 0.42;
  const jy = py + (noise(px / 7, py / 7, 62) - 0.5) * size * 0.42;
  const nx = Math.floor(jx / size);
  const ny = Math.floor(jy / size);
  if (nx === x && ny === y) return c.mat;
  const n = g.cells.get(at(nx, ny));
  if (!n || n.mat === c.mat || INDOOR.has(n.mat)) return c.mat;
  const side = (from: Cell, dx: number, dy: number): boolean =>
    from.sides[dx === 1 ? 1 : dx === -1 ? 3 : dy === 1 ? 2 : 0] === OPEN;
  const dx = nx - x;
  const dy = ny - y;
  if (dx && dy) {
    const h = g.cells.get(at(nx, y));
    const v = g.cells.get(at(x, ny));
    const ok = (h && side(c, dx, 0) && side(h, 0, dy)) || (v && side(c, 0, dy) && side(v, dx, 0));
    return ok ? n.mat : c.mat;
  }
  return side(c, dx, dy) ? n.mat : c.mat;
}
