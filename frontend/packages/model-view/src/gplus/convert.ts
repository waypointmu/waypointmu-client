// A GMCP+ node as a node of the widget tree the renderer draws, and the renderer's activations as
// gplus events. Values come from packages and games: everything is read as data, and what is drawn
// from it goes through the renderer's own checks (paint, cssLength, the SVG sanitiser).
import type { Node, NodeLayout } from '../types';
import { isObj, num, text } from '../values';
import { partRoles } from '../widgets/parts';
import type { GpDrawing, GpEvent, GpFrame, GpNode } from './types';

export interface ConvertContext {
  /** composed drawings by their target */
  frames: Record<string, GpFrame | undefined>;
  /** pixels per layout unit (SPEC.3 3.2.2 "Units") */
  scale: number;
  /** a box that grows with its content (a widget): nodes in a column take their own height */
  natural?: boolean;
}

/** Collected while converting, to turn the renderer's activations back into gplus events. */
export interface Index {
  /** by the drawn node's id */
  nodes: Map<string, GpNode>;
  /** canvas node id -> the drawing's target */
  drawings: Map<string, string>;
  rowKeys: WeakMap<object, string>;
}

export const newIndex = (): Index => ({ nodes: new Map(), drawings: new Map(), rowKeys: new WeakMap() });

const METERS = new Set(['health', 'mana', 'moves', 'xp', 'foe']);
const CONTAINERS: Record<string, string> = { vbox: 'col', hbox: 'row', grid: 'grid', stack: 'stack' };
export const OPTIONAL = new Set(['joystick', 'radar', 'lights', 'viewscreen']);

/** "12" is 12 units, "2c" two cells; anything else is no length. */
export function unit(v: unknown, scale: number): string | undefined {
  const s = text(v).trim();
  const m = /^(\d{1,5}(?:\.\d+)?)(c|%|px)?$/.exec(s);
  if (!m) return undefined;
  if (m[2] === 'c' || m[2] === '%') return s;
  return `${Math.round(Number(m[1]) * scale * 10) / 10}px`;
}

/** Rows as a list, each remembered with the key $event.key gives (an object's key, else the name,
 * else the place in the list). */
export function rowList(v: unknown, keys: Index['rowKeys']): unknown[] {
  const out: unknown[] = [];
  const add = (row: unknown, key: string): void => {
    if (isObj(row)) {
      const copy = { ...row };
      keys.set(copy, key);
      out.push(copy);
    } else out.push(row);
  };
  if (Array.isArray(v)) {
    const seen = new Set<string>();
    v.slice(0, 512).forEach((r, i) => {
      const name = isObj(r) && typeof r.name === 'string' && r.name && !seen.has(r.name) ? r.name : String(i);
      seen.add(name);
      add(r, name);
    });
  } else if (isObj(v)) {
    Object.keys(v)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .slice(0, 512)
      .forEach((k) => add(v[k], k));
  }
  return out;
}

export function canvasProps(f: GpFrame, alt: string): Record<string, unknown> {
  return { viewBox: f.viewBox, layers: f.layers, hits: f.hits, boxes: f.boxes, fonts: f.fonts, alt };
}

/** A drawing as a canvas node; its name when there is no picture. */
export function drawingNode(d: GpDrawing, id: string, name: string, ctx: ConvertContext, ix: Index): Node {
  const f = ctx.frames[d.target];
  if (!f) return { id, widget: 'label', props: { text: name } };
  ix.drawings.set(id, d.target);
  // a control the game does not serve now is not offered
  const off = new Set((d.hits ?? []).filter((h) => h.unavailable).map((h) => h.ref));
  const props = canvasProps(f, name);
  if (off.size) props.hits = f.hits.filter((h) => !(isObj(h) && off.has(text(h.ref))));
  return { id, widget: 'canvas', props };
}

// (a row's own weights share its width, not its height)
const stretches = (n: GpNode): boolean =>
  n.widget === 'textport' ||
  n.widget === 'slot' ||
  !!n.children?.some((c) => (n.widget !== 'hbox' && num(c.props?.weight, 0) > 0) || stretches(c));

/** The width/height of a node that shows one drawing and nothing else (blank labels aside);
 * undefined for anything mixed. A window or frame around such a node can keep that shape. */
export function drawingAspect(n: GpNode, frames: ConvertContext['frames']): number | undefined {
  if (n.widget === 'drawing') {
    const box = n.drawing ? frames[n.drawing.target]?.viewBox : undefined;
    return box?.[2] && box[3] ? box[2] / box[3] : undefined;
  }
  if (!CONTAINERS[n.widget] || text(n.props?.title)) return undefined;
  const shown = (n.children ?? []).filter((c) => !(c.widget === 'label' && !text(c.props?.text).trim()));
  return shown.length === 1 ? drawingAspect(shown[0]!, frames) : undefined;
}

