import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type WheelEvent,
} from 'react';
import type { WidgetProps } from '../NodeView';
import { HostContext } from '../host';
import { asQss, qssStyle } from '../qss';
import { paint } from '../theme';
import { clamp, fill, isObj, list, num, text } from '../values';
import { useImage } from './useImage';
import { Runs, asRuns } from './runs';

const merge = (...s: CSSProperties[]): CSSProperties => Object.assign({}, ...s) as CSSProperties;
const ALIGN = new Set(['left', 'right', 'center', 'justify']);
const align = (v: unknown) => (ALIGN.has(String(v)) ? (v as CSSProperties['textAlign']) : undefined);

/** The game text. The application draws it (host.renderWidget); alone it is a placeholder. */
export function Textport({ base }: WidgetProps) {
  return (
    <div {...base} role={base.role ?? 'log'} aria-label={base['aria-label'] ?? 'Game text'}>
      <span className="mw-placeholder">(game text)</span>
    </div>
  );
}

// a click on a text widget the engine listens to, reachable from the keyboard
function clickable({ node, p, fire }: WidgetProps) {
  if (!node.on?.click && !p.click) return {};
  return {
    onClick: () => fire('click'),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      fire('click');
    },
    tabIndex: 0,
    role: 'button',
    'data-clickable': '',
  };
}

export function Text(w: WidgetProps) {
  const { p, base, session, fire } = w;
  return (
    <div
      {...base}
      {...clickable(w)}
      className={`mw-text ${base.className}${p.mono ? ' mw-mono' : ''}`}
      style={merge(base.style, {
        textAlign: align(p.align),
        whiteSpace: p.wrap === false ? 'pre' : 'pre-wrap',
      })}
    >
      <Runs runs={asRuns(p.value ?? p.text)} session={session} onLink={(l) => fire('link', l)} />
    </div>
  );
}

/** A template with {names} and inline {bar value max} gauges. */
export function Rich(w: WidgetProps) {
  const { p, base, vars } = w;
  const parts = text(p.template ?? p.value).split(/(\{bar [^{}]*\})/);
  return (
    <div
      {...base}
      {...clickable(w)}
      className={`mw-text ${base.className}`}
      style={merge(base.style, { whiteSpace: 'pre-wrap' })}
    >
      {parts.map((s, i) => {
        const m = /^\{bar ([^{}]*)\}$/.exec(s);
        if (!m) return <span key={i}>{fill(s, { ...vars, ...p })}</span>;
        const [v, max] = m[1]
          .trim()
          .split(/\s+/)
          .map((a) => num(vars[a] ?? a, NaN));
        const total = Number.isFinite(max) ? max : 100;
        return Number.isFinite(v) ? (
          <meter
            key={i}
            className="mw-inline-bar"
            min={0}
            max={total}
            value={v}
            aria-label={`${v} of ${total}`}
          />
        ) : (
          <span key={i}>{s}</span>
        );
      })}
    </div>
  );
}

const JUSTIFY: Record<string, string> = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };
const BUTTONS = ['LeftButton', 'MidButton', 'RightButton', 'BackButton', 'ForwardButton'];

export function Label(w: WidgetProps) {
  const { node, p, base, session, fire, listens } = w;
  const host = useContext(HostContext);
  const [hover, setHover] = useState(false);
  const moved = useRef(0);
  const img = useImage(session, p.image);
  const over = hover ? qssStyle(asQss(p.hover), (x) => host.resolveImage?.(session, x)) : {};
  const value = (e: MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.round(e.clientX - r.left),
      y: Math.round(e.clientY - r.top),
      button: BUTTONS[e.button] ?? 'LeftButton',
    };
  };
  const send = (name: string) => (e: MouseEvent<HTMLElement>) => fire(name, value(e));
  const shear = list(p.imgShear);
  const transform = [
    p.imgRotate ? `rotate(${num(p.imgRotate, 0)}deg)` : '',
    shear.length === 2 ? `skew(${Math.atan(num(shear[0], 0))}rad, ${Math.atan(num(shear[1], 0))}rad)` : '',
  ].join(' ');
  const click = clickable(w);
  const lines = Array.isArray(p.runs) ? p.runs : null;
  return (
    <div
      {...base}
      {...click}
      className={`mw-text ${base.className}`}
      style={merge(
        base.style,
        {
          display: 'flex',
          flexDirection: 'column',
          justifyContent: p.valign ? JUSTIFY[String(p.valign)] : undefined,
          textAlign: align(p.align),
          cursor:
            typeof p.cursor === 'string' && /^[a-z-]+$/.test(p.cursor)
              ? p.cursor
              : node.on?.click
                ? 'pointer'
                : undefined,
        },
        over,
      )}
      onDoubleClick={listens('dblclick') ? send('dblclick') : undefined}
      onMouseUp={listens('release') ? send('release') : undefined}
      onMouseMove={
        listens('move')
          ? (e) => {
              const now = performance.now();
              if (now - moved.current < 50) return;
              moved.current = now;
              send('move')(e);
            }
          : undefined
      }
      onMouseEnter={(e) => {
        setHover(true);
        if (listens('hover')) send('hover')(e);
      }}
      onMouseLeave={(e) => {
        setHover(false);
        if (listens('leave')) send('leave')(e);
      }}
      onWheel={
        listens('wheel')
          ? (e: WheelEvent<HTMLElement>) =>
              fire('wheel', {
                ...value(e),
                angleDeltaX: Math.round(-e.deltaX),
                angleDeltaY: Math.round(-e.deltaY),
              })
          : undefined
      }
    >
      {img && (
        <span
          className="mw-label-image"
          style={
            p.imgTint
              ? {
                  background: paint(p.imgTint),
                  maskImage: `url("${img}")`,
                  WebkitMaskImage: `url("${img}")`,
                  transform,
                }
              : { backgroundImage: `url("${img}")`, transform }
          }
        />
      )}
      {lines ? (
        lines.map((l, i) => (
          <div key={i} className="mw-line">
            <Runs runs={asRuns(l)} session={session} onLink={(x) => fire('link', x)} />
          </div>
        ))
      ) : (
        <span className="mw-label-text">{text(p.text ?? p.value)}</span>
      )}
    </div>
  );
}

