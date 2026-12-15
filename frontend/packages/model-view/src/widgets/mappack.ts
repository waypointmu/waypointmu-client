// Tile packs for the mapview: a manifest (tilepack.json) and pictures. The engine reads a pack from
// the package, an installed library or the player's folder and hands it over as data URLs
// (waypointmu ui/wm/tilepack.go); the built-in pack is bundled here. What a pack does not have
// comes from the built-in one, and what that does not have is made from the material's colour.
import { isObj, num, text } from '../values';
import { hash, noise, MATERIALS, type Material } from './mapcells';

/** A picture in a pack: a file, a region of one, or [column, row] of the manifest's atlas. */
export type Source = { file: string; x?: number; y?: number; w?: number; h?: number };

export interface Manifest {
  name: string;
  author: string;
  cell: number;
  terrain: Partial<Record<Material, Source>>;
  aliases: Record<string, string>;
  pieces: Record<string, Source>;
  sprites: Record<string, Source>;
  anchors: Record<string, { anchor?: [number, number]; light?: [number, number] }>;
}

const FILE = /^[A-Za-z0-9_][A-Za-z0-9._ -]*(\/[A-Za-z0-9_][A-Za-z0-9._ -]*)*\.(png|webp|mudart)$/;

function source(v: unknown, atlas: string, grid: [number, number] | null): Source | null {
  if (typeof v === 'string') return FILE.test(v) && !v.includes('..') ? { file: v } : null;
  if (Array.isArray(v) && v.length === 2 && grid && atlas) {
    const c = num(v[0], -1);
    const r = num(v[1], -1);
    if (!Number.isInteger(c) || !Number.isInteger(r) || c < 0 || r < 0) return null;
    return { file: atlas, x: c * grid[0], y: r * grid[1], w: grid[0], h: grid[1] };
  }
  if (isObj(v)) {
    const file = text(v.file) || atlas;
    if (!FILE.test(file) || file.includes('..')) return null;
    const x = num(v.x, 0);
    const y = num(v.y, 0);
    const w = num(v.w, 0);
    const h = num(v.h, 0);
    if (x < 0 || y < 0 || !(w > 0) || !(h > 0) || w > 4096 || h > 4096) return null;
    return { file, x, y, w, h };
  }
  return null;
}

const pair = (v: unknown): [number, number] | undefined =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n))
    ? (v as [number, number])
    : undefined;

/** Reads a tilepack.json. An entry that is wrong is left out; a manifest of another format is null. */
export function parseManifest(v: unknown): Manifest | null {
  if (!isObj(v) || num(v.format, 0) !== 1) return null;
  const fa = text(v.atlas);
  const atlas = FILE.test(fa) && !fa.includes('..') ? fa : '';
  const g = isObj(v.grid) ? v.grid : null;
  const grid: [number, number] | null = g && num(g.w, 0) > 0 && num(g.h, 0) > 0 ? [num(g.w, 0), num(g.h, 0)] : null;
  const m: Manifest = {
    name: text(v.name) || 'Tile pack',
    author: text(v.author),
    cell: Math.min(128, Math.max(8, Math.round(num(v.cell, 32)))),
    terrain: {},
    aliases: {},
    pieces: {},
    sprites: {},
    anchors: {},
  };
  for (const [name, e] of Object.entries(isObj(v.terrain) ? v.terrain : {})) {
    const key = name.toLowerCase();
    const s = source(e, atlas, grid);
    if (s && (MATERIALS as string[]).includes(key)) m.terrain[key as Material] = s;
  }
  for (const [name, to] of Object.entries(isObj(v.aliases) ? v.aliases : {}))
    if ((MATERIALS as string[]).includes(text(to))) m.aliases[name.toLowerCase()] = text(to);
  for (const k of ['pieces', 'sprites'] as const)
    for (const [name, e] of Object.entries(isObj(v[k]) ? (v[k] as Record<string, unknown>) : {})) {
      const s = source(e, atlas, grid);
      if (s) m[k][name] = s;
    }
  for (const [name, e] of Object.entries(isObj(v.sprite) ? v.sprite : {}))
    if (isObj(e)) m.anchors[name] = { anchor: pair(e.anchor), light: pair(e.light) };
  return m;
}

/** The colour a material has in the plain view, and the seed of its procedural texture. */
export const COLOURS: Record<Material, string> = {
  floor: '#6d6152', wood: '#7d5f43', street: '#868c99', ruins: '#8d887a', dirt: '#8a6f4f', grass: '#5f9150',
  hills: '#85914f', forest: '#3f6e3d', swamp: '#5d6e45', water: '#3f7cab', deep: '#2b5683', sand: '#c2ab78',
  snow: '#d9e2e8', rock: '#7b8089', cave: '#554d5e', sewer: '#59685b', catacomb: '#6a6270', lava: '#b8502e', sky: '#8fb4d4',
};

/** What a material is drawn with when a pack has no picture of it: another's, under a wash. */
const STAND: Partial<Record<Material, [Material, string, number]>> = {
  forest: ['grass', '#0c2a14', 0.42], hills: ['grass', '#9a8b4a', 0.3], swamp: ['grass', '#3b3a1d', 0.5],
  deep: ['water', '#061a3a', 0.45], snow: ['sand', '#e8f1f8', 0.78], ruins: ['rock', '#8d7f5f', 0.3],
  sewer: ['cave', '#2f4a2c', 0.4], catacomb: ['floor', '#3b3044', 0.4], lava: ['cave', '#d8481c', 0.55],
  sky: ['water', '#cfe4f4', 0.7], street: ['floor', '#777777', 0.2], wood: ['dirt', '#6b4a2e', 0.3],
  dirt: ['sand', '#6b4f33', 0.55], sand: ['dirt', '#d9c48d', 0.6], cave: ['rock', '#241c2e', 0.6], rock: ['floor', '#7b8089', 0.3],
};

