// The cmcp-0.2 extension's screens, as the window manager publishes them (model/: the "cmcp" screen's
// main window "cmcp.main.N" whose tree is a translated layout-pack screen, docked / floating
// "cmcp.<key>.N" windows for the other contexts, the frame "cmcp.frame" with its title band, status
// strip and nav column, and the WM theme with its alert state), turned into the shapes squatClient's
// LCARS renderer (controller.ts, widgets.ts, skins/) draws: CmcpUI with a CmcpTree per screen.
// Pure functions: the bridge (bridge.ts) feeds them from the stores and routes events back.
import type { Layout, Node, NodeLayout, Placement, TreeSnapshot } from '../model/types';
import { SKINS } from './skins';
import type { CmcpLayout, CmcpNode, CmcpPane, CmcpTree, CmcpUI } from './types';

/** The window manager screen the extension draws on and the id prefix of its windows (cmcp-0.2 view.ts). */
export const CMCP_SCREEN = 'cmcp';
export const CMCP_MAIN_PREFIX = 'cmcp.main.';
/** The text port added to a screen that has none (the extension then tiles the console under it). */
export const SYNTH_PORT = '#textport';

export type ViewState = 'default' | 'expanded' | 'off';
export type PortDefault = 'compact' | 'balanced' | 'large';

/** Whether a node (or one under it) is a CMCP widget: cmcp.<name> or the textport. */
export function hasCmcpWidget(n: Node | null | undefined): boolean {
  if (!n) return false;
  if (n.widget === 'textport' || n.widget.startsWith('cmcp.')) return true;
  return (n.children ?? []).some(hasCmcpWidget);
}

/** Whether a window of a layout is one of cmcp-0.2's (drawn by the LCARS renderer, not the generic one). */
export function isCmcpWindow(window: string, root?: Node | null): boolean {
  return window.startsWith('cmcp.') && (root === undefined || hasCmcpWidget(root));
}

const px = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : undefined;
};

/** A ui layout (strings in px, size as w or h along the parent) as the renderer's CmcpLayout. */
export function toCmcpLayout(l: NodeLayout | undefined, parentDir: string): CmcpLayout {
  const g = { ...(l ?? {}), ...(l?.gui ?? {}) };
  const out: CmcpLayout = {};
  if (g.dir === 'row' || g.dir === 'col' || g.dir === 'grid' || g.dir === 'stack') out.dir = g.dir;
  const gap = px(g.gap);
  if (gap !== undefined) out.gap = gap;
  const pad = px(g.pad);
  if (pad !== undefined) out.pad = pad;
  if (g.weight) out.weight = g.weight;
  if (g.cols) out.cols = g.cols;
  const size = px(parentDir === 'row' ? g.w : g.h) ?? px(g.w ?? g.h);
  if (size !== undefined && size > 0) {
    out.size = size;
    out.hasSize = true;
  }
  return out;
}

/** One ui node as a CmcpNode: path = node id, widget without "cmcp.", events = the keys of `on`. Hidden ones are left out. */
export function toCmcpNode(n: Node, parentDir = 'col'): CmcpNode | null {
  const lay = { ...(n.layout ?? {}), ...(n.layout?.gui ?? {}) };
  if (lay.hidden) return null;
  if (lay.only && lay.only.length > 0 && !lay.only.includes('gui')) return null;
  const props = { ...(n.props ?? {}) };
  if (props.show_if === false) return null; // the pack's show_if, evaluated by the engine
  const layout = toCmcpLayout(n.layout, parentDir);
  const dir = layout.dir || 'col';
  const kids = (n.children ?? []).map((c) => toCmcpNode(c, dir)).filter((c): c is CmcpNode => c !== null);
  const widget = n.widget.startsWith('cmcp.') ? n.widget.slice(5) : n.widget;
  const events = Object.keys(n.on ?? {});
  const out: CmcpNode = { path: n.id, id: n.id, widget, props, layout, enabled: props.enabled !== false };
  if (typeof props.label === 'string') out.label = props.label;
  if (events.length) out.events = events;
  if (kids.length) out.children = kids;
  return out;
}

const findWidget = (n: CmcpNode, w: string): CmcpNode | null => {
  if (n.widget === w) return n;
  for (const c of n.children ?? []) {
    const f = findWidget(c, w);
    if (f) return f;
  }
  return null;
};

/** A screen without a textport gets one under it (the game text has to go somewhere, spec 6.2). */
export function ensureTextport(root: CmcpNode): CmcpNode {
  if (findWidget(root, 'textport')) return root;
  const port: CmcpNode = { path: SYNTH_PORT, widget: 'textport', props: {}, layout: { weight: 1 }, enabled: true };
  if ((root.layout.dir ?? 'col') === 'col') return { ...root, children: [...(root.children ?? []), port] };
  return { path: '#screen', widget: 'box', props: {}, layout: { dir: 'col' }, enabled: true, children: [{ ...root, layout: { ...root.layout, weight: 1 } }, port] };
}

