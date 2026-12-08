// Pictures at places with click areas: a canvas with layers (compiled art, waypointmu ui/mudart).
// SVG layers are drawn inline, sanitised (artsvg.ts), each in a shadow tree of its own, so that its
// ids and styles are its own; a layer is rebuilt only when what it shows changes. Moving, turning,
// scaling or fading a part only writes the transform and opacity of its group.
import { memo, useLayoutEffect, useMemo, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import type { Node } from './types';
import type { BaseProps } from './host';
import {
  animate,
  loadFonts,
  movingKey,
  movingSvg,
  placeSvg,
  safeSvg,
  type Anim,
  type Families,
  type ArtPlace,
  type Track,
} from './artsvg';

interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Layer extends Area {
  key: string;
  svg?: string;
  png?: string;
  hidden?: boolean;
  anim?: Anim;
  place?: ArtPlace;
}

interface Hit extends Area {
  ref?: unknown;
  key?: unknown;
  name?: unknown;
  value?: unknown;
  rows?: unknown;
  path?: unknown;
  transform?: unknown;
}

/** When each running animation of a canvas started, by id and run. */
type Clock = Map<string, number>;

const trackKey = (tr: Track): string => `${tr.id}|${tr.run}`;

const reducedMotion = (): boolean => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const BASE = ':host{display:block}svg{display:block;overflow:hidden}';

function SvgLayerView({
  svg,
  moving,
  place,
  clock,
  families,
  style,
  id,
}: {
  svg: string;
  moving: string; // the Anim as JSON, '' for a still layer: equal text is the same layer
  place: string; // the ArtPlace as JSON, '' when the markup places itself
  clock: Clock;
  families: Families;
  style: CSSProperties;
  id: string;
}): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  const built = useRef<{ tree: SVGSVGElement | null; m: ReturnType<typeof movingSvg> }>({ tree: null, m: null });
  const anim = useMemo(() => {
    const a = moving ? (JSON.parse(moving) as Anim) : null;
    return a && typeof a.svg === 'string' && Array.isArray(a.tracks) && Array.isArray(a.chain) ? a : null;
  }, [moving]);
  // what the tree is made of; where it is placed is not part of it
  const key = anim ? movingKey(anim) : '';
  const source = anim ? '' : svg;
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    const base = document.createElement('style');
    base.textContent = BASE;
    const m = anim ? movingSvg(anim, families) : null;
    const tree = m ? m.svg : safeSvg(svg, {}, families);
    built.current = { tree, m };
    shadow.replaceChildren(base, ...(tree ? [tree] : []));
    // svg and anim are what key and source stand for
  }, [key, source, families]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const { tree, m } = built.current;
    if (!m || !anim) {
      if (tree && place) placeSvg(tree, JSON.parse(place) as ArtPlace);
      return undefined;
    }
    m.set(anim);
    if (reducedMotion()) {
      m.draw(() => Infinity);
      return undefined;
    }
    const now = performance.now();
    for (const tr of anim.tracks) if (!clock.has(trackKey(tr))) clock.set(trackKey(tr), now);
    const step = (t: number): boolean => m.draw((tr) => t - (clock.get(trackKey(tr)) ?? t));
    return step(now) ? animate(step) : undefined;
  }, [key, source, families, anim, place, clock]);
  return <div ref={host} data-layer={id} style={style} />;
}

/** Rendered again only for a change: its place is compared by value. */
const SvgLayer = memo(
  SvgLayerView,
  (a, b) =>
    a.svg === b.svg &&
    a.moving === b.moving &&
    a.place === b.place &&
    a.families === b.families &&
    a.style.left === b.style.left &&
    a.style.top === b.style.top &&
    a.style.width === b.style.width &&
    a.style.height === b.style.height,
);

/** The smallest a placed widget's text is made before it is cut. */
const FLOOR_PX = 9;

/** Makes the text of the buttons and labels in a box small enough to stay in it. */
export function fitText(box: HTMLElement): void {
  for (const el of box.querySelectorAll<HTMLElement>('.mw-button, .mw-w-label')) {
    el.style.fontSize = '';
    let size = parseFloat(getComputedStyle(el).fontSize);
    if (!(size > FLOOR_PX)) continue;
    const spills = (): boolean =>
      el.scrollWidth > el.clientWidth + 0.5 ||
      (box.clientHeight > 0 && parseFloat(el.style.fontSize || String(size)) * 1.2 > box.clientHeight);
    while (size > FLOOR_PX && spills()) {
      size = Math.max(FLOOR_PX, size - 0.5);
      el.style.fontSize = `${size}px`;
    }
  }
}

/** A widget placed on a part of a drawing: fitted again when the box or its content changes. */
function Anchored({ style, children }: { style: CSSProperties; children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const fit = (): void => fitText(box);
    fit();
    const resized = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit);
    resized?.observe(box);
    // text and children only: the sizes fitText sets are attributes, which are not watched
    const changed = new MutationObserver(fit);
    changed.observe(box, { subtree: true, childList: true, characterData: true });
    return () => {
      resized?.disconnect();
      changed.disconnect();
    };
  }, []);
  return (
    <div ref={ref} className="mw-anchor" style={style}>
      {children}
    </div>
  );
}