export interface Texture {
  w: number;
  h: number;
  /** ABGR pixels, as a Uint32Array view of ImageData on a little-endian machine. */
  px: Uint32Array;
}

export interface Sprite {
  img: HTMLCanvasElement;
  ax: number;
  ay: number;
  light?: [number, number];
}

export interface Pack {
  name: string;
  cell: number;
  aliases: Record<string, string>;
  tex: Record<Material, Texture>;
  pieces: Record<string, HTMLCanvasElement>;
  sprites: Record<string, Sprite>;
}

const builtinFiles = import.meta.glob('./worldpack/**/*.png', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const builtinManifest = import.meta.glob('./worldpack/tilepack.json', { import: 'default', eager: true }) as Record<string, unknown>;

function image(url: string): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });
}

interface Loaded {
  m: Manifest;
  pics: Map<string, HTMLImageElement>;
}

async function load(manifest: unknown, url: (file: string) => string | undefined): Promise<Loaded | null> {
  const m = parseManifest(manifest);
  if (!m) return null;
  const all = [...Object.values(m.terrain), ...Object.values(m.pieces), ...Object.values(m.sprites)];
  const pics = new Map<string, HTMLImageElement>();
  await Promise.all(
    [...new Set(all.map((s) => s!.file))].map(async (f) => {
      const u = url(f);
      const img = u ? await image(u) : null;
      if (img && img.width <= 4096 && img.height <= 4096) pics.set(f, img);
    }),
  );
  return { m, pics };
}

function cut(l: Loaded, s: Source | undefined): HTMLCanvasElement | null {
  if (!s) return null;
  const img = l.pics.get(s.file);
  if (!img) return null;
  const c = document.createElement('canvas');
  c.width = s.w ?? img.width;
  c.height = s.h ?? img.height;
  if (!c.width || !c.height) return null;
  c.getContext('2d')!.drawImage(img, s.x ?? 0, s.y ?? 0, c.width, c.height, 0, 0, c.width, c.height);
  return c;
}

function texture(c: HTMLCanvasElement): Texture {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
  return { w: c.width, h: c.height, px: new Uint32Array(d.data.buffer) };
}

export function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function wash(t: Texture, colour: string, a: number): Texture {
  const [r, g, b] = rgb(colour);
  const px = new Uint32Array(t.px.length);
  for (let i = 0; i < px.length; i++) {
    const p = t.px[i];
    px[i] =
      (0xff000000 |
        ((((p >>> 16) & 255) * (1 - a) + b * a) << 16) |
        ((((p >>> 8) & 255) * (1 - a) + g * a) << 8) |
        ((p & 255) * (1 - a) + r * a)) >>> 0;
  }
  return { w: t.w, h: t.h, px };
}

/** A texture made from a colour alone: stable speckle over soft patches. */
export function procedural(colour: string, k: number): Texture {
  const [r, g, b] = rgb(colour);
  const px = new Uint32Array(64 * 64);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const v = 0.78 + noise(x / 9, y / 9, k) * 0.34 + (hash(x, y, k) - 0.5) * 0.16;
      const c = (n: number) => Math.min(255, Math.round(n * v));
      px[y * 64 + x] = (0xff000000 | (c(b) << 16) | (c(g) << 8) | c(r)) >>> 0;
    }
  return { w: 64, h: 64, px };
}

function build(own: Loaded | null, base: Loaded | null): Pack {
  const layers = [own, base].filter((l): l is Loaded => !!l);
  const tex = {} as Record<Material, Texture>;
  for (const mat of MATERIALS)
    for (const l of layers) {
      const c = cut(l, l.m.terrain[mat]);
      if (c) {
        tex[mat] = texture(c);
        break;
      }
    }
  MATERIALS.forEach((mat, i) => {
    if (tex[mat]) return;
    const s = STAND[mat];
    const from = s && tex[s[0]];
    tex[mat] = from ? wash(from, s[1], s[2]) : procedural(COLOURS[mat], i + 7);
  });
  const p: Pack = { name: own?.m.name ?? base?.m.name ?? 'Procedural', cell: own?.m.cell ?? base?.m.cell ?? 32, aliases: { ...base?.m.aliases, ...own?.m.aliases }, tex, pieces: {}, sprites: {} };
  for (const l of [...layers].reverse()) {
    for (const [name, s] of Object.entries(l.m.pieces)) {
      const c = cut(l, s);
      if (c) p.pieces[name] = c;
    }
    for (const [name, s] of Object.entries(l.m.sprites)) {
      const c = cut(l, s);
      if (!c) continue;
      const a = l.m.anchors[name];
      p.sprites[name] = { img: c, ax: a?.anchor?.[0] ?? c.width / 2, ay: a?.anchor?.[1] ?? c.height - 2, light: a?.light };
    }
  }
  return p;
}

let builtin: Promise<Loaded | null> | null = null;
const loadBuiltin = (): Promise<Loaded | null> =>
  (builtin ??= load(Object.values(builtinManifest)[0], (f) => builtinFiles[`./worldpack/${f}`]));

/** The pack of a mapview: `given` is the engine's `tiles` prop ({manifest, files}), or nothing. */
export async function loadPack(given: unknown): Promise<Pack> {
  const base = await loadBuiltin();
  let own: Loaded | null = null;
  if (isObj(given) && isObj(given.files)) {
    const files = given.files;
    own = await load(given.manifest, (f) => {
      const u = text(files[f]);
      return /^data:image\/(png|webp|svg\+xml)[;,]/.test(u) ? u : undefined;
    });
  }
  return build(own, base);
}
