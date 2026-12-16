// The mapview widget's scene, apart from React: the index of what is where, the camera and hit
// testing (waypointmu ui/mapview.go). Coordinates are in cells; the camera holds the cell at the
// centre of the view.
import { isObj, list, num, text } from '../values';

export interface Room {
  id: string;
  x: number;
  y: number;
  z: number;
  symbol: string;
  terrain: string;
  label: string;
  name: string;
  states: string[];
  slots: Record<string, unknown>;
  /** What the room says of its own sides: {n: 'open' | 'door' | 'closed' | 'locked'}. */
  exits: Record<string, unknown>;
  /** A material the package resolved itself; '' derives one from the terrain. */
  material: string;
  /** The four sides in 2 bits each, n e s w from the low bits: wall, open, closed, locked. */
  sides: number | null;
  /** Exit to 'open', 'closed' or 'locked'; only exits with a door. */
  doors: Record<string, unknown>;
}

export interface Link {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  z: number;
  slots: Record<string, unknown>;
  /** An exit nobody has given a direction: drawn dotted under its own name. */
  named: boolean;
}

export interface Marker {
  id: string;
  room: Room;
  symbol: string;
  color: unknown;
  count: number;
  name: string;
  /** you, party, npc or hostile; '' for a plain marker. */
  kind: string;
  /** The name of a sprite in the tile pack; '' for the kind's own. */
  token: string;
  /** Health from 0 to 1; null draws no bar. */
  hp: number | null;
}

export interface Label {
  id: string;
  x: number;
  y: number;
  z: number;
  text: string;
}

const BUCKET = 16;
/** A link over more buckets than this is kept with the long ones, which are tested one by one. */
const LONG = 16;

interface Floor {
  rooms: Map<string, Room[]>;
  links: Map<string, Link[]>;
  long: Link[];
  labels: Label[];
  bounds: [number, number, number, number];
}

export interface Scene {
  byId: Map<string, Room>;
  floors: Map<number, Floor>;
  markers: Marker[];
  markersAt: Map<string, Marker[]>;
  /** Every link as given, for the cell views. */
  links: { from: string; to: string; door: unknown; named: boolean; label: string }[];
}

const floorOf = (s: Scene, z: number): Floor => {
  let f = s.floors.get(z);
  if (!f) {
    f = {
      rooms: new Map(),
      links: new Map(),
      long: [],
      labels: [],
      bounds: [Infinity, Infinity, -Infinity, -Infinity],
    };
    s.floors.set(z, f);
  }
  return f;
};

function put<T>(m: Map<string, T[]>, key: string, v: T): void {
  const a = m.get(key);
  if (a) a.push(v);
  else m.set(key, [v]);
}

