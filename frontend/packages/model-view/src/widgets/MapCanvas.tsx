// The mapview widget: a map drawn on a 2D canvas from the scene in the node's props. Panning,
// zooming and hit testing are done here; only select, hover, menu and (debounced) view go to the
// engine. Symbols come from the package's compiled art (props.art, made by the engine), each
// rasterised once per colours and size; without art a plain drawing is made.
import { useEffect, useMemo, useRef, useState } from 'react';
import { deriveFloor, reach, type Grid } from './mapcells';
import { loadPack, type Pack } from './mappack';
import {
  arrange,
  kindColour,
  paintHere,
  paintNamed,
  paintNodes,
  paintOrb,
  paintPlain,
  paintPlates,
  paintRain,
  paintRoute,
  paintSight,
  paintWorld,
  TileLayer,
  type Colours,
  type Figure,
  type View,
} from './mappaint';
import type { WidgetProps } from '../NodeView';
import { safeSvg } from '../artsvg';
import { paint } from '../theme';
import { isObj, list, num, text } from '../values';
import {
  buildScene,
  clampZoom,
  fit,
  frame as frameMap,
  ghosts,
  hitTest,
  visible,
  ROOM,
  type Camera,
  type Room,
  type Scene,
  type Target,
} from './mapscene';

interface Symbol {
  svg: string;
  colors: Record<string, { key: string; default: string }>;
}

/** Rasterised symbols of one map, by id, colours and size. */
class Symbols {
  private art: Record<string, unknown> = {};
  private made = new Map<string, HTMLCanvasElement | null>();
  constructor(
    private colour: (v: unknown) => string | undefined,
    private ready: () => void,
  ) {}

  set(art: unknown): void {
    this.art = isObj(art) ? art : {};
    this.made.clear();
  }

  has(id: string): boolean {
    return id !== '' && isObj(this.art[id]);
  }

