// A generic drawing of the widget standard's trees (docs/design/04 and 13 in waypointmu): every
// window a world's window manager arranges for this head, except the console (the output pane
// already is that), as a panel beside the output. It is deliberately plain: containers are flex
// boxes, text widgets text, gauges bars, buttons buttons, and anything else its widget name with
// its label. The full renderer (LCARS frames, the graphics widgets) is phase 2.
import type { ReactNode } from 'react';
import { useModel, treeById } from './store';
import './model.css';
import type { Activation, Layout, Node, Placement } from './types';
import { CONSOLE_WINDOW } from './types';
import { isCmcpWindow } from '../cmcp/adapter';
import { isMudletWindow } from '../mudlet/MudletLayer';
import { focusRing, useDevTools } from '../devtools/store';
import { focusPlace, placePanel } from '../devtools/winnav';
import '../devtools/hints.css';

export type Activate = (session: string, a: Activation) => void;

const text = (v: unknown): string => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object' && 'text' in (v as Record<string, unknown>))
    return text((v as { text: unknown }).text);
  return JSON.stringify(v);
};

const num = (v: unknown, def: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : def;
};

const ROW = new Set(['row']);
const CONTAINERS = new Set([
  'col',
  'row',
  'stack',
  'grid',
  'split',
  'box',
  'scroll',
  'tabs',
  'workspace',
  'dialog',
  'panel',
  'frame',
]);
const TEXTISH = new Set(['label', 'text', 'textport', 'rich', 'code', 'badge', 'notice', 'link']);

/** The windows of a layout that this renderer draws: visible, not the console, not cmcp-0.2's (squatClient's LCARS renderer draws
 * those: cmcp/bridge.ts), in drawing order. */
export function modelWindows(l: Layout | undefined): Placement[] {
  if (!l) return [];
  return (l.arrange?.windows ?? [])
    .filter(
      (p) =>
        !p.hidden &&
        p.window !== CONSOLE_WINDOW &&
        !!l.trees?.[p.window] &&
        !isCmcpWindow(p.window) &&
        !isMudletWindow(p.window), // Mudlet's layer, user windows and toolbars: mudlet/MudletLayer.tsx
    )
    .sort((a, b) => a.layer - b.layer || a.z - b.z);
}

interface NodeProps {
  node: Node;
  tree: string;
  window: string;
  session: string;
  activate: Activate;
}

function NodeView({ node, tree, window, session, activate }: NodeProps): ReactNode {
  const p = node.props ?? {};
  if (node.layout?.hidden) return null;
  if (node.layout?.only && node.layout.only.length > 0 && !node.layout.only.includes('gui')) return null;
  const kids = (node.children ?? []).map((c) => (
    <NodeView key={c.id} node={c} tree={tree} window={window} session={session} activate={activate} />
  ));
  const fire = (event: string, value?: unknown): void =>
    activate(session, { tree, node: node.id, event, window, ...(value === undefined ? {} : { value }) });
  const w = node.widget;
  if (CONTAINERS.has(w) || (kids.length > 0 && !TEXTISH.has(w))) {
    const dir = node.layout?.dir ?? (w === 'split' ? text(p.dir) || 'row' : w);
    const title = text(p.title);
    return (
      <div
        className={`mw-box mw-${w}`}
        data-node={node.id}
        style={{ display: 'flex', flexDirection: ROW.has(dir) ? 'row' : 'column', gap: 4 }}
      >
        {title && <div className="mw-title">{title}</div>}
        {kids}
      </div>
    );
  }
  switch (w) {
    case 'heading':
      return (
        <h3 className="mw-heading" data-node={node.id}>
          {text(p.value)}
        </h3>
      );
    case 'separator':
      return <hr className="mw-sep" />;
    case 'spacer':
      return <div className="mw-spacer" style={{ flex: 1 }} />;
    case 'gauge':
    case 'meter': {
      const max = num(p.max, 100);
      const v = num(p.value, 0);
      const pct = Math.max(0, Math.min(100, max > 0 ? (v / max) * 100 : 0));
      const label = text(p.text);
      return (
        <div
          className="mw-gauge"
          data-node={node.id}
          role="meter"
          aria-valuenow={v}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-label={label || node.id}
        >
          <div className="mw-gauge-fill" style={{ width: `${pct}%` }} />
          <span className="mw-gauge-text">{label ? `${label} ${v}` : `${v}/${max}`}</span>
        </div>
      );
    }
    case 'button':
      return (
        <button
          type="button"
          className="mw-button"
          data-node={node.id}
          disabled={p.enabled === false}
          onClick={() => fire('click')}
        >
          {text(p.text)}
        </button>
      );
    case 'toggle':
      return (
        <label className="mw-toggle" data-node={node.id}>
          <input type="checkbox" checked={!!p.value} onChange={(e) => fire('change', e.target.checked)} />
          {text(p.text)}
        </label>
      );
    case 'kv': {
      const rows =
        p.rows && typeof p.rows === 'object' ? Object.entries(p.rows as Record<string, unknown>) : [];
      return (
        <dl className="mw-kv" data-node={node.id}>
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{text(v)}</dd>
            </div>
          ))}
        </dl>
      );
    }
    default: {
      const t = text(p.text ?? p.value ?? p.label ?? p.alt);
      if (TEXTISH.has(w)) {
        return (
          <div
            className={`mw-text mw-${w}`}
            data-node={node.id}
            onClick={node.on?.click || p.click ? () => fire('click') : undefined}
          >
            {t}
          </div>
        );
      }
      return (
        <div className="mw-unknown" data-node={node.id} title={w}>
          <span className="mw-widget">[{w}]</span> {t}
        </div>
      );
    }
  }
}