export function buildScene(rooms: unknown, links: unknown, markers: unknown, labels: unknown): Scene {
  const s: Scene = { byId: new Map(), floors: new Map(), markers: [], markersAt: new Map(), links: [] };
  for (const v of list(rooms)) {
    if (!isObj(v)) continue;
    const r: Room = {
      id: text(v.id),
      x: num(v.x, 0),
      y: num(v.y, 0),
      z: Math.round(num(v.z, 0)),
      symbol: text(v.symbol),
      terrain: text(v.terrain),
      label: text(v.label),
      name: text(v.name),
      states: list(v.states ?? (v.state ? [v.state] : [])).map(text),
      slots: isObj(v.slots) ? v.slots : {},
      exits: isObj(v.exits) ? v.exits : {},
      material: text(v.material),
      sides: typeof v.sides === 'number' && Number.isInteger(v.sides) ? v.sides & 255 : null,
      doors: isObj(v.doors) ? v.doors : {},
    };
    s.byId.set(r.id, r);
    const f = floorOf(s, r.z);
    put(f.rooms, `${Math.floor(r.x / BUCKET)},${Math.floor(r.y / BUCKET)}`, r);
    const b = f.bounds;
    f.bounds = [Math.min(b[0], r.x), Math.min(b[1], r.y), Math.max(b[2], r.x), Math.max(b[3], r.y)];
  }
  for (const v of list(links)) {
    if (!isObj(v)) continue;
    const a = s.byId.get(text(v.from));
    const b = s.byId.get(text(v.to));
    // an exit to another floor, or to a room not known yet, has no line
    if (!a || !b || a.z !== b.z) continue;
    const named = v.named === true;
    s.links.push({
      from: a.id,
      to: b.id,
      door: v.door ?? (isObj(v.slots) ? v.slots.door : undefined),
      named,
      label: text(v.label),
    });
    const l: Link = {
      id: text(v.id),
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      z: a.z,
      slots: isObj(v.slots) ? v.slots : {},
      named,
    };
    const f = floorOf(s, a.z);
    const x0 = Math.floor(Math.min(a.x, b.x) / BUCKET);
    const x1 = Math.floor(Math.max(a.x, b.x) / BUCKET);
    const y0 = Math.floor(Math.min(a.y, b.y) / BUCKET);
    const y1 = Math.floor(Math.max(a.y, b.y) / BUCKET);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > LONG) f.long.push(l);
    else for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) put(f.links, `${x},${y}`, l);
  }
  for (const v of list(markers)) {
    if (!isObj(v)) continue;
    const room = s.byId.get(text(v.room));
    if (!room) continue;
    const m: Marker = {
      id: text(v.id),
      room,
      symbol: text(v.symbol),
      color: v.color,
      count: num(v.count, 1),
      name: text(v.name),
      kind: text(v.kind),
      token: text(v.token),
      hp: typeof v.hp === 'number' ? Math.min(1, Math.max(0, v.hp)) : null,
    };
    s.markers.push(m);
    put(s.markersAt, room.id, m);
  }
  for (const v of list(labels)) {
    if (!isObj(v)) continue;
    const l: Label = {
      id: text(v.id),
      x: num(v.x, 0),
      y: num(v.y, 0),
      z: Math.round(num(v.z, 0)),
      text: text(v.text),
    };
    floorOf(s, l.z).labels.push(l);
  }
  return s;
}

export interface Camera {
  x: number;
  y: number;
  z: number;
  zoom: number;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;
export const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** What is in [x0, x1] x [y0, y1] (cells) on floor z, with a cell of margin. */
export function visible(s: Scene, z: number, x0: number, y0: number, x1: number, y1: number) {
  const rooms: Room[] = [];
  const links = new Set<Link>();
  const f = s.floors.get(z);
  if (!f) return { rooms, links: [] as Link[], labels: [] as Label[] };
  const m = 1;
  const take = (key: string) => {
    for (const r of f.rooms.get(key) ?? [])
      if (r.x >= x0 - m && r.x <= x1 + m && r.y >= y0 - m && r.y <= y1 + m) rooms.push(r);
    for (const l of f.links.get(key) ?? []) if (crosses(l, x0 - m, y0 - m, x1 + m, y1 + m)) links.add(l);
  };
  const bx0 = Math.floor((x0 - m) / BUCKET);
  const bx1 = Math.floor((x1 + m) / BUCKET);
  const by0 = Math.floor((y0 - m) / BUCKET);
  const by1 = Math.floor((y1 + m) / BUCKET);
  if ((bx1 - bx0 + 1) * (by1 - by0 + 1) > f.rooms.size + f.links.size) {
    for (const key of new Set([...f.rooms.keys(), ...f.links.keys()])) take(key);
  } else {
    for (let x = bx0; x <= bx1; x++) for (let y = by0; y <= by1; y++) take(`${x},${y}`);
  }
  for (const l of f.long) if (crosses(l, x0 - m, y0 - m, x1 + m, y1 + m)) links.add(l);
  return {
    rooms,
    links: [...links],
    labels: f.labels.filter((l) => l.x >= x0 - 4 && l.x <= x1 + 4 && l.y >= y0 - m && l.y <= y1 + m),
  };
}

const crosses = (l: Link, x0: number, y0: number, x1: number, y1: number): boolean =>
  Math.max(l.x1, l.x2) >= x0 &&
  Math.min(l.x1, l.x2) <= x1 &&
  Math.max(l.y1, l.y2) >= y0 &&
  Math.min(l.y1, l.y2) <= y1;

/** How much of its cell a room's drawing takes. */
export const ROOM = 0.7;

export interface Target {
  kind: 'room' | 'marker';
  id: string;
  room: string;
}

/** What is at the point (x, y), in cells, on floor z. A marker is over its room. */
export function hitTest(s: Scene, z: number, x: number, y: number, size = ROOM): Target | null {
  const near = visible(s, z, x, y, x, y).rooms;
  for (let i = near.length - 1; i >= 0; i--) {
    const r = near[i];
    if (Math.abs(r.x - x) > size / 2 || Math.abs(r.y - y) > size / 2) continue;
    const here = s.markersAt.get(r.id);
    const m = here?.[here.length - 1];
    if (m && Math.hypot(r.x - x, r.y - y) <= ROOM * 0.3) return { kind: 'marker', id: m.id, room: r.id };
    return { kind: 'room', id: r.id, room: r.id };
  }
  return null;
}

/** A camera that shows all of floor z in a w x h pixel view. */
export function fit(s: Scene, z: number, w: number, h: number, cell: number): Camera {
  const f = s.floors.get(z);
  if (!f || f.bounds[0] > f.bounds[2]) return { x: 0, y: 0, z, zoom: 1 };
  const [x0, y0, x1, y1] = f.bounds;
  const zoom = Math.min(w / ((x1 - x0 + 2) * cell), h / ((y1 - y0 + 2) * cell));
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z, zoom: clampZoom(Math.min(zoom || 1, 1.5)) };
}

