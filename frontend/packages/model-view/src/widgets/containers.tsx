import {
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { WidgetProps } from '../NodeView';
import { containerStyle, dirOf, frOf, effLayout, shown } from '../layout';
import { paint } from '../theme';
import { useSynced } from '../hooks';
import { clamp, fill, isObj, list, num, text } from '../values';
import { useImage } from './useImage';

const merge = (...s: CSSProperties[]): CSSProperties => Object.assign({}, ...s) as CSSProperties;

export function Group({ node, p, base, children }: WidgetProps) {
  const dir = dirOf(node);
  const title = text(p.title);
  return (
    <div
      {...base}
      className={`mw-box ${base.className}`}
      style={merge(base.style, containerStyle(node, dir))}
    >
      {title && <div className="mw-title">{title}</div>}
      {children(dir)}
    </div>
  );
}

export function Box({ node, p, base, fire, children }: WidgetProps) {
  const dir = dirOf(node);
  const title = text(p.title);
  const collapsible = p.collapsible === true;
  const [open, setOpen] = useSynced(p.open !== false);
  const border = text(p.border);
  return (
    <div
      {...base}
      role={base.role ?? 'group'}
      aria-label={base['aria-label'] ?? (title || undefined)}
      className={`mw-box ${base.className}${border ? ` mw-border-${border}` : ''}`}
      style={merge(base.style, { display: 'flex', flexDirection: 'column' })}
    >
      {(title || collapsible) &&
        (collapsible ? (
          <button
            type="button"
            className="mw-title mw-fold"
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
              fire('toggle', !open);
            }}
          >
            <span aria-hidden="true">{open ? '▾' : '▸'}</span> {title}
          </button>
        ) : (
          <div className="mw-title">{title}</div>
        ))}
      {(!collapsible || open) && (
        <div
          className="mw-box-body"
          style={merge(containerStyle(node, dir), { flex: '1 1 auto', minHeight: 0 })}
        >
          {children(dir)}
        </div>
      )}
    </div>
  );
}

export function Tabs({ node, p, base, fire, children }: WidgetProps) {
  const kids = (node.children ?? []).filter((c) => shown(effLayout(c.layout)));
  const fromProp = (v: unknown): number => {
    const i = typeof v === 'number' ? v : kids.findIndex((k) => k.id === v);
    return clamp(i, 0, Math.max(0, kids.length - 1));
  };
  const [sel, setSel] = useSynced(fromProp(p.selected));
  const at = clamp(sel, 0, Math.max(0, kids.length - 1));
  const name = (i: number): string => text(kids[i].props?.label ?? kids[i].props?.title) || kids[i].id;
  const pick = (i: number): void => {
    setSel(i);
    fire('select', { id: kids[i].id, index: i, label: name(i) });
  };
  const key = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const i = (at + (e.key === 'ArrowRight' ? 1 : -1) + kids.length) % kids.length;
    pick(i);
    (e.currentTarget.children[i] as HTMLElement | undefined)?.focus();
  };
  return (
    <div {...base} style={merge(base.style, { display: 'flex', flexDirection: 'column' })}>
      <div className="mw-tablist" role="tablist" onKeyDown={key}>
        {kids.map((k, i) => (
          <button
            key={k.id}
            type="button"
            role="tab"
            aria-selected={i === at}
            tabIndex={i === at ? 0 : -1}
            onClick={() => pick(i)}
          >
            {name(i)}
          </button>
        ))}
      </div>
      <div
        className="mw-tabpanel"
        role="tabpanel"
        style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}
      >
        {kids[at] ? children('col', [kids[at]]) : null}
      </div>
    </div>
  );
}

export function Split({ node, p, base, fire, children }: WidgetProps) {
  const row = dirOf(node) !== 'col';
  const kids = (node.children ?? []).filter((c) => shown(effLayout(c.layout)));
  const [ratio, setRatio] = useSynced(clamp(num(p.ratio, 0.5), 0.05, 0.95));
  const ref = useRef<HTMLDivElement>(null);
  const resizable = p.resizable !== false;
  const sized = kids.some((k) => {
    const l = effLayout(k.layout);
    const main = row ? l.w : l.h;
    return main || frOf(l, main);
  });
  const two = kids.length === 2 && (p.ratio !== undefined || !sized);
  const set = (r: number): void => {
    const v = Math.round(clamp(r, 0.05, 0.95) * 1000) / 1000;
    setRatio(v);
    fire('resize', { ratio: v });
  };
  const down = (e: PointerEvent<HTMLDivElement>): void => {
    if (!resizable || !ref.current) return;
    e.preventDefault();
    const box = ref.current.getBoundingClientRect();
    const at = (x: PointerEvent | globalThis.PointerEvent): number =>
      row ? (x.clientX - box.left) / (box.width || 1) : (x.clientY - box.top) / (box.height || 1);
    const move = (ev: globalThis.PointerEvent): void => setRatio(clamp(at(ev), 0.05, 0.95));
    const up = (ev: globalThis.PointerEvent): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      set(at(ev));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const style = merge(base.style, { display: 'flex', flexDirection: row ? 'row' : 'column' });
  if (!two) {
    return (
      <div {...base} style={merge(style, containerStyle(node, row ? 'row' : 'col'))}>
        {children(row ? 'row' : 'col')}
      </div>
    );
  }
  return (
    <div {...base} ref={ref} style={style}>
      <div className="mw-pane" style={{ flex: `${ratio} 1 0px` }}>
        {children('col', [kids[0]])}
      </div>
      <div
        className={`mw-splitter mw-splitter-${row ? 'v' : 'h'}`}
        role="separator"
        aria-orientation={row ? 'vertical' : 'horizontal'}
        aria-valuenow={Math.round(ratio * 100)}
        tabIndex={resizable ? 0 : undefined}
        onPointerDown={down}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -0.05, ArrowUp: -0.05, ArrowRight: 0.05, ArrowDown: 0.05 }[e.key];
          if (!resizable || step === undefined) return;
          e.preventDefault();
          set(ratio + step);
        }}
      />
      <div className="mw-pane" style={{ flex: `${1 - ratio} 1 0px` }}>
        {children('col', [kids[1]])}
      </div>
    </div>
  );
}

