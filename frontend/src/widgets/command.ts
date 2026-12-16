// /widget in the desktop window: the same words as in wpmu, acting on the shared container, so a
// package's widget and a game's answer alike. Pure: what only a source can do comes back through
// the offered widget's actions.
import type { OfferedWidget } from './sources';
import {
  close,
  dropBeside,
  dropInto,
  edgeOn,
  floatAt,
  regionEdge,
  regions,
  reopen,
  setEdge,
  setLook,
  resizeSplit as resizeAt,
  solve,
  toggleCollapsed,
  type Arrangement,
  type Edge,
  type Region,
} from './tree';

export interface CommandResult {
  /** the new arrangement, when the command changed it */
  next?: Arrangement;
  say?: string;
  refused?: boolean;
  undo?: boolean;
}

export function words(s: string): string[] {
  return (s.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((t) => (/^(".*"|'.*')$/.test(t) ? t.slice(1, -1) : t));
}

/** The widget the player named: by id or title (several words need no quotes), else the one title starting so. */
export function findWidget(list: readonly OfferedWidget[], argv: readonly string[]): { w: OfferedWidget; rest: string[] } | string {
  if (argv.length === 0) return 'which widget? /widget list shows them';
  const bare = (id: string): string => id.replace(/^(gp|win):/, '');
  for (let n = argv.length; n > 0; n--) {
    const name = argv.slice(0, n).join(' ').toLowerCase();
    const w = list.find((x) => [x.id, bare(x.id), x.title].some((c) => c.toLowerCase() === name));
    if (w) return { w, rest: argv.slice(n) };
  }
  const p = argv[0]!.toLowerCase();
  const found = list.filter((x) => bare(x.id).toLowerCase().startsWith(p) || x.title.toLowerCase().startsWith(p));
  if (found.length === 1) return { w: found[0]!, rest: argv.slice(1) };
  if (found.length > 1) return `"${argv[0]}" could be ${found.map((x) => x.title).join(', ')}`;
  return `no widget "${argv[0]}" here; /widget list shows them`;
}

const regionOf = (a: Arrangement, id: string): Region | undefined => regions(a.root).find((r) => r.tabs.includes(id));
const EDGE_WORDS: readonly string[] = ['left', 'right', 'top', 'bottom'];

export function runWidgetCommand(a: Arrangement, offered: readonly OfferedWidget[], args: string, size: { w: number; h: number }): CommandResult {
  const argv = words(args);
  const verb = (argv.shift() ?? '').toLowerCase();
  const no = (say: string): CommandResult => ({ say: `/widget: ${say}`, refused: true });
  if (verb === 'undo') return { undo: true };
  if (verb === 'list') {
    if (offered.length === 0) return { say: 'No widgets here.' };
    return {
      say: offered
        .map((w) => {
          const where = a.closed.includes(w.id) ? 'closed' : a.floats[w.id] ? 'float' : (regionOf(a, w.id)?.name ?? '');
          return `${w.title}: ${where}${a.collapsed.includes(w.id) ? ', folded' : ''}`;
        })
        .join('\n'),
    };
  }
  const got = findWidget(offered, argv);
  if (typeof got === 'string') return no(got);
  const { w, rest } = got;
  const id = w.id;
  const num = (s: string | undefined): number | null => (s !== undefined && /^\d{1,5}$/.test(s) ? Number(s) : null);
  const look = a.look?.[id];
  const moving = ['move', 'float', 'size', 'tab'].includes(verb);
  if (moving && a.locked) return no('the layout is locked (Layout > Lock layout)');
  if (moving && look?.locked) return no(`${w.title} is locked; /widget unlock ${w.title}`);

  const toZone = (zone: string, at: number | null): CommandResult => {
    if (zone.toLowerCase() === 'float') return { next: floatAt(a, id, a.floats[id] ?? { x: 0.3, y: 0.15, w: 340 / size.w, h: 300 / size.h }) };
    if (EDGE_WORDS.includes(zone.toLowerCase())) {
      const edge = zone.toLowerCase() as Edge;
      const root = edgeOn(a.root, edge) ? a.root : setEdge(a.root, edge, true);
      const side = regions(root).filter((r) => regionEdge(r.id) === edge);
      const to = at !== null ? side[Math.min(side.length, Math.max(1, at)) - 1]! : (side.find((r) => r.tabs.every((t) => t === id || !offered.some((o) => o.id === t))) ?? side[0]!);
      return { next: reopen(dropInto({ ...a, root }, id, to.id), id) };
    }
    const r = regions(a.root).find((x) => x.id === zone || x.name.toLowerCase() === zone.toLowerCase());
    if (!r) return no(`no zone or region "${zone}"; left, right, top, bottom, float, or a region's name`);
    return { next: reopen(dropInto(a, id, r.id), id) };
  };

  switch (verb) {
    case 'add': {
      if (rest.length) return toZone(rest.join(' '), null);
      return { next: reopen(a, id) };
    }
    case 'remove':
      if (w.actions?.remove) {
        w.actions.remove();
        return { say: `Removed ${w.title}.` };
      }
      return { next: close(a, id), say: `Closed ${w.title}. /widget undo puts it back.` };
    case 'move': {
      if (!rest.length) return no('move NAME ZONE [POSITION]');
      const at = rest.length > 1 ? num(rest[rest.length - 1]) : null;
      return toZone((at !== null ? rest.slice(0, -1) : rest).join(' '), at);
    }
    case 'float': {
      if (rest.length === 0) return toZone('float', null);
      const x = num(rest[0]);
      const y = num(rest[1]);
      if (rest.length !== 2 || x === null || y === null) return no('float NAME [X Y]');
      const f = a.floats[id];
      return { next: floatAt(a, id, { x: x / size.w, y: y / size.h, w: f?.w ?? 340 / size.w, h: f?.h ?? 300 / size.h }) };
    }
    case 'size': {
      const cw = num(rest[0]);
      const ch = rest.length > 1 ? num(rest[1]) : 0;
      if (cw === null || ch === null || rest.length > 2) return no('size NAME WIDTH [HEIGHT]');
      const f = a.floats[id];
      if (f) return { next: floatAt(a, id, { ...f, w: cw ? cw / size.w : f.w, h: ch ? ch / size.h : f.h }) };
      const r = regionOf(a, id);
      if (!r) return no(`${w.title} is not placed`);
      // docked: the divider between its region and the game text moves until the region is that wide
      let root = a.root;
      for (const [dir, want] of [['row', cw], ['col', ch]] as const) {
        if (!want) continue;
        const shown = (x: Region): boolean => x.tabs.some((t) => !a.closed.includes(t) && offered.some((o) => o.id === t));
        const s = solve(root, { x: 0, y: 0, ...size }, shown);
        const b = s.leaves.find((p) => p.leaf.kind === 'region' && p.leaf.id === r.id)?.box;
        if (!b) continue;
        const [from, to] = dir === 'row' ? [b.x, b.x + b.w] : [b.y, b.y + b.h];
        const d = s.dividers.find((x) => {
          if (x.dir !== dir) return false;
          const c = dir === 'row' ? x.box.x : x.box.y;
          const across = dir === 'row' ? b.y < x.box.y + x.box.h && b.y + b.h > x.box.y : b.x < x.box.x + x.box.w && b.x + b.w > x.box.x;
          return across && (Math.abs(c - from) < 2 || Math.abs(c - to) < 2);
        });
        if (!d) continue;
        const before = Math.abs((dir === 'row' ? d.box.x : d.box.y) - from) < 2;
        const delta = (want - (to - from)) / d.per;
        root = resizeAt(root, d.path, d.i, d.j, before ? -delta : delta);
      }
      return root === a.root ? no(`${w.title} fills its side; drag a border, or float it`) : { next: { ...a, root } };
    }
    case 'fold':
    case 'collapse':
      return a.collapsed.includes(id) ? {} : { next: toggleCollapsed(a, id) };
    case 'unfold':
    case 'open':
      return { next: reopen(a.collapsed.includes(id) ? toggleCollapsed(a, id) : a, id) };
    case 'lock':
    case 'unlock':
      return { next: setLook(a, id, { locked: verb === 'lock' }) };
    case 'title':
      if (rest[0] !== 'on' && rest[0] !== 'off') return no('title NAME on|off');
      return { next: setLook(a, id, { bare: rest[0] === 'off' }) };
    case 'text': {
      const n = num(rest[0]);
      if (n === null) return no('text NAME PIXELS');
      return { next: setLook(a, id, { text: n ? Math.min(32, Math.max(8, n)) : 0 }) };
    }
    case 'opacity': {
      const n = num(rest[0]);
      if (n === null || n > 100) return no('opacity NAME PERCENT');
      return { next: setLook(a, id, { opacity: n === 0 || n === 100 ? 0 : n / 100 }) };
    }
    case 'pin':
    case 'unpin':
      if (!w.actions?.setPinned) return { say: `${w.title} comes from a package and is shown at every place already.` };
      w.actions.setPinned(verb === 'pin' && rest[0] !== 'off');
      return {};
    case 'window':
      if (!w.popOut) return no(`${w.title} cannot have a window of its own`);
      if (rest[0] === 'off') return no('close its window to bring it back');
      w.popOut();
      return {};
    case 'tab': {
      if (rest.length === 0) {
        const r = regionOf(a, id);
        if (!r || r.tabs.length < 2) return {};
        return { next: dropBeside(a, id, r.id, 'bottom') };
      }
      const other = findWidget(offered.filter((o) => o.id !== id), rest);
      if (typeof other !== 'string' && other.rest.length === 0) {
        const r = regionOf(a, other.w.id);
        if (!r) return no(`${other.w.title} is not docked; dock it first`);
        return { next: reopen(dropInto(a, id, r.id), id) };
      }
      return toZone(rest.join(' '), null);
    }
  }
  return no(`unknown: ${verb} (/widget help)`);
}