/** The frame's props (cmcp-0.2 view.ts frameProps): title band, status strip, nav column, the shown screen. */
export interface FrameInfo {
  top: string[];
  bottom: string[];
  nav: { label: string; show: string }[];
  current: string;
}

export function frameInfo(root: Node | null | undefined): FrameInfo {
  const p = root?.props ?? {};
  const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)) : []);
  const nav = Array.isArray(p.nav)
    ? (p.nav as unknown[])
        .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
        .map((x) => ({ label: String(x.label ?? x.show ?? ''), show: String(x.show ?? '') }))
        .filter((x) => x.show)
    : [];
  return { top: strs(p.top), bottom: strs(p.bottom), nav, current: typeof p.current === 'string' ? p.current : '' };
}

/** The ship name in the title band: the item after the screen title, unless that is the context count or the alert. */
export function shipOf(f: FrameInfo): string {
  const s = f.top[1] ?? '';
  return /\bCONTEXTS?$/.test(s) || /\bALERT$/.test(s) || s.startsWith('TAB:') ? '' : s;
}

/** The status strip ("HULL 80%", "CORE 55%", "LOCK 3", "SHIELDS 90%") as a Space.Ship.Status-like record for the skin's templates. */
export function statusOf(f: FrameInfo, alert: string, ship: string): Record<string, unknown> {
  const st: Record<string, unknown> = { alert, name: ship };
  for (const item of f.bottom) {
    const m = /^(HULL|CORE|SHIELDS|LOCK)\s+(.+?)%?$/.exec(item.trim());
    if (!m) continue;
    const n = Number(m[2]);
    if (m[1] === 'HULL' && Number.isFinite(n)) st.hull = { cur: n, max: 100 };
    else if (m[1] === 'CORE' && Number.isFinite(n)) st.core_pct = n;
    else if (m[1] === 'SHIELDS' && Number.isFinite(n)) st.shields_pct = n;
    else if (m[1] === 'LOCK') st.lock = m[2] === '-' ? '' : m[2];
  }
  return st;
}

/** The alert level: the WM theme state (red, yellow) the extension sets, else the frame's "<LEVEL> ALERT". */
export function alertOf(l: Layout, f: FrameInfo): string {
  const s = (l.state ?? '').toLowerCase();
  if (s === 'red' || s === 'yellow') return s;
  const a = [...f.top, ...f.bottom].find((x) => /^[A-Z]+ ALERT$/.test(x));
  return a ? a.split(' ')[0].toLowerCase() : 'green';
}

/** The skin: the player's fixed choice, else the layout's WM theme (the extension registers tng / klingon / romulan / ferengi; "lcars" is tng). */
export function skinName(themeName: string, mode: 'ship' | 'fixed' | undefined, fixed: string | undefined): string {
  if (mode === 'fixed' && fixed && SKINS[fixed]) return fixed;
  const n = (themeName || '').toLowerCase();
  if (SKINS[n]) return n;
  if (n === 'lcars' || n.startsWith('lcars')) return 'tng';
  for (const k of Object.keys(SKINS)) if (n.includes(k)) return k;
  return 'tng';
}

/** The parts of the settings the adapter reads (Settings in api/types.ts). */
export interface AdapterSettings {
  consoleThemeMode?: 'ship' | 'fixed';
  consoleTheme?: string;
  cmcpPortDefault?: PortDefault;
  cmcpTextLayout?: 'auto' | 'left' | 'stacked';
  cmcpAlertRecolour?: 'theme' | 'full' | 'edge' | 'off';
  cmcpCalm?: boolean;
}

export interface BuildInput {
  session: string;
  layout: Layout | undefined;
  trees: readonly TreeSnapshot[];
  view: ViewState;
  settings: AdapterSettings;
  rev: number;
  notice?: { id: string; text: string; kind?: string };
  game?: string;
}

const generationOf = (window: string): number => {
  const m = /(\d+)$/.exec(window);
  return m ? Number(m[1]) : 0;
};

const tree = (trees: readonly TreeSnapshot[], id: string | undefined): TreeSnapshot | undefined => (id ? trees.find((t) => t.id === id) : undefined);