export function CanvasView({
  node,
  base,
  kids,
  fire,
}: {
  node: Node;
  base?: BaseProps;
  kids: ReactNode[];
  fire: (event: string, value?: unknown) => void;
}): ReactNode {
  const p = node.props ?? {};
  const clock = useRef<Clock>(new Map()).current;
  const fontsKey = JSON.stringify(p.fonts ?? []);
  const families = useMemo(() => loadFonts(JSON.parse(fontsKey)), [fontsKey]);
  const layers = (Array.isArray(p.layers) ? p.layers : []) as Layer[];
  // an animation that no longer runs starts from the beginning when it does again
  const running = new Set(layers.flatMap((l) => (l.anim?.tracks ?? []).map(trackKey)));
  for (const key of clock.keys()) if (!running.has(key)) clock.delete(key);

  const vb = Array.isArray(p.viewBox) ? p.viewBox.map((v) => Number(v)) : [];
  const [vx = 0, vy = 0, vw = 0, vh = 0] = vb;
  if (!(vw > 0 && vh > 0)) return null;
  const at = (a: Area): CSSProperties => ({
    position: 'absolute',
    left: `${((a.x - vx) / vw) * 100}%`,
    top: `${((a.y - vy) / vh) * 100}%`,
    width: `${(a.w / vw) * 100}%`,
    height: `${(a.h / vh) * 100}%`,
  });
  const hits = (Array.isArray(p.hits) ? p.hits : []) as Hit[];
  const boxes = (p.boxes ?? {}) as Record<string, number[]>;
  // ships are cut off at the drawing's edge, so none strays into the next panel
  const ships = (node.children ?? []).some((c) => c.widget === 'mud3d');
  // a box's optional fifth number is its depth (larger is nearer): ships are restacked by sending
  // the boxes again, and nothing is drawn again
  const deep = Object.values(boxes).some((b) => Array.isArray(b) && Number.isFinite(b[4]));
  const depth = (b: number[]): CSSProperties =>
    deep ? { zIndex: 1000 + Math.round(Math.max(-999, Math.min(999, b[4] || 0))) } : {};
  const label = (h: Hit): string => String(h.name || h.key || h.ref || '');
  // within: the area of the clicked box (the whole drawing for a shaped area), in drawing units
  const press = (h: Hit, within: Area, e?: MouseEvent<Element>): void => {
    const r = e?.currentTarget.closest('[data-hits]')?.getBoundingClientRect();
    let x = h.x;
    let y = h.y;
    if (e && e.detail > 0 && r && r.width > 0 && r.height > 0) {
      const box = within === h ? e.currentTarget.getBoundingClientRect() : r;
      x = within.x + ((e.clientX - box.left) / box.width) * within.w;
      y = within.y + ((e.clientY - box.top) / box.height) * within.h;
    }
    fire('hit', { ref: h.ref, key: h.key, value: h.value, repeat: h.rows, x, y });
  };
  const full: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' };
  return (
    <div
      {...base}
      className={`mw-canvas ${base?.className ?? ''}`.trim()}
      data-node={node.id}
      role="group"
      aria-label={base?.['aria-label'] ?? (String(p.alt ?? '') || undefined)}
      style={{ ...base?.style, position: base?.style.position ?? 'relative', width: base?.style.width ?? '100%', aspectRatio: `${vw} / ${vh}`, '--mw-aspect': vw / vh, ...(ships ? { overflow: 'hidden' } : {}), ...(deep ? { isolation: 'isolate' } : {}) } as CSSProperties}
    >
      {/* paint containment: whatever a drawing styles, it stays inside the canvas and under the areas */}
      <div style={{ ...full, contain: 'paint', overflow: 'hidden', pointerEvents: 'none' }}>
        {layers.map((l) => {
          if (l.svg) {
            const moving = l.anim ? JSON.stringify(l.anim) : '';
            // a layer hidden at rest is there only for an animation to show it
            if (l.hidden && !moving) return null;
            return (
              <SvgLayer
                key={l.key}
                id={l.key}
                svg={l.svg}
                moving={moving}
                place={l.place ? JSON.stringify(l.place) : ''}
                clock={clock}
                families={families}
                style={at(l)}
              />
            );
          }
          return l.png?.startsWith('data:image/png;') ? (
            <img key={l.key} src={l.png} alt="" draggable={false} style={{ ...at(l), objectFit: 'fill' }} />
          ) : null;
        })}
      </div>
      <div data-hits="" style={{ ...full, pointerEvents: 'none' }}>
        {hits.map((h, i) =>
          typeof h.path === 'string' ? (
            <svg key={i} viewBox={`${vx} ${vy} ${vw} ${vh}`} preserveAspectRatio="none" style={full}>
              <path
                data-hit={typeof h.ref === 'string' ? h.ref : undefined}
                className="mw-hit"
                d={h.path}
                transform={typeof h.transform === 'string' ? h.transform : undefined}
                role="button"
                tabIndex={0}
                aria-label={label(h)}
                fill="transparent"
                style={{ pointerEvents: 'all', cursor: 'pointer' }}
                onClick={(e) => press(h, { x: vx, y: vy, w: vw, h: vh }, e)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  press(h, h);
                }}
              >
                {h.name ? <title>{String(h.name)}</title> : null}
              </path>
            </svg>
          ) : (
            <button
              key={i}
              type="button"
              data-hit={typeof h.ref === 'string' ? h.ref : undefined}
              className="mw-hit"
              aria-label={label(h)}
              style={{ ...at(h), background: 'transparent', border: 0, padding: 0, cursor: 'pointer', pointerEvents: 'auto' }}
              onClick={(e) => press(h, h, e)}
            />
          ),
        )}
      </div>
      {(node.children ?? []).map((c, i) => {
        const b = c.layout?.anchor ? boxes[c.layout.anchor] : undefined;
        // a ship whose box has not arrived (or has gone) is not laid out in the flow meanwhile
        if (!b) return c.widget === 'mud3d' && c.layout?.anchor ? null : kids[i];
        return (
          <Anchored key={c.id} style={{ ...at({ x: b[0] ?? 0, y: b[1] ?? 0, w: b[2] ?? 0, h: b[3] ?? 0 }), ...depth(b) }}>
            {kids[i]}
          </Anchored>
        );
      })}
    </div>
  );
}
