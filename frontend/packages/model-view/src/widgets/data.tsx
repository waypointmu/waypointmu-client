import { useRef, type CSSProperties, type KeyboardEvent } from 'react';
import type { WidgetProps } from '../NodeView';
import { useDialogValue, useSynced } from '../hooks';
import { asQss, qssStyle } from '../qss';
import { paint } from '../theme';
import { clamp, fill, isObj, list, num, text } from '../values';
import { useImage } from './useImage';

const merge = (...s: CSSProperties[]): CSSProperties => Object.assign({}, ...s) as CSSProperties;

const stops = (v: unknown): string | undefined => {
  if (Array.isArray(v)) {
    const cs = v.map((s) => paint(isObj(s) ? s.color : s)).filter(Boolean);
    return cs.length > 1 ? cs.join(', ') : undefined;
  }
  if (isObj(v)) {
    const a = paint(v.from);
    const b = paint(v.to);
    return a && b ? `${a}, ${b}` : undefined;
  }
  return undefined;
};

export function Gauge({ node, p, base, session, fire }: WidgetProps) {
  const min = num(p.min, 0);
  const max = num(p.max, 100);
  const v = num(p.value, 0);
  const frac =
    p.frac !== undefined ? clamp(num(p.frac, 0), 0, 1) : max > min ? clamp((v - min) / (max - min), 0, 1) : 0;
  const orientation = String(p.orientation ?? 'horizontal');
  const dir =
    (p.dir as string) ??
    ({ vertical: 'btt', goofy: 'rtl', batty: 'ttb' } as Record<string, string>)[orientation] ??
    'ltr';
  const vertical = dir === 'btt' || dir === 'ttb';
  const label = text(p.text);
  const shown = /\{(value|max|min|pct)\}/.test(label)
    ? fill(label, { value: v, max, min, pct: Math.round(frac * 100) })
    : label
      ? `${label} ${v}`
      : `${v}/${max}`;
  const name = base['aria-label'] ?? (label || node.id);
  const img = useImage(session, typeof p.fill === 'string' && !paint(p.fill) ? p.fill : undefined);
  const grad = stops(p.gradient);
  const to = { ltr: 'right', rtl: 'left', btt: 'top', ttb: 'bottom' }[dir] ?? 'right';
  const pct = `${frac * 100}%`;
  const filled: CSSProperties = vertical
    ? { left: 0, right: 0, height: pct, ...(dir === 'btt' ? { bottom: 0 } : { top: 0 }) }
    : { top: 0, bottom: 0, width: pct, ...(dir === 'ltr' ? { left: 0 } : { right: 0 }) };
  const low = p.tone ? '' : frac < 0.25 ? ' mw-low' : frac < 0.5 ? ' mw-mid' : '';
  const click = node.on?.click ? () => fire('click') : undefined;
  return (
    <div
      {...base}
      className={`mw-gauge ${base.className}${vertical ? ' mw-vertical' : ''}${low}`}
      style={merge(base.style, qssStyle(asQss(p.back)))}
      role="meter"
      aria-valuenow={v}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={`${v} of ${max}`}
      aria-label={name}
      tabIndex={click ? 0 : undefined}
      onClick={click}
      onKeyDown={(e) => {
        if (click && (e.key === 'Enter' || e.key === ' ')) click();
      }}
    >
      <div
        className="mw-gauge-fill"
        style={merge(
          filled,
          grad ? { background: `linear-gradient(to ${to}, ${grad})` } : {},
          img ? { backgroundImage: `url("${img}")`, backgroundSize: 'cover' } : {},
          qssStyle(asQss(p.front)),
        )}
      />
      <span className="mw-gauge-text">{shown}</span>
    </div>
  );
}

/** A round dial. */
export function Meter({ node, p, base }: WidgetProps) {
  const max = num(p.max, 100);
  const v = num(p.value, 0);
  const frac = max > 0 ? clamp(v / max, 0, 1) : 0;
  const arc = 'M 14.6 85.4 A 50 50 0 1 1 85.4 85.4';
  return (
    <div
      {...base}
      role="meter"
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-label={base['aria-label'] ?? node.id}
    >
      <svg viewBox="-6 -6 112 100" aria-hidden="true">
        <path className="mw-meter-back" d={arc} pathLength={100} />
        <path className="mw-meter-fill" d={arc} pathLength={100} strokeDasharray={`${frac * 100} 100`} />
        <text x="50" y="56" textAnchor="middle">
          {v}
        </text>
      </svg>
      {typeof p.label === 'string' && <span className="mw-meter-label">{p.label}</span>}
    </div>
  );
}

