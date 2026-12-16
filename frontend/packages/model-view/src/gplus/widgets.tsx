// The optional widgets of GMCP+ (SPEC.3 3.2.4): joystick, radar, lights and viewscreen.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { BaseProps } from '../host';
import type { Node } from '../types';
import { paint } from '../theme';
import { clamp, isObj, num, text } from '../values';

export interface OptionalProps {
  node: Node;
  base: BaseProps;
  /** raises an event of this node */
  fire: (event: string, value?: unknown) => void;
}

interface Item extends Record<string, unknown> {
  _key: string;
}

const items = (v: unknown): Item[] =>
  (Array.isArray(v)
    ? v.map((x, i) => [String(i), x] as const)
    : isObj(v)
      ? Object.entries(v)
      : []
  )
    .slice(0, 256)
    .map(([k, x]) => ({ ...(isObj(x) ? x : { name: x }), _key: k }));

const angle = (v: unknown): number => num(isObj(v) ? v.az : v, 0);
const distance = (c: Item): number => num(c.range ?? c.distance_m ?? c.distance, 0);
const nameOf = (c: Item): string => text(c.name ?? c.label ?? c.id) || `contact ${c._key}`;
const IFF: Record<string, string> = { hostile: 'var(--mw-alert, var(--ui-danger))', friendly: 'var(--mw-ok, var(--ui-ok))' };
const colourOf = (c: Item): string => paint(c.color) ?? IFF[text(c.iff).toLowerCase()] ?? 'var(--mw-accent, var(--ui-accent))';

const strip = ({ _key, ...c }: Item): Record<string, unknown> => ({ id: _key, ...c });

const picks = (p: Record<string, unknown>): string | undefined => {
  const ev = Array.isArray(p.events) ? p.events.map(String) : [];
  return p.disabled ? undefined : ['select', 'pick', 'click'].find((e) => ev.includes(e));
};

function Contacts({
  list,
  at,
  pick,
  size,
}: {
  list: Item[];
  at: (c: Item) => [number, number] | null;
  pick?: (c: Item) => void;
  size: (c: Item) => number;
}): ReactNode {
  return list.map((c) => {
    const p = at(c);
    if (!p) return null;
    const [x, y] = p;
    const s = size(c);
    const label = `${nameOf(c)}, bearing ${Math.round(angle(c.bearing))}${c.distance_text ? `, ${text(c.distance_text)}` : ''}`;
    return (
      <path
        key={c._key}
        className="gp-contact"
        d={`M${x} ${y - s}l${s} ${s}-${s} ${s}-${s}-${s}z`}
        style={{ fill: colourOf(c), cursor: pick ? 'pointer' : undefined }}
        role={pick ? 'button' : 'img'}
        tabIndex={pick ? 0 : undefined}
        aria-label={label}
        onClick={pick ? () => pick(c) : undefined}
        onKeyDown={
          pick
            ? (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                pick(c);
              }
            : undefined
        }
      >
        <title>{label}</title>
      </path>
    );
  });
}

