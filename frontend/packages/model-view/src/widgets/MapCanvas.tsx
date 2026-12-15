// The mapview widget: a map drawn on a 2D canvas from the scene in the node's props. Panning,
// zooming and hit testing are done here; only select, hover, menu and (debounced) view go to the
// engine. Symbols come from the package's compiled art (props.art, made by the engine), each
// rasterised once per colours and size; without art a plain drawing is made.
import { useEffect, useMemo, useRef } from 'react';
import type { WidgetProps } from '../NodeView';
import { safeSvg } from '../artsvg';
import { paint } from '../theme';
import { isObj, list, num, text } from '../values';
import {
  buildScene,
  clampZoom,
  fit,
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

export function MapCanvas({ p, base, fire, listens }: WidgetProps) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // A patch of any node copies the tree, so the scene is keyed by its content, not by identity.
  const key = JSON.stringify([p.rooms, p.links, p.markers, p.labels]);
  const scene = useMemo(
    () => buildScene(p.rooms, p.links, p.markers, p.labels),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  const cell = Math.min(512, Math.max(4, num(p.cell, 40)));
  const events = useRef({ fire, listens });
  events.current = { fire, listens };

  const st = useRef<{
    scene: Scene;
    cell: number;
    cam: Camera;
    placed: boolean;
    follow: string;
    viewKey: string;
    highlight: { ids: Set<string>; color: unknown; symbol: string };
    hover: string | null;
    redraw: () => void;
    moved: () => void;
  }>({
    scene,
    cell,
    cam: { x: 0, y: 0, z: 0, zoom: 1 },
    placed: false,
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
          bounds: [r(s.cam.x - w / 2 / k), r(s.cam.y - h / 2 / k), r(s.cam.x + w / 2 / k), r(s.cam.y + h / 2 / k)],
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
      const { cam } = s;
      const k = s.cell * cam.zoom;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const px = (x: number) => (x - cam.x) * k + w / 2;
      const py = (y: number) => (y - cam.y) * k + h / 2;
      const seen = visible(s.scene, cam.z, cam.x - w / 2 / k, cam.y - h / 2 / k, cam.x + w / 2 / k, cam.y + h / 2 / k);
      const ink = colour('text') ?? '#c8ccd4';
      const accent = colour('accent') ?? '#4c8dff';
      const lod = k < 10;
      const d = k * ROOM;
      const sym = syms.current!;

      g.lineWidth = Math.max(1, k * 0.06);
      g.strokeStyle = ink;
      g.globalAlpha = 0.45;
      g.beginPath();
      const painted: typeof seen.links = [];
      for (const l of seen.links) {
        if (l.slots.stroke) {
          painted.push(l);
          continue;
        }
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

      const symbol = (id: string, slots: Record<string, unknown>, x: number, y: number, side: number): boolean => {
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
      for (const r of seen.rooms) {
        g.globalAlpha = r.states.includes('unseen') ? 0.4 : 1;
        room(r, px(r.x), py(r.y));
      }
      g.globalAlpha = 1;

      const hl = s.highlight;
      if (hl.ids.size) {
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
      for (const m of s.scene.markers) {
        if (m.room.z !== cam.z) continue;
        const x = px(m.room.x);
        const y = py(m.room.y);
        if (x < -k || y < -k || x > w + k || y > h + k) continue;
        const side = Math.max(8, d * 0.6);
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
      if (k >= 10) {
        g.fillStyle = ink;
        g.font = `${Math.round(Math.min(22, Math.max(10, k * 0.35)))}px system-ui, sans-serif`;
        for (const l of seen.labels) g.fillText(l.text, px(l.x), py(l.y));
      }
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
    const zoomTo = (zoom: number, at: { x: number; y: number }) => {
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
        mods: [e.shiftKey && 'shift', e.ctrlKey && 'ctrl', e.altKey && 'alt', e.metaKey && 'meta'].filter(Boolean),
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
        cv.style.cursor = 'grabbing';
        const k = s.cell * s.cam.zoom;
        s.cam = { ...s.cam, x: drag.cam.x - dx / k, y: drag.cam.y - dy / k };
        s.moved();
        return;
      }
      const at = cellAt(e);
      const t = hitTest(s.scene, s.cam.z, at.x, at.y);
      hover(t?.room ?? null, t);
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const was = drag;
      drag = null;
      cv.style.cursor = 'grab';
      if (was.moved || e.type === 'pointercancel') return;
      const at = cellAt(e);
      const t = hitTest(s.scene, s.cam.z, at.x, at.y);
      if (t) events.current.fire('select', detail(e, t));
    };
    const leave = () => hover(null, null);
    const menu = (e: MouseEvent) => {
      if (!events.current.listens('menu')) return;
      e.preventDefault();
      e.stopPropagation();
      const at = cellAt(e);
      events.current.fire('menu', detail(e, hitTest(s.scene, s.cam.z, at.x, at.y)));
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
      themed?.observe(n, { attributes: true, attributeFilter: ['style', 'data-theme', 'data-theme-name', 'data-theme-state', 'class'] });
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

  const artKey = JSON.stringify(p.art ?? null);
  useEffect(() => {
    syms.current?.set(p.art);
    st.current.redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artKey]);

  const viewKey = JSON.stringify(p.view ?? null);
  const hlKey = JSON.stringify(p.highlight ?? null);
  useEffect(() => {
    const h = isObj(p.highlight) ? p.highlight : {};
    st.current.highlight = { ids: new Set(list(h.ids).map(text)), color: h.color, symbol: text(h.symbol) };
    st.current.redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hlKey]);

  useEffect(() => {
    const s = st.current;
    s.scene = scene;
    s.cell = cell;
    const before = s.cam;
    if (viewKey !== s.viewKey) {
      s.viewKey = viewKey;
      const v = isObj(p.view) ? p.view : null;
      if (v) {
        s.follow = text(v.follow);
        s.cam = { x: num(v.x, s.cam.x), y: num(v.y, s.cam.y), z: Math.round(num(v.z, s.cam.z)), zoom: clampZoom(num(v.zoom, s.cam.zoom)) };
        s.placed = true;
      }
    }
    if (s.follow) {
      const m = scene.markers.find((m) => m.id === s.follow);
      if (m) s.cam = { ...s.cam, x: m.room.x, y: m.room.y, z: m.room.z };
    }
    if (!s.placed && scene.floors.size && host.current) {
      s.placed = true;
      const z = scene.floors.has(0) ? 0 : [...scene.floors.keys()].sort((a, b) => a - b)[0];
      s.cam = fit(scene, z, host.current.clientWidth, host.current.clientHeight, cell);
    }
    if (s.cam !== before) s.moved();
    else s.redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, cell, viewKey]);

  const count = list(p.rooms).length;
  return (
    <div {...base} ref={host} onContextMenu={undefined}>
      <canvas
        ref={canvas}
        className="mw-mapview-canvas"
        role="img"
        tabIndex={0}
        aria-label={base['aria-label'] ?? (text(p.alt) || `Map, ${count} rooms`)}
      />
    </div>
  );
}