/** The cmcp-0.2 windows of a layout: the main screen (visible on the "cmcp" screen) and the other contexts' panes. */
export function cmcpPlacements(l: Layout | undefined, trees: readonly TreeSnapshot[]): { main?: Placement; panes: Placement[] } {
  if (!l) return { panes: [] };
  const wins = (l.arrange?.windows ?? []).filter((p) => !p.hidden && isCmcpWindow(p.window, tree(trees, l.trees?.[p.window] ?? undefined)?.root ?? null));
  const main = l.arrange?.screen === CMCP_SCREEN ? wins.find((p) => p.window.startsWith(CMCP_MAIN_PREFIX)) : undefined;
  return { main, panes: wins.filter((p) => !p.window.startsWith(CMCP_MAIN_PREFIX)) };
}

/**
 * The model of one world as the CMCP renderer's CmcpUI, or null when the world shows no cmcp-0.2 screen. The UI is CMCP 2 shaped
 * (v2, a ship-scope context) so the skinned console frame is used and the nav column points at the frame's screens.
 */
export function buildUi(inp: BuildInput): CmcpUI | null {
  const l = inp.layout;
  const { main, panes } = cmcpPlacements(l, inp.trees);
  if (!l || (!main && panes.length === 0)) return null;
  const st = inp.settings;
  const f = frameInfo(tree(inp.trees, l.frameTree)?.root);
  const alert = alertOf(l, f);
  const ship = shipOf(f);
  const skin = skinName(l.theme?.name ?? '', st.consoleThemeMode, st.consoleTheme);
  const portDefault: PortDefault = st.cmcpPortDefault ?? 'balanced';
  const mk = (p: Placement, screen: string, theme: string): CmcpTree | null => {
    const t = tree(inp.trees, l.trees?.[p.window] ?? undefined);
    if (!t?.root) return null;
    const root = toCmcpNode(t.root);
    if (!root) return null;
    const title = l.titles?.[p.window] || t.surface.title || p.window;
    return {
      session: inp.session,
      generation: generationOf(p.window),
      screen,
      title,
      theme,
      themeSource: 'builtin',
      layout: st.cmcpTextLayout === 'left' ? 'side' : 'stacked',
      ...(st.cmcpAlertRecolour && st.cmcpAlertRecolour !== 'theme' ? { alertMode: st.cmcpAlertRecolour } : {}),
      view: { state: inp.view === 'default' ? portDefault : inp.view, portDefault, fraction: 0, calm: !!st.cmcpCalm },
      tokens: {},
      packKey: t.id,
      root: screen ? ensureTextport(root) : root,
      ui: {},
    };
  };
  const current = f.current || (main ? main.window : '');
  const mainTree = main ? mk(main, current || main.window, skin) : null;
  const cmcpPanes: CmcpPane[] = [];
  for (const p of panes) {
    const t = mk(p, '', 'plain');
    if (!t) continue;
    const snap = tree(inp.trees, l.trees?.[p.window] ?? undefined);
    cmcpPanes.push({
      surface: p.surface === 'float' ? 'float' : 'dock',
      key: p.window,
      ctx: 0,
      type: p.window.replace(/^cmcp\./, '').replace(/\.\d+$/, ''),
      scope: '',
      title: t.title,
      layout: '',
      dock: snap?.surface.dock || 'right',
      tree: t,
    });
  }
  const screens = f.nav.map((n) => ({ id: n.show, title: n.label, available: true, active: n.show === current }));
  return {
    session: inp.session,
    rev: inp.rev,
    generation: mainTree?.generation ?? 0,
    state: 'ready',
    proto: 2,
    v2: true,
    server: { server: '', game: inp.game ?? '' },
    ...(ship ? { ship: { id: ship, name: ship, epoch: 0 } } : {}),
    consoleRev: 0,
    ctx: { type: 'console', scope: 'ship', key: main?.window ?? '', layout: current, surface: 'screen', ambient: false },
    readonly: false,
    ai: false,
    title: mainTree?.title ?? '',
    screen: { id: current, resolved: current, fallback: false },
    commands: [],
    screens,
    allScreens: screens,
    ...(inp.notice ? { notice: { id: inp.notice.id, kind: inp.notice.kind ?? 'info', state: '', text: inp.notice.text } } : {}),
    status: statusOf(f, alert, ship),
    alert,
    subs: [],
    seqs: {},
    pending: 0,
    tree: mainTree,
    panes: cmcpPanes,
  };
}

/** The tree and window of a node id in the world's cmcp-0.2 windows (where a widget event goes). */
export function locateNode(l: Layout | undefined, trees: readonly TreeSnapshot[], node: string, window?: string): { tree: string; window: string } | null {
  if (!l) return null;
  const has = (n: Node | null | undefined): boolean => !!n && (n.id === node || (n.children ?? []).some(has));
  for (const [win, tid] of Object.entries(l.trees ?? {})) {
    if (window && win !== window) continue;
    if (!win.startsWith('cmcp.')) continue;
    const t = tree(trees, tid);
    if (t && has(t.root)) return { tree: tid, window: win };
  }
  return null;
}
