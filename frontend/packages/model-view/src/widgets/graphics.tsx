import { useContext, useId, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import type { WidgetProps } from '../NodeView';
import { CanvasView } from '../CanvasView';
import { HostContext } from '../host';
import { useSynced } from '../hooks';
import { paint } from '../theme';
import { clamp, fill, isObj, list, num, safeColor, text } from '../values';
import { useImage } from './useImage';
import { Shapes, viewBoxOf } from './shapes';

const merge = (...s: CSSProperties[]): CSSProperties => Object.assign({}, ...s) as CSSProperties;

const FIT: Record<string, CSSProperties['objectFit']> = {
  contain: 'contain',
  cover: 'cover',
  stretch: 'fill',
  fill: 'fill',
  none: 'none',
  'scale-down': 'scale-down',
};

export function Image({ p, base, session }: WidgetProps) {
  const url = useImage(session, isObj(p.src) ? (p.src.data ?? p.src.path) : p.src);
  const alt = text(p.alt);
  return url ? (
    <img
      {...base}
      src={url}
      alt={base['aria-label'] ?? alt}
      draggable={false}
      style={merge(base.style, { objectFit: FIT[String(p.fit)] ?? 'contain' })}
    />
  ) : (
    <div
      {...base}
      role="img"
      aria-label={base['aria-label'] ?? alt}
      className={`mw-noimage ${base.className}`}
    >
      {alt}
    </div>
  );
}

/** Layers are compiled art (CanvasView); ops are drawing operations in the shapes of a sprite. */
export function Canvas({ node, p, base, vars, fire, session, children }: WidgetProps) {
  const id = useId();
  // layers, or children placed by boxes over no drawing of their own (cairn's mud3d stage)
  if (Array.isArray(p.layers) || (isObj(p.boxes) && !Array.isArray(p.ops)))
    return <CanvasView node={node} base={base} kids={children('col')} fire={fire} />;
  const ops = list(p.ops);
  return (
    <div {...base} role="img" aria-label={base['aria-label'] ?? text(p.alt)}>
      <svg viewBox={viewBoxOf(p.viewBox, [0, 0, 100, 100]).join(' ')} aria-hidden="true">
        <Shapes shapes={ops} vars={vars} session={session} id={id} />
      </svg>
      {children('col')}
    </div>
  );
}

/** A CMCP sprite (cmcp spec 07): layers of shapes; a multi-view sprite shows its default view. */
export function Sprite({ p, base, vars, session }: WidgetProps) {
  const id = useId();
  const doc = isObj(p.sprite) ? p.sprite : {};
  const views = isObj(doc.views) ? doc.views : undefined;
  const body = views ? (views[text(doc.view)] ?? Object.values(views)[0]) : doc;
  const b = isObj(body) ? body : {};
  const layers = list(b.layers);
  const alt = text(p.alt) || text(doc.id) || (typeof p.sprite === 'string' ? p.sprite : '');
  return (
    <div {...base} role="img" aria-label={base['aria-label'] ?? alt}>
      {layers.length ? (
        <svg viewBox={viewBoxOf(b.viewBox, [0, 0, 100, 100]).join(' ')} aria-hidden="true">
          <Shapes shapes={layers} vars={vars} session={session} id={id} />
        </svg>
      ) : (
        <span className="mw-noimage">{alt}</span>
      )}
    </div>
  );
}

/** Rooms and the links between them. rooms: a list or id -> room {x, y, name}; links: [a, b] or
 * {from, to}. */
export function MapView({ node, p, base, fire }: WidgetProps) {
  const rooms = (
    Array.isArray(p.rooms)
      ? p.rooms.map((r, i) => [text(isObj(r) ? (r.id ?? i) : i), r] as const)
      : isObj(p.rooms)
        ? Object.entries(p.rooms)
        : []
  ).map(([id, r], i) => {
    const o = isObj(r) ? r : {};
    return {
      id,
      name: text(o.name ?? o.label) || id,
      x: num(o.x, i % 8),
      y: num(o.y, Math.floor(i / 8)),
      raw: r,
    };
  });
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const links = list(p.links).map((l) =>
    Array.isArray(l)
      ? [text(l[0]), text(l[1])]
      : isObj(l)
        ? [text(l.from ?? l.a), text(l.to ?? l.b)]
        : ['', ''],
  );
  const here = text(isObj(p.here) ? p.here.id : p.here);
  const [zoom, setZoom] = useSynced(clamp(num(p.zoom, 1), 0.2, 8));
  const centre = byId.get(here);
  const xs = rooms.map((r) => r.x);
  const ys = rooms.map((r) => r.y);
  const whole = rooms.length
    ? [
        Math.min(...xs) - 1,
        Math.min(...ys) - 1,
        Math.max(...xs) - Math.min(...xs) + 2,
        Math.max(...ys) - Math.min(...ys) + 2,
      ]
    : [0, 0, 2, 2];
  const w = whole[2] / zoom;
  const h = whole[3] / zoom;
  const cx = zoom !== 1 && centre ? centre.x : whole[0] + whole[2] / 2;
  const cy = zoom !== 1 && centre ? centre.y : whole[1] + whole[3] / 2;
  return (
    <div
      {...base}
      aria-label={base['aria-label'] ?? (centre ? `Map, here: ${centre.name}` : 'Map')}
      role="group"
    >
      <svg
        viewBox={`${cx - w / 2} ${cy - h / 2} ${w} ${h}`}
        onWheel={(e) => setZoom(clamp(zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2), 0.2, 8))}
      >
        {links.map(([a, b], i) => {
          const x = byId.get(a);
          const y = byId.get(b);
          return x && y ? <line key={i} className="mw-map-link" x1={x.x} y1={x.y} x2={y.x} y2={y.y} /> : null;
        })}
        {rooms.map((r) => (
          <rect
            key={r.id}
            className={`mw-map-room${r.id === here ? ' mw-here' : ''}`}
            x={r.x - 0.25}
            y={r.y - 0.25}
            width={0.5}
            height={0.5}
            rx={0.08}
            role="button"
            tabIndex={0}
            aria-label={r.name}
            aria-current={r.id === here ? 'location' : undefined}
            data-room={r.id}
            data-node={node.id}
            onClick={() => fire('select', isObj(r.raw) ? { id: r.id, ...r.raw } : r.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ')
                fire('select', isObj(r.raw) ? { id: r.id, ...r.raw } : r.id);
            }}
          >
            <title>{r.name}</title>
          </rect>
        ))}
      </svg>
    </div>
  );
}