  /** The symbol at about px device pixels; null until its picture has loaded. */
  get(id: string, slots: Record<string, unknown>, px: number): HTMLCanvasElement | null {
    const s = this.art[id] as unknown as Symbol;
    const size = Math.min(512, 2 ** Math.ceil(Math.log2(Math.max(px, 8))));
    let svg = text(s.svg);
    let key = `${id}|${size}`;
    for (const [name, c] of Object.entries(isObj(s.colors) ? s.colors : {})) {
      const to = this.colour(slots[name]) ?? this.colour(c.default) ?? '#888888';
      key += `|${to}`;
      svg = svg.split(text(c.key)).join(to);
    }
    const had = this.made.get(key);
    if (had !== undefined) return had;
    if (this.made.size > 2048) this.made.clear();
    this.made.set(key, null);
    const safe = safeSvg(svg);
    if (!safe) return null;
    safe.setAttribute('width', String(size));
    safe.setAttribute('height', String(size));
    safe.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      c.getContext('2d')?.drawImage(img, 0, 0, size, size);
      this.made.set(key, c);
      this.ready();
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(safe))}`;
    return null;
  }
}

/** A stable colour for a terrain name, for the plain drawing. */
function terrainColour(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return `hsl(${h} 35% 38%)`;
}

const DRAG = 4;

const MODES = [
  ['rpg', 'World'],
  ['tiles', 'Tiles'],
  ['plain', 'Plain'],
  ['nodes', 'Nodes'],
] as const;
type Mode = (typeof MODES)[number][0];
const modeOf = (v: unknown): Mode => MODES.find((m) => m[0] === v)?.[0] ?? 'nodes';

interface Effects {
  /** Rooms further than this many open steps from the player are dimmed; 0 is off. */
  sight: number;
  rain: boolean;
  hour: number;
  animate: boolean;
}

function effectsOf(v: unknown): Effects {
  const e = isObj(v) ? v : {};
  return {
    sight: Math.min(64, Math.max(0, Math.round(num(e.sight, 0)))),
    rain: e.weather === 'rain',
    hour: num(e.hour, 13),
    animate: e.animate !== false,
  };
}

/** A marker on its way from the room it was in to the room it is in. */
interface Glide {
  room: string;
  x: number;
  y: number;
  z: number;
  fx: number;
  fy: number;
  t0: number;
  ms: number;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

export function MapCanvas({ p, base, fire, listens }: WidgetProps) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const propMode = modeOf(p.mode ?? (isObj(p.view) ? p.view.mode : undefined));
  const [mode, setMode] = useState<Mode>(propMode);
  useEffect(() => setMode(propMode), [propMode]);
  // A patch of any node copies the tree, so the scene is keyed by its content, not by identity.
  const key = JSON.stringify([p.rooms, p.links, p.markers, p.labels]);
  const scene = useMemo(
    () => buildScene(p.rooms, p.links, p.markers, p.labels),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  // what the cells are derived from: a marker that moves does not bake anything again
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const geometry = useMemo(() => JSON.stringify([p.rooms, p.links]), [key]);
  const cell = Math.min(512, Math.max(4, num(p.cell, 40)));
  const events = useRef({ fire, listens });
  events.current = { fire, listens };

  const st = useRef<{
    scene: Scene;
    cell: number;
    cam: Camera;
    placed: boolean;
    /** The package asked the map to frame itself (view.fit), and it is doing so: until the player moves it. */
    fitting: boolean;
    autofit: boolean;
    follow: string;
    viewKey: string;
    highlight: { ids: Set<string>; color: unknown; symbol: string };
    hover: string | null;
    redraw: () => void;
    moved: () => void;
    mode: Mode;
    effects: Effects;
    pack: Pack | null;
    art: boolean;
    geometry: string;
    grids: Map<number, Grid>;
    glides: Map<string, Glide>;
    order: string[];
    zoomBy: (f: number) => void;
    recentre: () => void;
  }>({
    mode,
    effects: effectsOf(p.effects),
    pack: null,
    art: false,
    geometry,
    grids: new Map(),
    glides: new Map(),
    order: [],
    zoomBy: () => {},
    recentre: () => {},
    scene,
    cell,
    cam: { x: 0, y: 0, z: 0, zoom: 1 },
    placed: false,
    fitting: false,
    autofit: false,
    follow: '',
    viewKey: '',
    highlight: { ids: new Set(), color: undefined, symbol: '' },
    hover: null,
    redraw: () => {},
    moved: () => {},
  });
  const syms = useRef<Symbols | null>(null);
  const colours = useRef(new Map<string, string | undefined>());

  useEffect(() => {
    const el = host.current;
    const cv = canvas.current;
    if (!el || !cv) return;
    const s = st.current;
    const probe = document.createElement('span');
    probe.style.display = 'none';
    el.appendChild(probe);
    // a theme role, tone, "@color.x" or colour, as the colour it is here
    const colour = (v: unknown): string | undefined => {
      const css = paint(v);
      if (!css) return undefined;
      let c = colours.current.get(css);
      if (c === undefined && !colours.current.has(css)) {
        probe.style.color = '';
        probe.style.color = css;
        c = probe.style.color ? getComputedStyle(probe).color || css : undefined;
        colours.current.set(css, c);
      }
      return c;
    };
    let frame = 0;
    s.redraw = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    syms.current = new Symbols(colour, () => s.redraw());
    const tiles = new TileLayer();
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let last = 0;
    const themeColours = (): Colours => ({
      // roles with their fallbacks: a bare token a theme leaves unset would compute to the text colour
      bg: colour('background') ?? '#0b0f18',
      panel: colour('panel') ?? '#141a26',
      border: colour('border') ?? '#2a3444',
      text: colour('text') ?? '#c8ccd4',
      accent: colour('accent') ?? '#4c8dff',
      warn: colour('warn') ?? '#e5a13b',
      danger: colour('alert') ?? '#e5484d',
      ok: colour('ok') ?? '#46a758',
    });
    /** Where each marker of the floor is now, and whether anything is still on its way. */
    const figures = (now: number): { figs: Figure[]; gliding: boolean } => {
      const figs: Figure[] = [];
      let gliding = false;
      for (const m of s.scene.markers) {
        const gl = s.glides.get(m.id);
        let x = m.room.x;
        let y = m.room.y;
        let moving = false;
        if (gl && now < gl.t0 + gl.ms) {
          const f = smooth(Math.max(0, (now - gl.t0) / gl.ms));
          x = gl.fx + (gl.x - gl.fx) * f;
          y = gl.fy + (gl.y - gl.fy) * f;
          moving = gliding = true;
        }
        if (m.room.z === s.cam.z) figs.push({ m, x, y, moving });
      }
      return { figs, gliding };
    };
    const gridOf = (z: number): Grid => {
      let grid = s.grids.get(z);
      if (!grid) s.grids.set(z, (grid = deriveFloor(s.scene, z, s.pack?.aliases)));
      return grid;
    };

    const size = () => ({ w: el.clientWidth, h: el.clientHeight });
    let timer: ReturnType<typeof setTimeout> | undefined;
    s.moved = () => {
      s.redraw();
      if (!events.current.listens('view')) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const { w, h } = size();
        const k = s.cell * s.cam.zoom;
        const r = (n: number) => Math.round(n * 1000) / 1000;
        events.current.fire('view', {
          x: r(s.cam.x),
          y: r(s.cam.y),
          z: s.cam.z,
          zoom: r(s.cam.zoom),
          bounds: [
            r(s.cam.x - w / 2 / k),
            r(s.cam.y - h / 2 / k),
            r(s.cam.x + w / 2 / k),
            r(s.cam.y + h / 2 / k),
          ],
        });
      }, 250);
    };

    function draw() {
      frame = 0;
      const g = cv!.getContext('2d');
      const { w, h } = size();
      if (!g || !w || !h) return;
      const dpr = window.devicePixelRatio || 1;
      if (cv!.width !== Math.round(w * dpr) || cv!.height !== Math.round(h * dpr)) {
        cv!.width = Math.round(w * dpr);
        cv!.height = Math.round(h * dpr);
      }
      const now = performance.now();
      const animate = s.effects.animate && !still?.matches;
      const { figs: placed, gliding } = figures(now);
      let chasing = false;
      let framed = false;
      if (s.autofit) {
        const me = placed.find((f) => f.m.kind === 'you') ?? null;
        const to = frameMap(s.scene, s.cam.z, w, h, s.cell, me);
        if (to) {
          framed = true;
          s.cam = to;
        }
      }
      if (s.follow && !framed) {
        const f = placed.find((f) => f.m.id === s.follow);
        if (f) {
          const dx = f.x - s.cam.x;
          const dy = f.y - s.cam.y;
          const far = Math.hypot(dx, dy);
          const a =
            !animate || far > 12 || far < 0.004
              ? 1
              : 1 - Math.exp(-Math.min(64, now - (last || now - 16)) / 140);
          chasing = a < 1;
          if (dx || dy) s.cam = { ...s.cam, x: s.cam.x + dx * a, y: s.cam.y + dy * a };
        }
      }
      last = now;
      const { cam } = s;
      const k = s.cell * cam.zoom;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const px = (x: number) => (x - cam.x) * k + w / 2;
      const py = (y: number) => (y - cam.y) * k + h / 2;
      const view: View = {
        w,
        h,
        dpr,
        k,
        px,
        py,
        x0: Math.floor(cam.x - w / 2 / k - 0.5),
        y0: Math.floor(cam.y - h / 2 / k - 0.5),
        x1: Math.ceil(cam.x + w / 2 / k + 0.5),
        y1: Math.ceil(cam.y + h / 2 / k + 0.5),
      };
      const th = themeColours();
      const t = animate ? now / 1000 : 0;
      const cells = s.mode !== 'nodes' || !s.art;
      const seen = visible(
        s.scene,
        cam.z,
        cam.x - w / 2 / k,
        cam.y - h / 2 / k,
        cam.x + w / 2 / k,
        cam.y + h / 2 / k,
      );
      const ink = colour('text') ?? '#c8ccd4';
      const accent = colour('accent') ?? '#4c8dff';
      const lod = k < 10;
      const d = k * ROOM;
      const sym = syms.current!;

      let grid: Grid | null = null;
      if (cells) {
        grid = gridOf(cam.z);
        if (s.mode === 'nodes') {
          paintNodes(
            g,
            grid,
            view,
            th,
            seen.links.filter((l) => !l.slots.stroke && !l.named).map((l) => [l.x1, l.y1, l.x2, l.y2]),
          );
        } else if (s.mode === 'plain' || !s.pack || k < 6) {
          paintPlain(g, grid, view, th);
        } else {
          tiles.reset(grid, s.pack, th, s.mode === 'rpg');
          tiles.paint(g, grid, s.pack, view, th);
        }
      }
      if (!lod) {
        // exits to rooms that are not on the map: a dim cell, so the map says where it goes on
        g.save();
        g.strokeStyle = ink;
        g.fillStyle = ink;
        g.lineWidth = 1.25;
        g.setLineDash([k * 0.1, k * 0.08]);
        for (const q of ghosts(s.scene, cam.z)) {
          const side = k * (cells ? 0.84 : ROOM);
          g.beginPath();
          g.roundRect(px(q.x) - side / 2, py(q.y) - side / 2, side, side, k * 0.14);
          g.globalAlpha = 0.07;
          g.fill();
          g.globalAlpha = 0.28;
          g.stroke();
        }
        g.restore();
      }
      g.lineWidth = Math.max(1, k * 0.06);
      g.strokeStyle = ink;
      g.globalAlpha = 0.45;
      g.beginPath();
      const painted: typeof seen.links = [];
      for (const l of seen.links) {
        if (l.named) continue;
        if (l.slots.stroke) {
          // over cells the walls and openings say it already; only a door's colour is drawn
          if (!cells || l.slots.door) painted.push(l);
          continue;
        }
        if (cells) continue;
        g.moveTo(px(l.x1), py(l.y1));
        g.lineTo(px(l.x2), py(l.y2));
      }
      g.stroke();
      g.globalAlpha = 1;
      for (const l of painted) {
        g.strokeStyle = colour(l.slots.stroke) ?? ink;
        g.beginPath();
        g.moveTo(px(l.x1), py(l.y1));
        g.lineTo(px(l.x2), py(l.y2));
        g.stroke();
      }

      const symbol = (
        id: string,
        slots: Record<string, unknown>,
        x: number,
        y: number,
        side: number,
      ): boolean => {
        if (!sym.has(id)) return false;
        const pic = sym.get(id, slots, side * dpr);
        if (pic) g.drawImage(pic, x - side / 2, y - side / 2, side, side);
        return !!pic;
      };
      const room = (r: Room, x: number, y: number) => {
        const fill = colour(r.slots.fill) ?? (r.terrain ? terrainColour(r.terrain) : '#4a5160');
        if (lod) {
          g.fillStyle = fill;
          const dot = Math.max(2, d);
          g.fillRect(x - dot / 2, y - dot / 2, dot, dot);
          return;
        }
        const ground = symbol(r.terrain, r.slots, x, y, d);
        const over = symbol(r.symbol, r.slots, x, y, ground ? d * 0.75 : d);
        if (!ground && !over) {
          g.beginPath();
          g.roundRect(x - d / 2, y - d / 2, d, d, d * 0.18);
          g.fillStyle = fill;
          g.fill();
          g.lineWidth = Math.max(1, k * 0.03);
          g.strokeStyle = colour(r.slots.stroke) ?? ink;
          g.stroke();
        }
        const mark = r.label || (!over && !ground ? r.symbol.slice(0, 1).toUpperCase() : '');
        if (mark && k >= 18) {
          g.fillStyle = ink;
          g.font = `${Math.round(d * 0.45)}px system-ui, sans-serif`;
          g.fillText(mark, x, y, d * 0.95);
        }
        if (r.states.includes('locked')) {
          g.beginPath();
          g.arc(x + d * 0.38, y - d * 0.38, d * 0.13, 0, Math.PI * 2);
          g.fillStyle = colour('alert') ?? '#e5484d';
          g.fill();
        }
      };

      g.textAlign = 'center';
      g.textBaseline = 'middle';
      if (!cells)
        for (const r of seen.rooms) {
          g.globalAlpha = r.states.includes('unseen') ? 0.4 : 1;
          room(r, px(r.x), py(r.y));
        }
      g.globalAlpha = 1;
      let figs = placed;
      const you = placed.find((f) => f.m.kind === 'you') ?? placed.find((f) => f.m.id === s.follow);
      if (grid && s.effects.sight && you) {
        const lit = reach(grid, you.m.room.id, s.effects.sight);
        paintSight(g, grid, view, lit, th);
        const byId = grid.byId;
        figs = placed.filter(
          (f) => (f.m.kind !== 'npc' && f.m.kind !== 'hostile') || lit.has(byId.get(f.m.room.id)!),
        );
      }

      const hl = s.highlight;
      if (hl.ids.size && cells && !hl.symbol && s.order.length > 1) {
        paintRoute(g, grid!, s.order, view, colour(hl.color) ?? accent, t, null);
      } else if (hl.ids.size) {
        g.lineWidth = Math.max(2, k * 0.07);
        g.strokeStyle = colour(hl.color) ?? accent;
        for (const r of seen.rooms) {
          if (!hl.ids.has(r.id)) continue;
          if (hl.symbol && symbol(hl.symbol, {}, px(r.x), py(r.y), d * 1.3)) continue;
          g.beginPath();
          g.roundRect(px(r.x) - d * 0.62, py(r.y) - d * 0.62, d * 1.24, d * 1.24, d * 0.25);
          g.stroke();
        }
      }
      if (s.hover) {
        const r = s.scene.byId.get(s.hover);
        if (r && r.z === cam.z) {
          g.lineWidth = 1.5;
          g.strokeStyle = ink;
          g.strokeRect(px(r.x) - d * 0.56, py(r.y) - d * 0.56, d * 1.12, d * 1.12);
        }
      }
      if (you) paintHere(g, view, you.x, you.y, th, t);
      const world = s.mode === 'rpg' && !!s.pack && k >= 6;
      const { shown, more } = arrange(figs);
      const visibleFigs = world
        ? paintWorld(g, grid!, s.pack!, view, shown, th, t, s.effects.hour, s.order)
        : shown;
      // over the rooms and any roofs, under the figures' names
      paintNamed(g, grid ?? gridOf(cam.z), view, th);
      for (const f of visibleFigs) {
        const m = f.m;
        const x = px(f.x);
        const y = py(f.y);
        if (x < -k || y < -k || x > w + k || y > h + k) continue;
        const crowd = shown.length > 1 && (f.x !== m.room.x || f.y !== m.room.y);
        const side = Math.max(8, d * (crowd ? 0.42 : 0.6));
        if (m.kind && !m.symbol) {
          if (!world)
            paintOrb(
              g,
              x,
              y,
              Math.min(16, Math.max(3.5, k * 0.135)),
              colour(m.color) ?? kindColour(m.kind, th),
            );
          continue;
        }
        if (!symbol(m.symbol, { fill: m.color }, x, y, side)) {
          g.beginPath();
          g.arc(x, y, side / 2, 0, Math.PI * 2);
          g.fillStyle = colour(m.color) ?? accent;
          g.fill();
          g.lineWidth = 1.5;
          g.strokeStyle = '#ffffff';
          g.stroke();
        }
        if (m.count > 1 && k >= 18) {
          g.fillStyle = '#ffffff';
          g.font = `bold ${Math.round(side * 0.6)}px system-ui, sans-serif`;
          g.fillText(String(m.count), x, y, side);
        }
      }
      if (more.size && k >= 30)
        for (const [id, n] of more) {
          const r = s.scene.byId.get(id);
          if (!r) continue;
          const size = Math.round(Math.min(12, Math.max(9, k * 0.17)));
          g.font = `700 ${size}px system-ui, sans-serif`;
          g.textAlign = 'center';
          const bw = g.measureText(`+${n}`).width + size;
          g.beginPath();
          g.roundRect(px(r.x + 0.5) - bw - 2, py(r.y - 0.5) + 2, bw, size + 6, size);
          g.fillStyle = accent;
          g.fill();
          g.fillStyle = th.bg;
          g.fillText(`+${n}`, px(r.x + 0.5) - bw / 2 - 2, py(r.y - 0.5) + size / 2 + 5.5);
        }
      if (s.effects.rain) paintRain(g, view, t);
      const pk = s.pack;
      paintPlates(g, view, visibleFigs, th, (f) => {
        const sp = world ? (pk!.sprites[f.m.token] ?? pk!.sprites[f.m.kind]) : null;
        return sp ? (sp.ay * k) / pk!.cell - k * 0.16 : Math.min(16, k * 0.135) + 3;
      });
      if (k >= 10) {
        g.fillStyle = ink;
        g.textAlign = 'center';
        g.font = `${Math.round(Math.min(22, Math.max(10, k * 0.35)))}px system-ui, sans-serif`;
        for (const l of seen.labels) g.fillText(l.text, px(l.x), py(l.y));
      }
      // another frame only while something moves
      const live = animate && (s.effects.rain || (world && shown.length > 0) || (hl.ids.size > 1 && cells));
      if (gliding || chasing || live) s.redraw();
    }

    const cellAt = (e: { clientX: number; clientY: number }) => {
      const b = cv.getBoundingClientRect();
      const k = s.cell * s.cam.zoom;
      return {
        sx: e.clientX - b.left,
        sy: e.clientY - b.top,
        x: s.cam.x + (e.clientX - b.left - b.width / 2) / k,
        y: s.cam.y + (e.clientY - b.top - b.height / 2) / k,
      };
    };
    s.zoomBy = (f: number) => {
      s.autofit = false;
      zoomTo(s.cam.zoom * f, s.cam);
    };
    s.recentre = () => {
      s.autofit = s.fitting;
      const m = s.scene.markers.find((m) => m.kind === 'you') ?? s.scene.markers[0];
      if (m) {
        s.follow = m.id;
        s.cam = { ...s.cam, z: m.room.z };
      } else {
        const { w, h } = size();
        s.cam = fit(s.scene, s.cam.z, w, h, s.cell);
      }
      s.moved();
    };
    const zoomTo = (zoom: number, at: { x: number; y: number }) => {
      s.autofit = false;
      const next = clampZoom(zoom);
      const f = s.cam.zoom / next;
      s.cam = { ...s.cam, zoom: next, x: at.x + (s.cam.x - at.x) * f, y: at.y + (s.cam.y - at.y) * f };
      s.moved();
    };
    const detail = (e: MouseEvent, t: Target | null) => {
      const at = cellAt(e);
      return {
        kind: t?.kind ?? 'none',
        id: t?.id ?? null,
        room: t?.room ?? null,
        button: e.button,
        mods: [e.shiftKey && 'shift', e.ctrlKey && 'ctrl', e.altKey && 'alt', e.metaKey && 'meta'].filter(
          Boolean,
        ),
        x: Math.round(at.x * 1000) / 1000,
        y: Math.round(at.y * 1000) / 1000,
        z: s.cam.z,
      };
    };
    const hover = (id: string | null, t: Target | null) => {
      if (id === s.hover) return;
      s.hover = id;
      cv.style.cursor = id ? 'pointer' : 'grab';
      s.redraw();
      if (events.current.listens('hover')) events.current.fire('hover', { id, kind: t?.kind ?? 'none' });
    };

    let drag: { id: number; x: number; y: number; cam: Camera; moved: boolean } | null = null;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || drag) return;
      cv.setPointerCapture?.(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, cam: s.cam, moved: false };
    };
    const move = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.id) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < DRAG) return;
        drag.moved = true;
        s.follow = '';
        s.autofit = false;
        cv.style.cursor = 'grabbing';
        const k = s.cell * s.cam.zoom;
        s.cam = { ...s.cam, x: drag.cam.x - dx / k, y: drag.cam.y - dy / k };
        s.moved();
        return;
      }
      const at = cellAt(e);
      const t = hitTest(s.scene, s.cam.z, at.x, at.y, s.mode === 'nodes' ? ROOM : 1);
      hover(t?.room ?? null, t);
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const was = drag;
      drag = null;
      cv.style.cursor = 'grab';
      if (was.moved || e.type === 'pointercancel') return;
      const at = cellAt(e);
      const t = hitTest(s.scene, s.cam.z, at.x, at.y, s.mode === 'nodes' ? ROOM : 1);
      if (t) events.current.fire('select', detail(e, t));
    };
    const leave = () => hover(null, null);
    const menu = (e: MouseEvent) => {
      if (!events.current.listens('menu')) return;
      e.preventDefault();
      e.stopPropagation();
      const at = cellAt(e);
      events.current.fire(
        'menu',
        detail(e, hitTest(s.scene, s.cam.z, at.x, at.y, s.mode === 'nodes' ? ROOM : 1)),
      );
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      // a trackpad pinch is a wheel with ctrl, in small steps
      const rate = e.ctrlKey ? 0.01 : e.deltaMode === 1 ? 0.05 : 0.0015;
      zoomTo(s.cam.zoom * Math.exp(-Math.max(-240, Math.min(240, e.deltaY)) * rate), cellAt(e));
    };
    // WebKit reports a pinch as gesture events
    let pinch = 1;
    const gesture = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      if (e.type === 'gesturestart') pinch = s.cam.zoom;
      else zoomTo(pinch * g.scale, cellAt(g));
    };
    const keys = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const step = 40 / (s.cell * s.cam.zoom);
      const by: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      if (by[e.key]) {
        s.follow = '';
        s.cam = { ...s.cam, x: s.cam.x + by[e.key][0], y: s.cam.y + by[e.key][1] };
        s.moved();
      } else if (e.key === '+' || e.key === '=') zoomTo(s.cam.zoom * 1.2, s.cam);
      else if (e.key === '-') zoomTo(s.cam.zoom / 1.2, s.cam);
      else return;
      e.preventDefault();
    };

    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', leave);
    cv.addEventListener('contextmenu', menu);
    cv.addEventListener('wheel', wheel, { passive: false });
    cv.addEventListener('gesturestart', gesture);
    cv.addEventListener('gesturechange', gesture);
    cv.addEventListener('keydown', keys);
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => s.redraw());
    sized?.observe(el);
    // a theme change recolours
    const themed =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            colours.current.clear();
            s.redraw();
          });
    for (let n: HTMLElement | null = el.parentElement; n; n = n.parentElement)
      themed?.observe(n, {
        attributes: true,
        attributeFilter: ['style', 'data-theme', 'data-theme-name', 'data-theme-state', 'class'],
      });
    s.redraw();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up);
      cv.removeEventListener('pointerleave', leave);
      cv.removeEventListener('contextmenu', menu);
      cv.removeEventListener('wheel', wheel);
      cv.removeEventListener('gesturestart', gesture);
      cv.removeEventListener('gesturechange', gesture);
      cv.removeEventListener('keydown', keys);
      sized?.disconnect();
      themed?.disconnect();
      probe.remove();
    };
  }, []);

  const effectsKey = JSON.stringify(p.effects ?? null);
  useEffect(() => {
    st.current.mode = mode;
    st.current.effects = effectsOf(p.effects);
    st.current.redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, effectsKey]);

  const tilesKey = JSON.stringify(p.tiles ?? null);
  const wantsPack = mode === 'tiles' || mode === 'rpg';
  useEffect(() => {
    if (!wantsPack) return;
    let gone = false;
    void loadPack(p.tiles).then((pack) => {
      if (gone) return;
      st.current.pack = pack;
      st.current.grids.clear();
      st.current.redraw();
    });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tilesKey, wantsPack]);

  const artKey = JSON.stringify(p.art ?? null);
  useEffect(() => {
    st.current.art = isObj(p.art) && Object.keys(p.art).length > 0;
    syms.current?.set(p.art);
    st.current.redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artKey]);

  const viewKey = JSON.stringify(p.view ?? null);
  const hlKey = JSON.stringify(p.highlight ?? null);
  useEffect(() => {
    const h = isObj(p.highlight) ? p.highlight : {};
    st.current.order = list(h.ids).map(text);
    st.current.highlight = { ids: new Set(st.current.order), color: h.color, symbol: text(h.symbol) };
    st.current.redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hlKey]);

  useEffect(() => {
    const s = st.current;
    if (s.scene !== scene || !s.glides.size) {
      // a marker that changed rooms walks there; a long jump or another floor does not
      const now = performance.now();
      const glides = new Map<string, Glide>();
      for (const m of scene.markers) {
        const was = s.glides.get(m.id);
        if (was && was.room === m.room.id) {
          glides.set(m.id, was);
          continue;
        }
        let fx = m.room.x;
        let fy = m.room.y;
        if (was && was.z === m.room.z) {
          const f = smooth(Math.min(1, Math.max(0, (now - was.t0) / was.ms)));
          fx = was.fx + (was.x - was.fx) * f;
          fy = was.fy + (was.y - was.fy) * f;
          if (Math.hypot(m.room.x - fx, m.room.y - fy) > 6 || !s.effects.animate) {
            fx = m.room.x;
            fy = m.room.y;
          }
        }
        const far = Math.hypot(m.room.x - fx, m.room.y - fy);
        glides.set(m.id, {
          room: m.room.id,
          x: m.room.x,
          y: m.room.y,
          z: m.room.z,
          fx,
          fy,
          t0: now,
          ms: far ? 300 * Math.sqrt(far) : 1,
        });
      }
      s.glides = glides;
    }
    if (s.geometry !== geometry) {
      s.geometry = geometry;
      s.grids.clear();
    }
    s.scene = scene;
    s.cell = cell;
    const before = s.cam;
    if (viewKey !== s.viewKey) {
      s.viewKey = viewKey;
      const v = isObj(p.view) ? p.view : null;
      if (v) {
        s.follow = text(v.follow);
        s.fitting = s.autofit = v.fit === true;
        s.cam = {
          x: num(v.x, s.cam.x),
          y: num(v.y, s.cam.y),
          z: Math.round(num(v.z, s.cam.z)),
          zoom: clampZoom(num(v.zoom, s.cam.zoom)),
        };
        s.placed = true;
      }
    }
    if (s.follow) {
      const m = scene.markers.find((m) => m.id === s.follow);
      // on the same floor the camera follows the walk, frame by frame (draw)
      if (m && (m.room.z !== s.cam.z || !s.placed))
        s.cam = { ...s.cam, x: m.room.x, y: m.room.y, z: m.room.z };
    }
    if (!s.placed && scene.floors.size && host.current) {
      s.placed = true;
      const z = scene.floors.has(0) ? 0 : [...scene.floors.keys()].sort((a, b) => a - b)[0];
      s.cam = fit(scene, z, host.current.clientWidth, host.current.clientHeight, cell);
    }
    if (s.cam !== before) s.moved();
    else s.redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, geometry, cell, viewKey]);

  const count = list(p.rooms).length;
  const chrome = isObj(p.chrome) ? p.chrome : null;
  return (
    <div {...base} ref={host} onContextMenu={undefined}>
      <canvas
        ref={canvas}
        className="mw-mapview-canvas"
        role="img"
        tabIndex={0}
        aria-label={base['aria-label'] ?? (text(p.alt) || `Map, ${count} rooms`)}
      />
      {chrome && (
        <>
          <div className="mw-mapview-bar">
            {text(chrome.title) && (
              <div className="mw-mapview-title">
                <b>{text(chrome.title)}</b>
                {text(chrome.subtitle) && <span>{text(chrome.subtitle)}</span>}
              </div>
            )}
            <div className="mw-mapview-modes" role="group" aria-label="Map view">
              {MODES.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={id === mode}
                  onClick={() => {
                    setMode(id);
                    if (listens('mode')) fire('mode', { mode: id });
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {text(chrome.area) && <div className="mw-mapview-area">{text(chrome.area)}</div>}
          <div className="mw-mapview-zoom">
            <button type="button" aria-label="Zoom in" onClick={() => st.current.zoomBy(1.25)}>
              +
            </button>
            <button type="button" aria-label="Zoom out" onClick={() => st.current.zoomBy(0.8)}>
              −
            </button>
            <button type="button" aria-label="Centre on me" onClick={() => st.current.recentre()}>
              ◎
            </button>
          </div>
        </>
      )}
    </div>
  );
}