export function Scroll({ node, p, base, children }: WidgetProps) {
  const ref = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    if (p.follow === true && atEnd.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  });
  const dir = dirOf(node);
  return (
    <div
      {...base}
      ref={ref}
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 4;
      }}
      style={merge(base.style, containerStyle(node, dir), { overflow: 'auto', minHeight: 0 })}
    >
      {children(dir)}
    </div>
  );
}

export function Spacer({ base }: WidgetProps) {
  return <div {...base} aria-hidden="true" />;
}

export function Separator({ base }: WidgetProps) {
  return <hr {...base} />;
}

/** Children at their own places over the area, with an inset and background of its own. */
export function Layer({ node, p, base, session, children }: WidgetProps) {
  const img = useImage(session, p.image);
  const inset = isObj(p.inset) ? p.inset : {};
  const dir = dirOf(node);
  return (
    <div
      {...base}
      style={merge(
        base.style,
        containerStyle(node, dir),
        {
          padding: `${num(inset.top, 0)}px ${num(inset.right, 0)}px ${num(inset.bottom, 0)}px ${num(inset.left, 0)}px`,
          background: paint(p.bg),
        },
        img ? { backgroundImage: `url("${img}")`, backgroundSize: '100% 100%' } : {},
      )}
    >
      {children(dir)}
    </div>
  );
}

const NAV_ROLES = ['secondary', 'tertiary', 'quaternary', 'accent'];

/** Themed chrome: elbows, top and bottom bands, a nav column and the LOG pill. */
export function Frame({ node, p, base, vars, fire, children }: WidgetProps) {
  const elbows = list(p.elbows).map(String);
  const nav = list(p.nav).filter(isObj);
  const current = text(p.current);
  const [expanded, setExpanded] = useSynced(p.expanded === true);
  const band = (edge: 'top' | 'bottom') => {
    const segs = list(p[edge]).map((s) => fill(text(s), vars));
    const left = elbows.includes(edge === 'top' ? 'tl' : 'bl');
    const right = elbows.includes(edge === 'top' ? 'tr' : 'br');
    const log = edge === 'bottom' && p.log === true;
    if (!segs.length && !left && !right && !log) return null;
    return (
      <div
        className={`mw-frame-band mw-frame-${edge}${left ? ' mw-elbow-left' : ''}${right ? ' mw-elbow-right' : ''}`}
      >
        {segs.map((s, i) => (
          <span key={i} className="mw-frame-seg">
            {s}
          </span>
        ))}
        {log && (
          <button
            type="button"
            className="mw-log-pill"
            aria-pressed={expanded}
            onClick={() => {
              setExpanded(!expanded);
              fire('click', { log: true, expanded: !expanded });
            }}
          >
            LOG - {expanded ? 'SHRINK' : 'EXPAND'}
          </button>
        )}
      </div>
    );
  };
  const dir = dirOf(node);
  return (
    <div {...base} style={merge(base.style, { display: 'flex', flexDirection: 'column' })}>
      {band('top')}
      <div className="mw-frame-mid">
        {nav.length > 0 && (
          <nav className="mw-frame-nav">
            {nav.map((n, i) => {
              const show = text(n.show);
              return (
                <button
                  key={i}
                  type="button"
                  aria-current={!!current && show === current ? 'page' : undefined}
                  style={{ background: paint(NAV_ROLES[i % 4]) }}
                  onClick={() => fire('select', show || text(n.label))}
                >
                  {text(n.label)}
                </button>
              );
            })}
          </nav>
        )}
        <div className="mw-frame-content" style={containerStyle(node, dir)}>
          {children(dir)}
        </div>
      </div>
      {band('bottom')}
    </div>
  );
}

/** A widget this renderer's catalogue does not have (a newer engine). */
export function Unknown({ node, p, base, children }: WidgetProps) {
  useEffect(() => {
    console.warn(`model-view: unknown widget "${node.widget}"`);
  }, [node.widget]);
  const t = text(p.text ?? p.value ?? p.alt);
  return (
    <div {...base} className={`mw-unknown ${base.className}`} title={node.widget}>
      <span className="mw-widget">[{node.widget}]</span> {t}
      {children('col')}
    </div>
  );
}
