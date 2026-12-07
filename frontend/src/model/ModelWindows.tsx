// A generic drawing of the widget standard's trees (docs/design/04 and 13 in waypointmu): every
// window a world's window manager arranges for this head, except the console (the output pane
// already is that), as a panel docked around the output or floating over it (DockFrame). It is deliberately plain: containers are flex
// boxes, text widgets text, gauges bars, buttons buttons, and anything else its widget name with
// its label. The full renderer (LCARS frames, the graphics widgets) is phase 2.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { poppedKey, useModel, treeById } from './store';
import './model.css';
import type { Activation, Layout, Node, Placement, Rect } from './types';
import { CONSOLE_WINDOW } from './types';
import type { PanelView } from '../api/types';
import { isCmcpWindow } from '../cmcp/adapter';
import { isMudletWindow } from '../mudlet/MudletLayer';
import { focusRing, useDevTools } from '../devtools/store';
import { focusPlace, placePanel, popOutPanel } from '../devtools/winnav';
import { useHints } from '../devtools/hints';
import { useUi } from '../state/stores';
import { PanelMenu } from './PanelMenu';
import {
  EDGES,
  HANDLES,
  dragBox,
  dropAt,
  edgeFrac,
  edgeOf,
  floatFrac,
  fracArg,
  grid,
  pxToCells,
  sizeLabel,
  type Drop,
  type DropRect,
  type Edge,
  type Handle,
} from './dock';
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
 * those: cmcp/bridge.ts), not popped out into a window of their own, in drawing order. */