export function convert(n: GpNode, ctx: ConvertContext, ix: Index, parentDir = 'col'): Node {
  const src = n.props ?? {};
  const layout: NodeLayout = {};
  const weight = num(src.weight, 0);
  if (weight > 0 && !(ctx.natural && parentDir !== 'row')) layout.weight = Math.min(weight, 1000);
  const size = unit(src.size, ctx.scale);
  if (size) {
    if (parentDir === 'row') layout.w = size;
    else layout.h = size;
  }
  const gap = unit(src.gap, ctx.scale);
  if (gap) layout.gap = gap;
  const pad = unit(src.pad, ctx.scale);
  if (pad) layout.pad = pad;
  if (n.anchor) layout.anchor = n.anchor;

  const props: Record<string, unknown> = {};
  for (const k of ['tone', 'color', 'fill', 'stroke']) if (src[k] !== undefined) props[k] = src[k];
  const label = text(src.label);
  const title = text(src.title);
  if (n.name) props.label = n.name;
  const on: Record<string, { callback: string }> = {};
  for (const e of n.events ?? []) on[e] = { callback: e };
  if (n.disabled) props.enabled = false;
  if (n.unavailable) props.tip = n.unavailable;
  if (ctx.natural && partRoles(src.style).length) props.role = text(src.style);
  ix.nodes.set(n.id, n);

  const out: Node = { id: n.id, widget: n.widget, props, layout, on };
  const dir = CONTAINERS[n.widget];
  if (dir) {
    // a box with no size that holds shares of space takes a share itself, or they have none
    if (!ctx.natural && !size && !layout.weight && stretches(n)) layout.weight = 1;
    out.widget = dir;
    if (n.widget === 'grid') layout.cols = Math.max(1, Math.min(24, Math.round(num(src.cols ?? src.columns, 2))));
    out.children = (n.children ?? []).map((c) => convert(c, ctx, ix, dir));
    if (title) out.children = [{ id: `${n.id}/title`, widget: 'heading', props: { text: title, level: 3 } }, ...out.children];
    return out;
  }
  const rows = (): unknown[] => rowList(src.rows, ix.rowKeys);
  // a widget's nodes may name the style roles a package's widget names; the same parts draw them
  if (ctx.natural && props.role) {
    const roles = partRoles(props.role);
    if ((n.widget === 'gauge' || n.widget === 'bar') && roles.some((r) => METERS.has(r))) {
      return { ...out, widget: 'gauge', props: { ...props, value: src.value, max: src.max, text: label || n.name } };
    }
  }
  switch (n.widget) {
    case 'textport':
    case 'slot':
      break;
    case 'drawing': {
      if (!n.drawing) return { ...out, widget: 'label', props: { ...props, text: label || n.asked || '' } };
      const d = drawingNode(n.drawing, n.id, n.name || label || text(src.title) || n.asked || '', ctx, ix);
      // children anchored to the drawing's layers are placed over them by the canvas
      const over = n.children?.map((c) => convert(c, ctx, ix, 'col'));
      return { ...d, layout, props: { ...props, ...d.props }, ...(over?.length ? { children: over } : {}) };
    }
    case 'label':
      props.text = text(src.text);
      break;
    case 'bar':
      out.widget = 'gauge';
      Object.assign(props, { value: src.value, max: src.max, text: label });
      if (!props.label) props.label = label || undefined;
      break;
    case 'gauge':
      out.widget = 'meter';
      Object.assign(props, { value: src.value, max: src.max, label: label || n.name });
      break;
    case 'graph':
      Object.assign(props, { value: src.value, min: src.min, max: src.max, samples: src.samples });
      break;
    case 'list':
    case 'table':
      Object.assign(props, { rows: rows(), selectable: src.selectable === true && !n.disabled, columns: n.columns });
      break;
    case 'log':
      Object.assign(props, { rows: rows(), max: src.max });
      break;
    case 'button':
      Object.assign(props, { text: text(src.text), key: n.key });
      if (src.enabled === false) props.enabled = false;
      break;
    case 'toggle':
      Object.assign(props, { text: text(src.text), value: src.value });
      if (src.enabled === false) props.enabled = false;
      break;
    case 'slider':
      Object.assign(props, { value: src.value, min: src.min, max: src.max, step: src.step, label: label || n.name });
      break;
    default:
      // the optional widgets take whatever the package gave them
      Object.assign(props, src, { label: n.name || label, events: n.events ?? [], disabled: !!n.disabled });
      out.widget = OPTIONAL.has(n.widget) ? `gp.${n.widget}` : n.widget;
      // from the engine, never the package's own property of that name
      if (n.widget === 'viewscreen') props.hosts = n.hosts ?? [];
  }
  return out;
}

/** A renderer activation as a gplus event; undefined for what a package cannot hear. */
export function toEvent(node: string, event: string, value: unknown, ix: Index): GpEvent | undefined {
  const drawing = ix.drawings.get(node);
  if (event === 'hit' && drawing && isObj(value)) {
    const ev: GpEvent = { target: drawing, event: 'click', ref: text(value.repeat || value.ref), key: value.key };
    if (typeof value.x === 'number' && typeof value.y === 'number') {
      ev.x = value.x;
      ev.y = value.y;
    }
    return ev;
  }
  const n = ix.nodes.get(node);
  if (!n || n.disabled || !(n.events ?? []).includes(event)) return undefined;
  const ev: GpEvent = { target: n.id, event };
  if (value !== undefined) {
    ev.value = value;
    if (isObj(value)) {
      const key = ix.rowKeys.get(value);
      if (key !== undefined) ev.key = key;
    }
  }
  return ev;
}