/** A line chart of a series; a single number is added to the series as it changes. */
export function Spark({ node, p, base }: WidgetProps) {
  const samples = clamp(Math.round(num(p.samples, 60)), 2, 2000);
  // idempotent in a render: a value is added once, when it changes
  const history = useRef<{ last: unknown; values: number[] }>({ last: undefined, values: [] });
  const h = history.current;
  if (Array.isArray(p.value)) h.values = p.value.map((x) => num(isObj(x) ? x.value : x, 0));
  else if (p.value !== undefined && p.value !== null && p.value !== h.last)
    h.values = [...h.values.slice(1 - samples), num(p.value, 0)];
  h.last = p.value;
  const series = h.values.slice(-samples);
  const lo = num(p.min, series.length ? Math.min(...series) : 0);
  const hi = num(p.max, series.length ? Math.max(...series) : 1);
  const x = (i: number): number => (series.length > 1 ? (i / (series.length - 1)) * 100 : 50);
  const y = (v: number): number => 38 - (hi > lo ? clamp((v - lo) / (hi - lo), 0, 1) : 0.5) * 36;
  const points = series.map((v, i) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(' ');
  const latest = series.length ? series[series.length - 1] : 0;
  return (
    <div
      {...base}
      role="img"
      aria-label={`${base['aria-label'] ? `${base['aria-label']}: ` : ''}latest ${latest}, range ${lo} to ${hi}`}
    >
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
        {node.widget === 'graph' && series.length > 1 && (
          <polygon className="mw-graph-area" points={`0,40 ${points} 100,40`} />
        )}
        <polyline
          className="mw-graph-line"
          points={series.length === 1 ? `0,${y(latest)} 100,${y(latest)}` : points}
        />
      </svg>
      {node.widget === 'graph' && (
        <>
          <span className="mw-graph-hi">{hi}</span>
          <span className="mw-graph-lo">{lo}</span>
        </>
      )}
    </div>
  );
}

interface Column {
  key: string;
  title: string;
  align?: string;
}

function columnsOf(v: unknown): Column[] {
  return list(v).map((c) =>
    isObj(c)
      ? { key: text(c.key ?? c.title), title: text(c.title ?? c.label ?? c.key), align: text(c.align) }
      : { key: text(c), title: text(c) },
  );
}

const cell = (row: unknown, c: Column, i: number): unknown =>
  Array.isArray(row) ? row[i] : isObj(row) ? row[c.key] : i === 0 ? row : '';

const rowLabel = (row: unknown): string => (Array.isArray(row) ? row.map(text).join('  ') : text(row));

const compare = (a: unknown, b: unknown): number => {
  const x = num(a, NaN);
  const y = num(b, NaN);
  return Number.isFinite(x) && Number.isFinite(y) ? x - y : text(a).localeCompare(text(b));
};

/** list, table and bar-list. Activating a row sends the row itself (its fields fill a command's
 * {name} placeholders): "select" when selectable or listened to, "click" when listened to. */
export function Table({ node, p, base, fire, listens }: WidgetProps) {
  let cols = columnsOf(p.columns);
  const rows = Array.isArray(p.rows)
    ? p.rows
    : isObj(p.rows)
      ? Object.entries(p.rows).map(([k, v]) => (isObj(v) ? { id: k, ...v } : { label: k, value: v }))
      : [];
  const table = node.widget === 'table';
  const bars = node.widget === 'bar-list';
  if (table && cols.length === 0) {
    const first = rows[0];
    if (Array.isArray(first)) cols = first.map((_, i) => ({ key: String(i), title: '' }));
    else if (isObj(first)) cols = Object.keys(first).map((k) => ({ key: k, title: k }));
    else cols = [{ key: '', title: '' }];
  }
  const given = isObj(p.sort)
    ? { key: text(p.sort.key ?? p.sort.column), desc: p.sort.desc === true || p.sort.dir === 'desc' }
    : { key: text(p.sort).replace(/^-/, ''), desc: text(p.sort).startsWith('-') };
  const [sort, setSort] = useSynced(given);
  const [selected, setSelected] = useSynced<number | null>(null);
  const order = rows.map((_, i) => i);
  if (sort.key) {
    const ci = Math.max(
      0,
      cols.findIndex((c) => c.key === sort.key),
    );
    const c = cols[ci] ?? { key: sort.key, title: sort.key };
    order.sort((a, b) => compare(cell(rows[a], c, ci), cell(rows[b], c, ci)) * (sort.desc ? -1 : 1));
  }
  const active = p.enabled !== false && (p.selectable === true || listens('select') || listens('click'));
  useDialogValue(node.id, 'index', selected ?? undefined);
  const choose = (i: number): void => {
    if (!active) return;
    setSelected(i);
    if (p.selectable === true || listens('select')) fire('select', rows[i]);
    if (listens('click')) fire('click', rows[i]);
  };
  const keys = (e: KeyboardEvent<HTMLElement>, i: number): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(i);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next =
        e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
      (next as HTMLElement | null)?.focus();
    }
  };
  const rowProps = (i: number, n: number) => ({
    'aria-selected': active ? selected === i : undefined,
    tabIndex: active ? ((selected ?? order[0]) === i || (selected === null && n === 0) ? 0 : -1) : undefined,
    onClick: () => choose(i),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => keys(e, i),
  });

  if (table) {
    return (
      <div {...base}>
        <table role={active ? 'grid' : undefined} aria-label={base['aria-label']}>
          {cols.some((c) => c.title) && (
            <thead>
              <tr>
                {cols.map((c) => (
                  <th
                    key={c.key}
                    aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}
                    style={{ textAlign: (c.align || undefined) as CSSProperties['textAlign'] }}
                  >
                    <button
                      type="button"
                      onClick={() => setSort({ key: c.key, desc: sort.key === c.key && !sort.desc })}
                    >
                      {c.title}
                      {sort.key === c.key ? (sort.desc ? ' ▾' : ' ▴') : ''}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {order.map((i, n) => (
              <tr key={i} {...rowProps(i, n)}>
                {cols.map((c, ci) => (
                  <td key={c.key} style={{ textAlign: (c.align || undefined) as CSSProperties['textAlign'] }}>
                    {text(cell(rows[i], c, ci))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const valueOf = (r: unknown): number =>
    num(isObj(r) ? (r.value ?? r.count) : Array.isArray(r) ? r[1] : r, 0);
  const top = bars
    ? Math.max(1e-9, ...rows.map((r) => (isObj(r) && r.max !== undefined ? 0 : valueOf(r))))
    : 1;
  return (
    <ul {...base} role={base.role ?? (active ? 'listbox' : 'list')}>
      {order.map((i, n) => {
        const r = rows[i];
        const label = bars
          ? text(isObj(r) ? (r.label ?? r.name ?? r.text ?? r.id) : Array.isArray(r) ? r[0] : r)
          : cols.length
            ? cols.map((c, ci) => text(cell(r, c, ci))).join('  ')
            : rowLabel(r);
        const max = isObj(r) && r.max !== undefined ? num(r.max, 100) : top;
        return (
          <li key={i} role={active ? 'option' : undefined} {...rowProps(i, n)}>
            {bars && (
              <span
                className="mw-bar"
                aria-hidden="true"
                style={{
                  width: `${clamp(valueOf(r) / (max || 1), 0, 1) * 100}%`,
                  background: paint(isObj(r) ? (r.color ?? r.tone) : undefined),
                }}
              />
            )}
            <span className="mw-row-label">{label}</span>
            {bars && <span className="mw-row-value">{valueOf(r)}</span>}
          </li>
        );
      })}
    </ul>
  );
}

interface Branch {
  id: string;
  label: string;
  kids: Branch[];
  open: boolean;
  raw: unknown;
}

function branches(v: unknown, path: string): Branch[] {
  return list(v).map((n, i) => {
    const o = isObj(n) ? n : {};
    const label = text(n);
    const id = text(o.id ?? o.key) || `${path}${label || i}`;
    return {
      id,
      label,
      kids: branches(o.children ?? o.nodes ?? o.items, `${id}/`),
      open: o.expanded === true || o.open === true,
      raw: n,
    };
  });
}

export function Tree({ p, base, fire }: WidgetProps) {
  const nodes = branches(p.nodes, '');
  const initial: string[] = [];
  const walk = (bs: Branch[]): void => {
    for (const b of bs) {
      if (p.expanded === true || b.open || list(p.expanded).includes(b.id)) initial.push(b.id);
      walk(b.kids);
    }
  };
  walk(nodes);
  const [open, setOpen] = useSynced(initial);
  const [selected, setSelected] = useSynced<string | null>(null);
  const toggle = (b: Branch): void => {
    const was = open.includes(b.id);
    setOpen(was ? open.filter((x) => x !== b.id) : [...open, b.id]);
    fire('toggle', { id: b.id, expanded: !was });
  };
  const draw = (bs: Branch[], level: number) => (
    <ul role={level === 1 ? 'tree' : 'group'}>
      {bs.map((b) => {
        const has = b.kids.length > 0;
        const isOpen = open.includes(b.id);
        return (
          <li
            key={b.id}
            role="treeitem"
            aria-level={level}
            aria-expanded={has ? isOpen : undefined}
            aria-selected={selected === b.id}
          >
            <div className="mw-tree-row">
              {has ? (
                <button
                  type="button"
                  className="mw-twist"
                  aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${b.label}`}
                  onClick={() => toggle(b)}
                >
                  {isOpen ? '▾' : '▸'}
                </button>
              ) : (
                <span className="mw-twist" aria-hidden="true" />
              )}
              <button
                type="button"
                className="mw-tree-label"
                onClick={() => {
                  setSelected(b.id);
                  fire('select', b.raw);
                }}
                onKeyDown={(e) => {
                  if (has && ((e.key === 'ArrowRight' && !isOpen) || (e.key === 'ArrowLeft' && isOpen))) {
                    e.preventDefault();
                    toggle(b);
                  }
                }}
              >
                {b.label}
              </button>
            </div>
            {has && isOpen && draw(b.kids, level + 1)}
          </li>
        );
      })}
    </ul>
  );
  return <div {...base}>{draw(nodes, 1)}</div>;
}

export function pairs(v: unknown): [string, unknown][] {
  if (isObj(v)) return Object.entries(v);
  return list(v).map((r, i) => {
    if (Array.isArray(r)) return [text(r[0]), r[1]];
    if (isObj(r)) return [text(r.key ?? r.k ?? r.label ?? r.name), r.value ?? r.v];
    return [String(i + 1), r];
  });
}

export function Kv({ p, base }: WidgetProps) {
  return (
    <dl {...base} className={`mw-kv ${base.className}`}>
      {pairs(p.rows).map(([k, v], i) => (
        <div key={`${k}-${i}`}>
          <dt>{k}</dt>
          <dd>{text(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A CMCP domain widget without a drawing of its own (the application can draw them through
 * host.renderWidget): its name and its data as text. */
export function Cmcp({ node, p, base, fire, listens, children }: WidgetProps) {
  const skip = new Set([
    'label',
    'tip',
    'style',
    'a11y',
    'live',
    'tone',
    'drawn',
    'anim',
    'variants',
    'vars',
    'scope',
    'role',
  ]);
  const data = Object.entries(p).filter(([k]) => !skip.has(k));
  return (
    <div
      {...base}
      className={`mw-cmcp ${base.className}`}
      role={base.role ?? 'group'}
      aria-label={text(p.label) || node.widget}
    >
      <div className="mw-title">{text(p.label) || node.widget.slice('cmcp.'.length)}</div>
      <dl className="mw-kv">
        {data.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{Array.isArray(v) ? v.map(text).join(', ') : text(v)}</dd>
          </div>
        ))}
      </dl>
      {listens('click') && (
        <button type="button" className="mw-button" onClick={() => fire('click')}>
          Activate
        </button>
      )}
      {children('col')}
    </div>
  );
}