export function Elbow({ p, base, vars }: WidgetProps) {
  const corner = ['tl', 'tr', 'bl', 'br'].includes(String(p.corner)) ? String(p.corner) : 'tl';
  const t = clamp(num(p.thickness, 16), 2, 200);
  return (
    <div
      {...base}
      className={`mw-elbow mw-corner-${corner} ${base.className}`}
      style={merge(base.style, { '--mw-thick': `${t}px`, '--mw-shape': paint(p.color) } as CSSProperties)}
    >
      <span className="mw-elbow-inner" aria-hidden="true" />
      {p.text !== undefined && <span className="mw-elbow-text">{fill(text(p.text), vars)}</span>}
    </div>
  );
}

export function Band({ p, base, vars }: WidgetProps) {
  const segs = [...(p.text !== undefined ? [p.text] : []), ...list(p.segments)];
  return (
    <div
      {...base}
      className={`mw-band mw-edge-${p.edge === 'bottom' ? 'b' : 't'} ${base.className}`}
      style={merge(base.style, { '--mw-shape': paint(p.color) } as CSSProperties)}
    >
      {segs.map((s, i) => (
        <span key={i} className="mw-band-seg" style={{ background: paint(isObj(s) ? s.color : undefined) }}>
          {fill(text(s), vars)}
        </span>
      ))}
    </div>
  );
}

/** Contacts {bearing (degrees, 0 up), range} on rings. */
export function Radar({ node, p, base, fire }: WidgetProps) {
  const rings = clamp(Math.round(num(p.rings, 3)), 1, 12);
  const range = num(p.range, 100) || 100;
  const square = p.kind === 'square';
  const heading = num(p.heading, NaN);
  const contacts = (
    Array.isArray(p.contacts)
      ? p.contacts
      : isObj(p.contacts)
        ? Object.entries(p.contacts).map(([id, c]) => ({ id, ...(isObj(c) ? c : {}) }))
        : []
  ).filter(isObj);
  const at = (bearing: number, r: number): [number, number] => {
    const a = ((bearing - 90) * Math.PI) / 180;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  return (
    <div {...base} role="group" aria-label={base['aria-label'] ?? `Radar, ${contacts.length} contacts`}>
      <svg viewBox="-52 -52 104 104">
        {Array.from({ length: rings }, (_, i) => {
          const r = (50 * (i + 1)) / rings;
          return square ? (
            <rect key={i} className="mw-radar-ring" x={-r} y={-r} width={2 * r} height={2 * r} />
          ) : (
            <circle key={i} className="mw-radar-ring" r={r} />
          );
        })}
        <path className="mw-radar-ring" d="M-50 0H50M0-50V50" />
        {Number.isFinite(heading) && (
          <line className="mw-radar-heading" x1={0} y1={0} x2={at(heading, 50)[0]} y2={at(heading, 50)[1]} />
        )}
        <circle className="mw-radar-self" r={2} />
        {contacts.map((c, i) => {
          const [x, y] = at(num(c.bearing, 0), clamp(num(c.range, 0) / range, 0, 1) * 50);
          const name = text(c.name ?? c.label ?? c.id) || `contact ${i + 1}`;
          return (
            <path
              key={i}
              className="mw-radar-contact"
              style={{ fill: paint(c.color) }}
              d={`M${x} ${y - 2.5}l2.5 2.5-2.5 2.5-2.5-2.5z`}
              role="button"
              tabIndex={0}
              aria-label={`${name}, bearing ${num(c.bearing, 0)}, range ${num(c.range, 0)}`}
              data-node={node.id}
              onClick={() => fire('pick', c)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fire('pick', c);
              }}
            >
              <title>{name}</title>
            </path>
          );
        })}
      </svg>
    </div>
  );
}