export function modelWindows(l: Layout | undefined): Placement[] {
  if (!l) return [];
  const popped = useModel.getState().popped;
  return (l.arrange?.windows ?? [])
    .filter(
      (p) =>
        !p.hidden &&
        !popped.includes(poppedKey(l.session, p.window)) &&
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

interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Pictures at places with click areas (a canvas with layers: compiled art, waypointmu ui/mudart).
 * An SVG is shown as an image, so it runs no script and fetches nothing; kept in proportion. */
function CanvasView({
  node,
  kids,
  fire,
}: {
  node: Node;
  kids: ReactNode[];
  fire: (event: string, value?: unknown) => void;
}): ReactNode {
  const p = node.props ?? {};
  const vb = Array.isArray(p.viewBox) ? p.viewBox.map((v) => num(v, 0)) : [];
  const [vx = 0, vy = 0, vw = 0, vh = 0] = vb;
  if (vw <= 0 || vh <= 0) return null;
  const at = (a: Area) => ({
    position: 'absolute' as const,
    left: `${((a.x - vx) / vw) * 100}%`,
    top: `${((a.y - vy) / vh) * 100}%`,
    width: `${(a.w / vw) * 100}%`,
    height: `${(a.h / vh) * 100}%`,
  });
  const layers = p.layers as (Area & { key: string; svg?: string; png?: string })[];
  const hits = (Array.isArray(p.hits) ? p.hits : []) as (Area & Record<string, unknown>)[];
  const boxes = (p.boxes ?? {}) as Record<string, number[]>;
  return (
    <div
      className="mw-canvas"
      data-node={node.id}
      role="group"
      aria-label={text(p.alt) || undefined}
      style={{ position: 'relative', width: '100%', aspectRatio: `${vw} / ${vh}` }}
    >
      {layers.map((l) => {
        const src = l.svg
          ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(l.svg)}`
          : l.png?.startsWith('data:image/png;')
            ? l.png
            : '';
        return src ? (
          <img key={l.key} src={src} alt="" draggable={false} style={{ ...at(l), objectFit: 'fill' }} />
        ) : null;
      })}
      {hits.map((h, i) => (
        <button
          key={i}
          type="button"
          className="mw-hit"
          aria-label={text(h.name) || text(h.key) || text(h.ref)}
          style={{ ...at(h), background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}
          onClick={(e) => {
            // where in the drawing's units the click was (the area's corner for a keyboard press)
            const r = e.currentTarget.getBoundingClientRect();
            const fx = r.width > 0 && e.detail > 0 ? (e.clientX - r.left) / r.width : 0;
            const fy = r.height > 0 && e.detail > 0 ? (e.clientY - r.top) / r.height : 0;
            const value = { ref: h.ref, key: h.key, value: h.value, repeat: h.rows };
            fire('hit', { ...value, x: h.x + fx * h.w, y: h.y + fy * h.h });
          }}
        />
      ))}
      {(node.children ?? []).map((c, i) => {
        const b = c.layout?.anchor ? boxes[c.layout.anchor] : undefined;
        return b ? (
          <div key={c.id} style={at({ x: b[0] ?? 0, y: b[1] ?? 0, w: b[2] ?? 0, h: b[3] ?? 0 })}>
            {kids[i]}
          </div>
        ) : (
          kids[i]
        );
      })}
    </div>
  );
}

export function NodeView({ node, tree, window, session, activate }: NodeProps): ReactNode {
  const p = node.props ?? {};
  if (node.layout?.hidden) return null;
  if (node.layout?.only && node.layout.only.length > 0 && !node.layout.only.includes('gui')) return null;
  const kids = (node.children ?? []).map((c) => (
    <NodeView key={c.id} node={c} tree={tree} window={window} session={session} activate={activate} />
  ));
  const fire = (event: string, value?: unknown): void =>
    activate(session, { tree, node: node.id, event, window, ...(value === undefined ? {} : { value }) });
  const w = node.widget;
  if (w === 'canvas' && Array.isArray(p.layers)) {
    return <CanvasView node={node} kids={kids} fire={fire} />;
  }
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

/** The world's attention flag and state for a window (model.panels). */
export function panelView(session: string, window: string): PanelView | undefined {
  return useModel.getState().panels[session]?.find((p) => p.window === window);
}

/** The mark after a title: • new content, ◆ a request (or a pending panel), urgent in the alert role. */
export function attentionMark(v: PanelView | undefined): { mark: string; cls: string; label: string } | null {
  if (!v) return null;
  if (v.attention === 'urgent') return { mark: '◆', cls: 'mw-attn-urgent', label: v.attentionText || 'urgent' };
  if (v.attention === 'request' || v.state === 'pending')
    return { mark: '◆', cls: 'mw-attn-request', label: v.attentionText || 'wants to show' };
  if (v.attention === 'activity') return { mark: '•', cls: 'mw-attn-activity', label: 'new content' };
  return null;
}

type Drag =
  | { kind: 'title'; window: string; float: boolean; x0: number; y0: number; x: number; y: number; moved: boolean; from: Rect }
  | { kind: 'edge'; edge: Edge; window: string; px0: number; x0: number; y0: number; px: number }
  | { kind: 'resize'; window: string; handle: Handle; x0: number; y0: number; x: number; y: number; from: Rect };

const reduced = (): boolean =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * A world's panels around its output (19 §1): side docks the full height, top and bottom docks
 * between them, floats as free boxes over everything. A slot holding several windows shows a tab
 * strip; every window has a title bar (drag it to a drop target to re-dock, float or join tabs;
 * drag a float's to move it) whose buttons are the mouse form of window mode. Dividers and a
 * float's edges and corners resize (double-click a divider for the default 25%; Esc cancels any
 * drag). The focused panel has the accent outline, window mode's target a dashed one; attention
 * shows as • or ◆ after the title. Pending panels (ui_place ask) are listed above with Show,
 * Always for this package and Not now.
 */
export function DockFrame({
  session,
  activate,
  main,
}: {
  session: string;
  activate: Activate;
  main: ReactNode;
}) {
  const layout = useModel((s) => s.layouts[session]);
  const trees = useModel((s) => s.trees);
  const panels = useModel((s) => s.panels[session]);
  useModel((s) => s.popped);
  const { focus, hints, arrangeWin, pending, menu } = useDevTools();
  const frame = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const wins = modelWindows(layout);

  // a drag the engine's window manager can do is done by its gesture model (wm.BeginDrag, 16 4.9:
  // minimum sizes, the column floor, what a locked window allows); otherwise the window places it
  const viaWM = (window: string, zone: string, dx: number, dy: number, fallback: () => void): void => {
    const engine = useUi.getState().engine;
    if (!engine) return fallback();
    void engine.panelDrag(session, window, zone, dx, dy).catch(fallback);
  };

  // the drag follows the pointer anywhere in the window; Esc puts everything back
  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent): void => {
      const d = dragRef.current;
      if (!d || !layout) return;
      if (d.kind === 'edge') {
        const side = d.edge === 'left' || d.edge === 'right';
        const delta = side ? e.clientX - d.x0 : e.clientY - d.y0;
        const sign = d.edge === 'left' || d.edge === 'top' ? 1 : -1;
        const fr = frame.current?.getBoundingClientRect();
        const whole = fr ? (side ? fr.width : fr.height) : 1;
        const px = Math.max(40, Math.min(whole * 0.9, d.px0 + sign * delta));
        const g = grid(layout);
        const cells = pxToCells(px, whole, side ? g.w : g.h);
        useHints.getState().setDrag(sizeLabel(d.edge, cells, px / whole));
        setDrag({ ...d, px });
      } else {
        const moved = d.kind === 'resize' || d.moved || Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) > 4;
        setDrag({ ...d, x: e.clientX, y: e.clientY, ...(d.kind === 'title' ? { moved } : {}) } as Drag);
      }
    };
    const up = (e: PointerEvent): void => {
      const d = dragRef.current;
      setDrag(null);
      useHints.getState().setDrag('');
      if (!d || !layout) return;
      const fr = frame.current?.getBoundingClientRect();
      if (!fr) return;
      const g = grid(layout);
      if (d.kind !== 'title' && e.clientX === d.x0 && e.clientY === d.y0) return; // a click, not a drag
      if (d.kind === 'edge') {
        const side = d.edge === 'left' || d.edge === 'right';
        const cells = pxToCells(d.px, side ? fr.width : fr.height, side ? g.w : g.h);
        const ddx = ((e.clientX - d.x0) / fr.width) * g.w;
        const ddy = ((e.clientY - d.y0) / fr.height) * g.h;
        viaWM(d.window, 'divider', ddx, ddy, () => placePanel(d.window, 'depth', String(cells)));
        return;
      }
      const dx = (e.clientX - d.x0) / fr.width;
      const dy = (e.clientY - d.y0) / fr.height;
      if (d.kind === 'resize') {
        const box = fracArg(dragBox(d.from, dx, dy, d.handle));
        viaWM(d.window, d.handle, dx * g.w, dy * g.h, () => placePanel(d.window, 'float', box));
        return;
      }
      if (!d.moved) return;
      const drop = dropAt(fr, e.clientX, e.clientY, titleRects(frame.current, d.window));
      if (drop?.op === 'dock') placePanel(d.window, 'dock', drop.edge);
      else if (drop?.op === 'tab') placePanel(d.window, 'tab', drop.window);
      else if (d.float) {
        const box = fracArg(dragBox(d.from, dx, dy));
        viaWM(d.window, 'title', dx * g.w, dy * g.h, () => placePanel(d.window, 'float', box));
      }
      else if (drop?.op === 'float') {
        const w = 0.4;
        const h = 0.4;
        const x = (e.clientX - fr.left) / fr.width - w / 2;
        const y = (e.clientY - fr.top) / fr.height - h / 2;
        placePanel(d.window, 'float', fracArg({ X: x, Y: y, W: w, H: h }));
      } // a docked panel released elsewhere stays where it was
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setDrag(null);
      useHints.getState().setDrag('');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key, true);
    };
  }, [drag !== null, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!layout) return <>{main}</>;
  const ring = focusRing();
  const g = grid(layout);
  const onEdge = (e: Edge | 'float'): Placement[] => wins.filter((p) => edgeOf(p) === e);
  const titleOf = (w: string): string => {
    const t = treeById(trees, layout.trees?.[w] ?? '');
    return layout.titles?.[w] || t?.surface.title || w;
  };

  const startTitle = (e: React.PointerEvent, p: Placement): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const fl = edgeOf(p) === 'float';
    setDrag({ kind: 'title', window: p.window, float: fl, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, from: floatFrac(layout, p) });
  };

  const section = (p: Placement, style?: React.CSSProperties): ReactNode => {
    const tid = layout.trees?.[p.window] ?? '';
    const t = treeById(trees, tid);
    if (!t?.root) return null;
    const title = titleOf(p.window);
    const place = `win:${p.window}` as const;
    const n = ring.indexOf(place);
    const fl = edgeOf(p) === 'float';
    const pv = panels?.find((v) => v.window === p.window);
    const mark = attentionMark(pv);
    // the window's chrome (WindowSpec.Chrome) and lock (Movable, Resizable): an adjustable's lock styles
    const chrome = pv?.chrome ?? '';
    const titled = chrome === '' || chrome === 'title';
    const edged = (chrome === '' || chrome === 'border') && !pv?.noResize;
    const movable = !pv?.fixed;
    const dragging = drag?.kind !== 'edge' && drag?.window === p.window;
    let box = style;
    if (fl && drag && drag.kind !== 'edge' && drag.window === p.window && (drag.kind === 'resize' || drag.moved)) {
      const fr = frame.current?.getBoundingClientRect();
      if (fr) {
        const r = dragBox(drag.from, (drag.x - drag.x0) / fr.width, (drag.y - drag.y0) / fr.height, drag.kind === 'resize' ? drag.handle : undefined);
        box = { ...style, left: `${r.X * 100}%`, top: `${r.Y * 100}%`, width: `${r.W * 100}%`, height: `${r.H * 100}%` };
      }
    }
    const cls = [
      'model-window',
      `mw-surface-${p.surface}`,
      focus === place ? 'mw-focused' : '',
      arrangeWin === p.window ? 'mw-arrange' : '',
      dragging ? 'mw-dragging' : '',
      mark?.cls === 'mw-attn-urgent' ? 'mw-urgent' : '',
      chrome ? `mw-chrome-${chrome}` : '',
    ].join(' ');
    const btn = (label: string, aria: string, run: () => void): ReactNode => (
      <button type="button" aria-label={aria} title={aria} onClick={run}>
        {label}
      </button>
    );
    const place1 = (op: string, arg = '') => () => placePanel(p.window, op, arg);
    return (
      <section
        key={p.window}
        className={cls}
        aria-label={title}
        role="region"
        data-window={p.window}
        tabIndex={-1}
        style={box}
        onMouseDown={() => focusPlace(place)}
      >
        {p.tabs && p.tabs.length > 1 && (
          <div className="mw-tabs" role="tablist">
            {p.tabs.map((w) => {
              const tm = attentionMark(panels?.find((v) => v.window === w));
              return (
                <button
                  type="button"
                  role="tab"
                  key={w}
                  aria-selected={w === p.window}
                  onClick={() => w !== p.window && placePanel(w, 'tab', p.window)}
                >
                  {titleOf(w)}
                  {tm && w !== p.window && (
                    <span className={`mw-attn ${tm.cls}`} title={tm.label} aria-label={tm.label}>
                      {tm.mark}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
        {titled && (
          <header className="mw-window-title" onPointerDown={(e) => movable && startTitle(e, p)}>
            {hints && n > 0 && (
              <span className="mw-badge" aria-hidden="true">
                {n + 1}
              </span>
            )}
            <span className="mw-title-text">{title}</span>
            {mark && (
              <span className={`mw-attn ${mark.cls}`} title={mark.label} aria-label={mark.label}>
                {mark.mark}
              </span>
            )}
            {arrangeWin === p.window && pending && (
              <span className="mw-pending">
                → {pending.op} {pending.arg}
              </span>
            )}
            {movable && (
              <>
                {btn('◧', 'Dock left', place1('dock', 'left'))}
                {btn('⬒', 'Dock top', place1('dock', 'top'))}
                {btn('⬓', 'Dock bottom', place1('dock', 'bottom'))}
                {btn('◨', 'Dock right', place1('dock', 'right'))}
                {btn('⧉', 'Float', place1('float'))}
              </>
            )}
            {btn('⇱', 'Pop out', () => popOutPanel(session, p.window, title))}
            {btn('×', 'Hide', place1('hide'))}
          </header>
        )}
        {menu && focus === place && <PanelMenu session={session} window={p.window} title={title} />}
        <div className="mw-body">
          <NodeView node={t.root} tree={tid} window={p.window} session={session} activate={activate} />
        </div>
        {fl &&
          edged &&
          HANDLES.map((h) => (
            <span
              key={h}
              className={`mw-handle mw-handle-${h}`}
              aria-hidden="true"
              onPointerDown={(e) => {
                e.stopPropagation();
                setDrag({ kind: 'resize', window: p.window, handle: h, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, from: floatFrac(layout, p) });
              }}
            />
          ))}
      </section>
    );
  };

  const dock = (e: Edge): ReactNode => {
    const ws = onEdge(e);
    if (ws.length === 0) return null;
    const side = e === 'left' || e === 'right';
    const frac = edgeFrac(layout, wins, e);
    const size = drag?.kind === 'edge' && drag.edge === e ? `${drag.px}px` : `${frac * 100}%`;
    const startEdge = (ev: React.PointerEvent): void => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const fr = frame.current?.getBoundingClientRect();
      const whole = fr ? (side ? fr.width : fr.height) : 0;
      setDrag({ kind: 'edge', edge: e, window: ws[0].window, px0: frac * whole, px: frac * whole, x0: ev.clientX, y0: ev.clientY });
    };
    const divider = (
      <div
        key={`${e}-div`}
        className={`mw-divider mw-divider-${side ? 'v' : 'h'}`}
        role="separator"
        aria-orientation={side ? 'vertical' : 'horizontal'}
        aria-label={`Resize the ${e} dock`}
        onPointerDown={startEdge}
        onDoubleClick={() => placePanel(ws[0].window, 'depth', String(Math.round((side ? g.w : g.h) * 0.25)))}
      />
    );
    const col = (
      <div
        key={e}
        className={`mw-dock mw-edge-${e}`}
        style={side ? { width: size } : { height: size }}
      >
        {ws.map((p) => section(p, { flex: `${Math.max(1, side ? p.box.H : p.box.W)} 1 0` }))}
      </div>
    );
    return e === 'left' || e === 'top' ? [col, divider] : [divider, col];
  };

  const floats = onEdge('float').map((p) => {
    const r = floatFrac(layout, p);
    return section(p, { position: 'absolute', left: `${r.X * 100}%`, top: `${r.Y * 100}%`, width: `${r.W * 100}%`, height: `${r.H * 100}%`, zIndex: 20 + p.z });
  });

  const titleDrag = drag?.kind === 'title' && drag.moved ? drag : null;
  let target: Drop = null;
  if (titleDrag && frame.current) target = dropAt(frame.current.getBoundingClientRect(), titleDrag.x, titleDrag.y, titleRects(frame.current, titleDrag.window));

  return (
    <div className={`dock-frame${reduced() ? ' mw-instant' : ''}${drag ? ' mw-busy' : ''}`} ref={frame}>
      <PendingPanels session={session} />
      <div className="dock-row">
        {dock('left')}
        <div className="dock-centre">
          {dock('top')}
          <div className="dock-main">{main}</div>
          {dock('bottom')}
        </div>
        {dock('right')}
      </div>
      {floats}
      {titleDrag && (
        <div className="mw-drop-layer" aria-hidden="true">
          {EDGES.map((e) => (
            <div key={e} className={`mw-drop mw-drop-${e}${target?.op === 'dock' && target.edge === e ? ' on' : ''}`}>
              {e}
            </div>
          ))}
          <div className={`mw-drop mw-drop-float${target?.op === 'float' ? ' on' : ''}`}>{titleDrag.float ? 'move' : 'float'}</div>
        </div>
      )}
    </div>
  );
}

/** Whether a world has anything for the dock frame: a panel to draw or one pending. */
export function hasPanels(session: string): boolean {
  const st = useModel.getState();
  return modelWindows(st.layouts[session]).length > 0 || (st.panels[session] ?? []).some((p) => p.state === 'pending');
}

/** The world's panels without its output (nothing when it has none). */
export function ModelWindows({ session, activate }: { session: string; activate: Activate }) {
  const has = useModel(() => hasPanels(session));
  if (!has) return null;
  return <DockFrame session={session} activate={activate} main={null} />;
}

/** The title bars of the other panels in the frame (tab drop targets). */
function titleRects(frame: HTMLElement | null, except: string): { window: string; rect: DropRect }[] {
  if (!frame) return [];
  return [...frame.querySelectorAll<HTMLElement>('.model-window')]
    .filter((s) => s.dataset.window && s.dataset.window !== except && !s.classList.contains('mw-surface-float'))
    .map((s) => {
      const r = (s.querySelector('.mw-window-title') ?? s).getBoundingClientRect();
      return { window: s.dataset.window as string, rect: { left: r.left, top: r.top, width: r.width, height: r.height } };
    });
}

/** Pending panels (ui_place ask, 19 §5.3): created, not shown, until the player says so. "Not now"
 * hides the notice for this run; the panel stays pending (Window > Pending Panels, ^X a). */
const notNow = new Set<string>();

export function PendingPanels({ session }: { session: string }) {
  const panels = useModel((s) => s.panels[session]);
  const [, bump] = useState(0);
  const pend = (panels ?? []).filter((p) => p.state === 'pending' && !notNow.has(`${session}\u0000${p.window}`));
  if (pend.length === 0) return null;
  const engine = useUi.getState().engine;
  const accept = (owner: string, always: boolean): void => {
    void engine
      ?.acceptPanels(session, owner, always)
      .then(async () => {
        if (always) useUi.getState().setWorlds(await engine.listWorlds());
      })
      .catch((e: unknown) => useUi.getState().toast('error', String(e)));
  };
  return (
    <div className="mw-pending-bar" role="status" aria-label="Pending panels">
      {pend.map((p) => (
        <div key={p.window} className="mw-pending-row">
          <span className="mw-attn mw-attn-request">◆</span>
          <span>
            {p.owner.replace(/^pkg:/, '')}: {p.title || p.window} wants to show
          </span>
          <button type="button" onClick={() => placePanel(p.window, 'show')}>
            Show
          </button>
          <button type="button" onClick={() => accept(p.owner, true)}>
            Always for this package
          </button>
          <button
            type="button"
            onClick={() => {
              notNow.add(`${session}\u0000${p.window}`);
              bump((n) => n + 1);
            }}
          >
            Not now
          </button>
        </div>
      ))}
    </div>
  );
}