/** The world's windows other than the console, or nothing when there are none. They are grouped by
 * the edge the window manager docked them on (docs/design/19: edges, slots, tab groups); a slot
 * with several windows shows a tab strip; every window has a title bar whose buttons are the
 * mouse form of window mode (dock left, right, top, bottom; float; hide). The focused one has the
 * accent outline, window mode's target a dashed one. */
export function ModelWindows({ session, activate }: { session: string; activate: Activate }) {
  const layout = useModel((s) => s.layouts[session]);
  const trees = useModel((s) => s.trees);
  const { focus, hints, arrangeWin, pending } = useDevTools();
  const wins = modelWindows(layout);
  if (!layout || wins.length === 0) return null;
  const ring = focusRing();
  const byEdge = (e: string): Placement[] =>
    wins.filter((p) => (p.edge ?? (p.surface === 'float' ? 'float' : 'right')) === e);
  const section = (p: Placement): ReactNode => {
    const tid = layout.trees?.[p.window] ?? '';
    const t = treeById(trees, tid);
    if (!t?.root) return null;
    const title = layout.titles?.[p.window] || t.surface.title || p.window;
    const place = `win:${p.window}` as const;
    const n = ring.indexOf(place);
    const cls = [
      'model-window',
      `mw-surface-${p.surface}`,
      focus === place ? 'mw-focused' : '',
      arrangeWin === p.window ? 'mw-arrange' : '',
    ].join(' ');
    const btn = (label: string, aria: string, op: string, arg = ''): ReactNode => (
      <button type="button" aria-label={aria} title={aria} onClick={() => placePanel(p.window, op, arg)}>
        {label}
      </button>
    );
    return (
      <section
        key={p.window}
        className={cls}
        aria-label={title}
        data-window={p.window}
        tabIndex={-1}
        onMouseDown={() => focusPlace(place)}
      >
        {p.tabs && p.tabs.length > 1 && (
          <div className="mw-tabs" role="tablist">
            {p.tabs.map((w) => (
              <button
                type="button"
                role="tab"
                key={w}
                aria-selected={w === p.window}
                onClick={() => w !== p.window && placePanel(w, 'tab', p.window)}
              >
                {layout.titles?.[w] || w}
              </button>
            ))}
          </div>
        )}
        <header className="mw-window-title">
          {hints && n > 0 && <span className="mw-badge">{n + 1}</span>}
          <span className="mw-title-text">{title}</span>
          {arrangeWin === p.window && pending && (
            <span className="mw-pending">
              → {pending.op} {pending.arg}
            </span>
          )}
          {btn('◧', 'Dock left', 'dock', 'left')}
          {btn('⬒', 'Dock top', 'dock', 'top')}
          {btn('⬓', 'Dock bottom', 'dock', 'bottom')}
          {btn('◨', 'Dock right', 'dock', 'right')}
          {btn('⧉', 'Float', 'float')}
          {btn('×', 'Hide', 'hide')}
        </header>
        <NodeView node={t.root} tree={tid} window={p.window} session={session} activate={activate} />
      </section>
    );
  };
  const left = byEdge('left');
  const right = byEdge('right');
  const top = byEdge('top');
  const bottom = byEdge('bottom');
  const floats = byEdge('float');
  return (
    <aside className="model-windows" aria-label="Script windows">
      {top.length > 0 && <div className="mw-dock-row mw-edge-top">{top.map(section)}</div>}
      <div className="mw-dock-row">
        {left.length > 0 && <div className="mw-dock-col mw-edge-left">{left.map(section)}</div>}
        {right.length > 0 && <div className="mw-dock-col mw-edge-right">{right.map(section)}</div>}
        {floats.length > 0 && <div className="mw-dock-col mw-floats">{floats.map(section)}</div>}
      </div>
      {bottom.length > 0 && <div className="mw-dock-row mw-edge-bottom">{bottom.map(section)}</div>}
    </aside>
  );
}