/** Sticks to the end while the reader is at the end. */
function useFollow(on: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    if (on && atEnd.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  });
  return {
    ref,
    onScroll: () => {
      const el = ref.current;
      if (el) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 4;
    },
  };
}

export function Console({ p, base, session, fire }: WidgetProps) {
  const all = list(p.lines);
  const max = num(p.max, 1000);
  const lines = all.slice(-Math.max(1, max));
  const times = list(p.times).slice(-lines.length);
  const follow = useFollow(p.follow !== false);
  return (
    <div
      {...base}
      {...follow}
      role={base.role ?? 'log'}
      aria-live={base['aria-live'] ?? 'off'}
      tabIndex={0}
      style={merge(base.style, {
        background: paint(p.bg),
        fontSize: p.size ? `${num(p.size, 10)}pt` : undefined,
        fontFamily:
          typeof p.font === 'string' && /^[\w -]+$/.test(p.font)
            ? `"${p.font}", var(--mw-font-mono, monospace)`
            : undefined,
        whiteSpace: p.wrap === false ? 'pre' : 'pre-wrap',
        overflowY: p.scrollbar === false ? 'hidden' : 'auto',
      })}
      onMouseUp={() => {
        const s = window.getSelection?.()?.toString();
        if (s) fire('select', s);
      }}
    >
      {lines.map((l, i) => (
        <div key={i} className="mw-line">
          {p.stamps === true && times[i] !== undefined && (
            <span className="mw-stamp">{stamp(times[i])} </span>
          )}
          {text(l) === '' ? (
            <br />
          ) : (
            <Runs runs={asRuns(l)} session={session} onLink={(x) => fire('link', x)} />
          )}
        </div>
      ))}
    </div>
  );
}

const stamp = (v: unknown): string =>
  typeof v === 'number' ? new Date(v < 1e12 ? v * 1000 : v).toLocaleTimeString() : text(v);

export function Log({ p, base, fire }: WidgetProps) {
  const kinds = typeof p.kinds === 'string' ? [p.kinds] : list(p.kinds).map(String);
  const rows = list(p.rows)
    .filter((r) => !kinds.length || !isObj(r) || r.kind === undefined || kinds.includes(String(r.kind)))
    .slice(-clamp(num(p.max, 500), 1, 5000));
  const follow = useFollow(true);
  return (
    <div {...base} {...follow} role={base.role ?? 'log'} aria-live={base['aria-live'] ?? 'polite'}>
      {rows.map((r, i) => {
        const o = isObj(r) ? r : {};
        return (
          <button
            key={i}
            type="button"
            className={`mw-log-row mw-kind-${String(o.kind ?? 'plain').replace(/\W/g, '')}`}
            onClick={() => fire('select', r)}
          >
            {o.time !== undefined && <span className="mw-stamp">{stamp(o.time)} </span>}
            {o.kind !== undefined && <span className="mw-log-kind">{text(o.kind)} </span>}
            {text(r)}
          </button>
        );
      })}
    </div>
  );
}

export function Heading(w: WidgetProps) {
  return (
    <h3 {...w.base} {...clickable(w)} className={`mw-heading ${w.base.className}`}>
      {text(w.p.value)}
    </h3>
  );
}

export function Code(w: WidgetProps) {
  return (
    <pre {...w.base} {...clickable(w)} className={`mw-text ${w.base.className}`}>
      <code>{text(w.p.value)}</code>
    </pre>
  );
}

export function Badge(w: WidgetProps) {
  return (
    <span {...w.base} {...clickable(w)} className={`mw-text ${w.base.className}`}>
      {text(w.p.value)}
    </span>
  );
}

export function Link({ p, base, session, fire }: WidgetProps) {
  const host = useContext(HostContext);
  const href = typeof p.href === 'string' ? p.href : '';
  return (
    <a
      {...base}
      href="#"
      title={base.title ?? (href || text(p.cmd) || undefined)}
      aria-disabled={p.enabled === false || undefined}
      onClick={(e) => {
        e.preventDefault();
        if (p.enabled === false) return;
        if (/^(https?|mailto):/i.test(href)) host.openLink?.(session, href);
        fire('click');
      }}
    >
      {text(p.text) || href || text(p.cmd)}
    </a>
  );
}

/** A status line that goes away after ttl (milliseconds; under 100, seconds). */
export function Notice({ p, base }: WidgetProps) {
  const t = text(p.text);
  const ttl = num(p.ttl, 0);
  const [gone, setGone] = useState('');
  useEffect(() => {
    setGone('');
    if (ttl <= 0) return undefined;
    const timer = setTimeout(() => setGone(t || ' '), ttl < 100 ? ttl * 1000 : ttl);
    return () => clearTimeout(timer);
  }, [t, ttl]);
  // the live region stays when the text goes
  return (
    <div {...base} role={base.role ?? (p.tone === 'alert' ? 'alert' : 'status')}>
      {gone ? null : (
        <span className="mw-notice-text">
          {p.tone === 'alert' ? '! ' : ''}
          {t}
        </span>
      )}
    </div>
  );
}