export function GpRadar({ node, base, fire }: OptionalProps): ReactNode {
  const p = node.props ?? {};
  const list = items(p.contacts);
  const range = num(p.range ?? p.range_m, 0) || Math.max(1, ...list.map(distance));
  const heading = num(isObj(p.heading) ? p.heading.az : p.heading, NaN);
  const ev = picks(p);
  const point = (bearing: number, r: number): [number, number] => {
    const a = ((bearing - 90) * Math.PI) / 180;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  return (
    <div {...base} className={`${base.className} gp-radar`} role="group" aria-label={text(p.label) || `Radar, ${list.length} contacts`}>
      <svg viewBox="-52 -52 104 104">
        {[1, 2, 3].map((i) => (
          <circle key={i} className="gp-ring" r={(50 * i) / 3} />
        ))}
        <path className="gp-ring" d="M-50 0H50M0-50V50" />
        {Number.isFinite(heading) && <line className="gp-heading" x1={0} y1={0} x2={point(heading, 50)[0]} y2={point(heading, 50)[1]} />}
        <circle className="gp-self" r={2} />
        <Contacts
          list={list}
          at={(c) => point(angle(c.bearing), clamp(distance(c) / range, 0, 1) * 48)}
          size={() => 2.6}
          pick={ev ? (c) => fire(ev, strip(c)) : undefined}
        />
      </svg>
    </div>
  );
}

/** What lies ahead: contacts within 60 degrees of the heading, nearer ones larger. */
export function GpViewscreen({ node, base, fire }: OptionalProps): ReactNode {
  const p = node.props ?? {};
  const list = items(p.contacts);
  const heading = num(isObj(p.heading) ? p.heading.az : p.heading, NaN);
  const relative = (c: Item): number => {
    const raw = c.rel !== undefined ? angle(c.rel) : angle(c.bearing) - (Number.isFinite(heading) ? heading : 0);
    return ((((raw + 180) % 360) + 360) % 360) - 180;
  };
  const far = Math.max(1, ...list.map(distance));
  const ev = picks(p);
  const ahead = list.filter((c) => Math.abs(relative(c)) <= 60);
  return (
    <div {...base} className={`${base.className} gp-viewscreen`} role="group" aria-label={text(p.label) || `Viewscreen, ${ahead.length} ahead`}>
      <svg viewBox="-100 -56 200 112" preserveAspectRatio="xMidYMid meet">
        <rect className="gp-screen" x={-99} y={-55} width={198} height={110} rx={4} />
        <path className="gp-ring" d="M-12 0H-4M4 0H12M0-12V-4M0 4V12" />
        <Contacts
          list={ahead}
          at={(c) => [(relative(c) / 60) * 90, clamp(-num(isObj(c.bearing) ? c.bearing.mark : c.mark, 0), -45, 45)]}
          size={(c) => 3 + 6 * (1 - clamp(distance(c) / far, 0, 1))}
          pick={ev ? (c) => fire(ev, strip(c)) : undefined}
        />
        {ahead.map((c) => (
          <text key={c._key} className="gp-name" x={(relative(c) / 60) * 90} y={14} textAnchor="middle">
            {nameOf(c)}
          </text>
        ))}
      </svg>
    </div>
  );
}

export function GpLights({ node, base, fire }: OptionalProps): ReactNode {
  const p = node.props ?? {};
  const list = items(p.lights ?? p.items ?? p.rows ?? p.value);
  const ev = picks(p);
  return (
    <ul {...base} className={`${base.className} gp-lights`} role="list" aria-label={text(p.label) || undefined}>
      {list.map((c) => {
        const raw = c.on ?? c.state ?? c.value;
        const on = raw === true || raw === 'on' || raw === 'true' || num(raw, 0) > 0;
        const name = text(c.name ?? c.label ?? c._key);
        const body = (
          <>
            <span className={`gp-lamp${on ? ' gp-on' : ''}`} style={on ? { background: colourOf(c) } : undefined} aria-hidden="true" />
            {name}
            <span className="gp-sr">{on ? ' on' : ' off'}</span>
          </>
        );
        return (
          <li key={c._key}>
            {ev ? (
              <button type="button" onClick={() => fire(ev, strip(c))}>
                {body}
              </button>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}

const round = (n: number): number => Math.round(clamp(n, -1, 1) * 100) / 100;

/** Two axes and a throttle. Sends "change" as the stick moves (at most five a second) and
 * "release" when it is let go. Arrow keys move it; + and - the throttle. */
export function GpJoystick({ node, base, fire }: OptionalProps): ReactNode {
  const p = node.props ?? {};
  const [stick, setStick] = useState({ yaw: 0, pitch: 0 });
  const [throttle, setThrottle] = useState(() => clamp(num(p.throttle ?? p.warp, 0), 0, 1));
  const held = useRef(false);
  const last = useRef(0);
  const later = useRef<ReturnType<typeof setTimeout>>();
  const off = !!p.disabled;
  useEffect(() => () => clearTimeout(later.current), []);

  const send = (value: { yaw: number; pitch: number; throttle: number }): void => {
    clearTimeout(later.current);
    const wait = last.current + 200 - Date.now();
    const go = (): void => {
      last.current = Date.now();
      fire('change', value);
    };
    if (wait <= 0) go();
    else later.current = setTimeout(go, wait);
  };
  const move = (yaw: number, pitch: number): void => {
    if (off) return;
    const next = { yaw: round(yaw), pitch: round(pitch) };
    held.current = true;
    setStick(next);
    send({ ...next, throttle });
  };
  const release = (): void => {
    if (!held.current) return;
    held.current = false;
    clearTimeout(later.current);
    setStick({ yaw: 0, pitch: 0 });
    fire('release', { yaw: 0, pitch: 0, throttle });
  };
  const power = (t: number): void => {
    const next = Math.round(clamp(t, 0, 1) * 100) / 100;
    setThrottle(next);
    if (!off) send({ ...stick, throttle: next });
  };
  const point = (e: PointerEvent<HTMLDivElement>): void => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width || !r.height) return;
    move(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
  };
  const keys = (e: KeyboardEvent): void => {
    const step: Record<string, [number, number]> = { ArrowLeft: [-0.25, 0], ArrowRight: [0.25, 0], ArrowUp: [0, 0.25], ArrowDown: [0, -0.25] };
    const d = step[e.key];
    if (d) move(stick.yaw + d[0], stick.pitch + d[1]);
    else if (e.key === '+' || e.key === '=') power(throttle + 0.1);
    else if (e.key === '-') power(throttle - 0.1);
    else if (e.key === 'Escape' || e.key === '0') release();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const label = text(p.label) || 'Joystick';
  return (
    <div {...base} className={`${base.className} gp-joystick`} role="group" aria-label={label}>
      <div className="gp-padbox">
        <div
          className="gp-pad"
          role="application"
          aria-label={`${label}: arrow keys steer, plus and minus throttle. Yaw ${stick.yaw}, pitch ${stick.pitch}`}
          tabIndex={off ? -1 : 0}
          aria-disabled={off || undefined}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            point(e);
          }}
          onPointerMove={(e) => {
            if (held.current && e.buttons) point(e);
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onKeyDown={keys}
          onBlur={release}
        >
          <span className="gp-knob" style={{ left: `${50 + stick.yaw * 40}%`, top: `${50 - stick.pitch * 40}%` }} />
        </div>
      </div>
      <input
        type="range"
        className="gp-throttle"
        aria-label={`${label} throttle`}
        min={0}
        max={1}
        step={0.05}
        value={throttle}
        disabled={off}
        onChange={(e) => power(Number(e.target.value))}
      />
    </div>
  );
}

export const OPTIONAL_WIDGETS: Record<string, (p: OptionalProps) => ReactNode> = {
  'gp.joystick': GpJoystick,
  'gp.radar': GpRadar,
  'gp.lights': GpLights,
  'gp.viewscreen': GpViewscreen,
};