/** Layers (a picture's path, or shapes) with entities {x, y, w, h, image | sprite | text} over
 * them, in a size {w, h}. An entity raises "pick", the scene "click" with the point. */
export function Scene({ node, p, base, vars, session, fire }: WidgetProps) {
  const id = useId();
  const host = useContext(HostContext);
  const svg = useRef<SVGSVGElement>(null);
  const size = isObj(p.size) ? p.size : {};
  const w = num(size.w ?? size.width, 320);
  const h = num(size.h ?? size.height, 180);
  const entities = (
    Array.isArray(p.entities)
      ? p.entities
      : isObj(p.entities)
        ? Object.entries(p.entities).map(([k, e]) => ({ id: k, ...(isObj(e) ? e : {}) }))
        : []
  ).filter(isObj);
  const picture = (src: unknown): string | undefined => {
    const s = typeof src === 'string' ? src : '';
    return /^data:image\//i.test(s) ? s : s ? host.resolveImage?.(session, s) : undefined;
  };
  const point = (e: MouseEvent): { x: number; y: number } => {
    const r = svg.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return { x: 0, y: 0 };
    const k = Math.min(r.width / w, r.height / h);
    return {
      x: Math.round((e.clientX - r.left - (r.width - w * k) / 2) / k),
      y: Math.round((e.clientY - r.top - (r.height - h * k) / 2) / k),
    };
  };
  const layer = (l: unknown, i: number): ReactNode => {
    const o = isObj(l) ? l : {};
    const src = picture(typeof l === 'string' ? l : (o.src ?? o.image));
    if (src)
      return (
        <image key={i} href={src} x={num(o.x, 0)} y={num(o.y, 0)} width={num(o.w, w)} height={num(o.h, h)} />
      );
    return <Shapes key={i} shapes={o.shapes ? [o] : [l]} vars={vars} session={session} id={`${id}-l${i}`} />;
  };
  return (
    <div {...base} role="group" aria-label={base['aria-label'] ?? text(p.alt)}>
      <svg ref={svg} viewBox={`0 0 ${w} ${h}`} onClick={(e) => fire('click', point(e))}>
        {list(p.layers).map(layer)}
        {entities.map((e, i) => {
          const x = num(e.x, 0);
          const y = num(e.y, 0);
          const src = picture(e.image ?? e.src);
          const sprite = isObj(e.sprite) ? e.sprite : undefined;
          const name = text(e.name ?? e.label ?? e.id) || `object ${i + 1}`;
          const pick = (): void => fire('pick', e);
          return (
            <g
              key={text(e.id) || i}
              transform={`translate(${x} ${y})`}
              role="button"
              tabIndex={0}
              aria-label={name}
              data-node={node.id}
              onClick={(ev) => {
                ev.stopPropagation();
                pick();
              }}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') pick();
              }}
            >
              {src ? (
                <image href={src} width={num(e.w, 16)} height={num(e.h, 16)} />
              ) : sprite ? (
                <svg
                  width={num(e.w, 32)}
                  height={num(e.h, 32)}
                  viewBox={viewBoxOf(sprite.viewBox, [0, 0, 100, 100]).join(' ')}
                >
                  <Shapes shapes={list(sprite.layers)} vars={vars} session={session} id={`${id}-e${i}`} />
                </svg>
              ) : (
                <text style={{ fill: safeColor(e.color) }}>{text(e.text ?? e.name ?? e.id)}</text>
              )}
              <title>{name}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
