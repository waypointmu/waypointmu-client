// Snapshot.Apply from waypointmu ui/patch.go: a follower applies each update, in order, to its copy
// of the trees. Pure functions; the store (store.ts) holds the result.
import type { Node, Patch, TreeSnapshot, Update } from './types';

export class SeqError extends Error {
  constructor(tree: string) {
    super(`ui: update of ${tree} out of sequence; take a new snapshot`);
    this.name = 'SeqError';
  }
}

const clone = <T>(v: T): T => (v === undefined || v === null ? v : (structuredClone(v) as T));

function find(root: Node, id: string, parent: Node | null = null): [Node | null, Node | null] {
  if (root.id === id) return [root, parent];
  for (const c of root.children ?? []) {
    const r = find(c, id, root);
    if (r[0]) return r;
  }
  return [null, null];
}

/** merge_prop (waypointmu ui/mapview.go mergeKeyed): removals first, then each set entry replaces
 * the entry with its id in place, or is appended. */
function mergeKeyed(cur: unknown, change: unknown): unknown[] {
  const c = (change ?? {}) as { set?: unknown; remove?: unknown };
  const id = (v: unknown): unknown => (v as { id?: unknown } | null)?.id;
  const gone = new Set(Array.isArray(c.remove) ? c.remove : []);
  const out = (Array.isArray(cur) ? cur : []).filter((v) => !gone.has(id(v)));
  const at = new Map(out.map((v, i) => [id(v), i]));
  for (const v of Array.isArray(c.set) ? c.set : []) {
    const i = at.get(id(v));
    if (i !== undefined) out[i] = clone(v);
    else {
      at.set(id(v), out.length);
      out.push(clone(v));
    }
  }
  return out;
}

/** Applies one in-tree patch to root (mutating it) and returns the new root. */
function applyPatch(root: Node, p: Patch): Node {
  const [n, parent] = find(root, p.node ?? '');
  if (!n) throw new Error(`ui: tree ${p.tree}: no node "${p.node ?? ''}"`);
  switch (p.op) {
    case 'set_prop':
      if (p.value === undefined || p.value === null) {
        if (n.props) delete n.props[p.prop ?? ''];
      } else {
        n.props = { ...(n.props ?? {}), [p.prop ?? '']: clone(p.value) };
      }
      return root;
    case 'merge_prop':
      n.props = { ...(n.props ?? {}), [p.prop ?? '']: mergeKeyed(n.props?.[p.prop ?? ''], p.value) };
      return root;
    case 'set_layout':
      if (!p.layout) throw new Error(`ui: set_layout on ${n.id} without a layout`);
      n.layout = clone(p.layout);
      return root;
    case 'bind': {
      const path = typeof p.value === 'string' ? p.value : '';
      if (!path) {
        if (n.bind) delete n.bind[p.prop ?? ''];
      } else {
        n.bind = { ...(n.bind ?? {}), [p.prop ?? '']: path };
      }
      return root;
    }
    case 'insert': {
      if (!p.sub) throw new Error(`ui: insert under ${n.id} without a node`);
      const kids = n.children ?? [];
      const i = p.index ?? -1;
      if (i < 0 || i >= kids.length) kids.push(clone(p.sub));
      else kids.splice(i, 0, clone(p.sub));
      n.children = kids;
      return root;
    }
    case 'remove':
      if (!parent) throw new Error(`ui: remove of the root ${n.id}; unmount the tree instead`);
      parent.children = (parent.children ?? []).filter((c) => c !== n);
      return root;
    case 'replace':
      if (!p.sub) throw new Error(`ui: replace of ${n.id} without a node`);
      if (!parent) return clone(p.sub);
      parent.children = (parent.children ?? []).map((c) => (c === n ? clone(p.sub!) : c));
      return root;
    default:
      throw new Error(`ui: unknown patch op "${String(p.op)}"`);
  }
}

/**
 * Returns trees with u applied. Throws SeqError when u does not follow the copy (the caller asks
 * for a fresh snapshot) and Error for a patch that does not fit; trees is never modified.
 */
export function applyUpdate(trees: readonly TreeSnapshot[], u: Update): TreeSnapshot[] {
  let out = trees.map((t) => ({ ...t, root: clone(t.root) }));
  let idx = out.findIndex((t) => t.id === u.tree);
  if (idx >= 0 ? u.seq !== out[idx].seq + 1 : u.seq !== 1) throw new SeqError(u.tree);
  for (const p of u.patches ?? []) {
    if (p.op === 'mount') {
      if (idx >= 0) throw new Error(`ui: tree ${u.tree} already mounted`);
      if (!p.surface) throw new Error(`ui: mount of ${u.tree} has no surface`);
      out.push({
        id: u.tree,
        owner: p.owner ?? '',
        session: p.session ?? '',
        surface: p.surface,
        seq: 0,
        root: clone(p.sub ?? null),
      });
      idx = out.length - 1;
    } else if (p.op === 'unmount') {
      if (idx < 0) throw new Error(`ui: tree ${u.tree} not mounted`);
      out = out.filter((_, i) => i !== idx);
      idx = -1;
    } else {
      if (idx < 0) throw new Error(`ui: tree ${u.tree} not mounted`);
      const cur = out[idx];
      if (!cur.root) throw new Error(`ui: tree ${u.tree} has no root`);
      out[idx] = { ...cur, root: applyPatch(cur.root, p) };
    }
  }
  if (idx >= 0) out[idx] = { ...out[idx], seq: u.seq };
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