/** The largest and the smallest a room is drawn, in px, while a map frames itself. */
export const FRAME_MAX = 72;
export const FRAME_MIN = 48;
const FRAME_FOLLOW = 56;

/**
 * The camera of a map that frames itself (view.fit): all of floor z when its rooms can be drawn
 * at FRAME_MIN or more, else rooms at a readable size around `at`.
 */
export function frame(
  s: Scene,
  z: number,
  w: number,
  h: number,
  cell: number,
  at: { x: number; y: number } | null,
): Camera | null {
  const f = s.floors.get(z);
  if (!f || f.bounds[0] > f.bounds[2]) return null;
  const [x0, y0, x1, y1] = f.bounds;
  const k = Math.min(w / (x1 - x0 + 1.6), h / (y1 - y0 + 1.6));
  // a large window draws a small map larger, up to half as much again
  const most = Math.min(FRAME_MAX * 1.55, Math.max(FRAME_MAX, Math.min(w, h) / 7));
  if (k >= FRAME_MIN || !at)
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z, zoom: clampZoom(Math.min(k, most) / cell) };
  return { x: at.x, y: at.y, z, zoom: clampZoom(FRAME_FOLLOW / cell) };
}

const STEP: Record<string, [number, number]> = {
  n: [0, -1],
  s: [0, 1],
  e: [1, 0],
  w: [-1, 0],
  ne: [1, -1],
  nw: [-1, -1],
  se: [1, 1],
  sw: [-1, 1],
};

/** Cells an exit of a known room leads to where nothing is drawn: a room not seen yet, or another area. */
export function ghosts(s: Scene, z: number): { x: number; y: number; fx: number; fy: number }[] {
  const rooms: Room[] = [];
  const f = s.floors.get(z);
  for (const b of f?.rooms.values() ?? []) rooms.push(...b);
  const taken = new Set(rooms.map((r) => `${Math.round(r.x)},${Math.round(r.y)}`));
  const out: { x: number; y: number; fx: number; fy: number }[] = [];
  for (const r of rooms) {
    for (const [dir, to] of Object.entries(r.exits)) {
      const d = STEP[dir];
      if (!d || (typeof to === 'string' && s.byId.has(to))) continue;
      const x = Math.round(r.x) + d[0];
      const y = Math.round(r.y) + d[1];
      if (taken.has(`${x},${y}`)) continue;
      taken.add(`${x},${y}`);
      out.push({ x, y, fx: r.x, fy: r.y });
    }
  }
  return out;
}
