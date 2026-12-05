import { describe, expect, it, vi } from 'vitest';
import { buildUi, frameInfo, skinName, toCmcpNode, SYNTH_PORT } from '../src/cmcp/adapter';
import { CmcpBridge, withCmcpBridge, type BridgeBase, type BridgeSettings, type BridgeSources } from '../src/cmcp/bridge';
import { soundMsg } from '../src/cmcp/sounds';
import { CmcpController } from '../src/cmcp/controller';
import { GfxRuntime } from '../src/gfx/runtime';
import type { GfxOp } from '../src/api/types';
import type { CmcpPulse, CmcpUI } from '../src/cmcp/types';
import type { SoundMsg } from '../src/cmcp/audio';
import type { EngineAPI } from '../src/api/types';
import type { Activation, Layout, Node, TreeSnapshot } from '../src/model/types';

const screenRoot: Node = {
  id: 'c1.root',
  widget: 'box',
  layout: { dir: 'col', gap: '6px', pad: '4px' },
  children: [
    { id: 'c1.title', widget: 'cmcp.label', props: { text: 'SENSORS' }, layout: { h: '30px' } },
    {
      id: 'c1.row',
      widget: 'box',
      layout: { dir: 'row', weight: 1 },
      children: [
        { id: 'c1.hull', widget: 'cmcp.bar', props: { label: 'HULL', value: 80, max: 100 }, layout: { w: '200px' } },
        { id: 'c1.fire', widget: 'cmcp.button', props: { text: 'FIRE', enabled: false }, on: { click: { callback: 'cb' } } },
        { id: 'c1.gone', widget: 'cmcp.label', props: { text: 'x', show_if: false } },
        { id: 'c1.hid', widget: 'cmcp.label', props: { text: 'y' }, layout: { hidden: true } },
      ],
    },
    { id: 'c1.port', widget: 'textport', layout: { weight: 1 } },
  ],
};

const dockRoot: Node = { id: 'c2.root', widget: 'box', children: [{ id: 'c2.list', widget: 'cmcp.table', props: { rows: [] }, on: { select: { callback: 'cb' } } }] };

const snap = (id: string, root: Node, kind = 'tile', dock?: string): TreeSnapshot => ({ id, owner: 'ext:cmcp-0.2', session: 'w1', surface: { kind, ...(dock ? { dock } : {}) }, seq: 1, root });

const trees: TreeSnapshot[] = [
  snap('t-main', screenRoot),
  snap('t-dock', dockRoot, 'dock', 'left'),
  snap('t-frame', {
    id: 'cmcp.frame',
    widget: 'frame',
    props: {
      top: ['SENSORS', 'ENTERPRISE', '2 CONTEXTS', 'RED ALERT', 'TAB: SCREEN KEYS'],
      bottom: ['HULL 80%', 'SHIELDS 90%', 'CORE 55%', 'LOCK 7', 'RED ALERT'],
      nav: [
        { label: 'SENSORS', show: 'ship/sensors' },
        { label: 'TACTICAL', show: 'ship/tactical' },
      ],
      current: 'ship/sensors',
    },
  }),
];

const layout = (over: Partial<Layout> = {}): Layout => ({
  session: 'w1',
  head: { id: 'gui', front: 'gui', w: 1200, h: 800, screen: 'cmcp' },
  arrange: {
    head: 'gui',
    screen: 'cmcp',
    frame: { X: 0, Y: 0, W: 1200, H: 800 },
    content: { X: 0, Y: 0, W: 1200, H: 800 },
    windows: [
      { window: 'console', surface: 'tile', box: { X: 0, Y: 0, W: 1, H: 1 }, layer: 0, z: 0 },
      { window: 'cmcp.main.3', surface: 'tile', box: { X: 0, Y: 0, W: 1, H: 1 }, layer: 0, z: 1 },
      { window: 'cmcp.room.4', surface: 'dock', box: { X: 0, Y: 0, W: 1, H: 1 }, layer: 1, z: 2 },
    ],
  },
  trees: { 'cmcp.main.3': 't-main', 'cmcp.room.4': 't-dock' },
  titles: { 'cmcp.main.3': 'Sensors', 'cmcp.room.4': 'Ten Forward' },
  frameTree: 't-frame',
  theme: { name: 'klingon', roles: {}, inset: [], narrowInset: [] },
  state: 'red',
  ...over,
});

describe('cmcp adapter: the widget-tree model as squatClient CMCP shapes', () => {
  it('maps a ui tree to a CmcpTree: ids as paths, cmcp. stripped, px layouts, events from on, hidden and show_if=false left out', () => {
    const n = toCmcpNode(screenRoot)!;
    expect(n.path).toBe('c1.root');
    expect(n.widget).toBe('box');
    expect(n.layout).toMatchObject({ dir: 'col', gap: 6, pad: 4 });
    const [title, row, port] = n.children!;
    expect(title).toMatchObject({ path: 'c1.title', widget: 'label', layout: { size: 30, hasSize: true } });
    expect(row.layout).toMatchObject({ dir: 'row', weight: 1 });
    expect(row.children!.map((c) => c.path)).toEqual(['c1.hull', 'c1.fire']);
    expect(row.children![0]).toMatchObject({ widget: 'bar', label: 'HULL', layout: { size: 200, hasSize: true }, enabled: true });
    expect(row.children![1]).toMatchObject({ widget: 'button', enabled: false, events: ['click'] });
    expect(port.widget).toBe('textport');
  });

  it('reads the frame: title band, status strip, nav column and the screen shown', () => {
    const f = frameInfo(trees[2].root);
    expect(f.nav).toHaveLength(2);
    expect(f.current).toBe('ship/sensors');
  });

  it('builds a CmcpUI: skin from the WM theme, alert from its state, nav as screens, status, panes for the other contexts', () => {
    const ui = buildUi({ session: 'w1', layout: layout(), trees, view: 'default', settings: { cmcpPortDefault: 'large' }, rev: 1, game: 'Star Trek' })!;
    expect(ui.v2).toBe(true);
    expect(ui.alert).toBe('red');
    expect(ui.ship?.name).toBe('ENTERPRISE');
    expect(ui.server?.game).toBe('Star Trek');
    expect(ui.status).toMatchObject({ hull: { cur: 80, max: 100 }, core_pct: 55, lock: '7', alert: 'red' });
    expect(ui.screens!.map((s) => [s.id, s.active])).toEqual([['ship/sensors', true], ['ship/tactical', false]]);
    const t = ui.tree!;
    expect(t.theme).toBe('klingon');
    expect(t.screen).toBe('ship/sensors');
    expect(t.title).toBe('Sensors');
    expect(t.generation).toBe(3);
    expect(t.view).toMatchObject({ state: 'large', portDefault: 'large' });
    expect(ui.panes).toHaveLength(1);
    expect(ui.panes![0]).toMatchObject({ key: 'cmcp.room.4', surface: 'dock', dock: 'left', title: 'Ten Forward' });
  });

  it('honours a fixed console theme, maps lcars to tng, and adds a textport to a screen without one', () => {
    expect(skinName('klingon', 'fixed', 'romulan')).toBe('romulan');
    expect(skinName('lcars', 'ship', 'romulan')).toBe('tng');
    const noPort: TreeSnapshot = snap('t-main', { id: 'c1.root', widget: 'box', children: [{ id: 'c1.l', widget: 'cmcp.label', props: { text: 'hi' } }] });
    const ui = buildUi({ session: 'w1', layout: layout(), trees: [noPort, ...trees.slice(1)], view: 'expanded', settings: {}, rev: 1 })!;
    expect(ui.tree!.root.children!.at(-1)).toMatchObject({ path: SYNTH_PORT, widget: 'textport' });
    expect(ui.tree!.view!.state).toBe('expanded');
  });

  it('has no screen when the world is not on the cmcp screen and opened no cmcp windows', () => {
    const l = layout({ arrange: { ...layout().arrange, screen: 'main', windows: [] } });
    expect(buildUi({ session: 'w1', layout: l, trees, view: 'default', settings: {}, rev: 1 })).toBeNull();
  });
});

function fakeWorld(settings: BridgeSettings = {}) {
  const model = { trees: [...trees], layouts: { w1: layout() } as Record<string, Layout | undefined> };
  const subs: (() => void)[] = [];
  const handlers = new Map<string, (p: unknown) => void>();
  const activations: { session: string; a: Activation }[] = [];
  const shows: { session: string; screen: string }[] = [];
  const base: BridgeBase = {
    on: ((ev: string, cb: (p: unknown) => void) => {
      handlers.set(ev, cb);
      return () => handlers.delete(ev);
    }) as BridgeBase['on'],
    activate: (session, a) => {
      activations.push({ session, a });
      return Promise.resolve();
    },
    cmcpShow: (session, screen) => {
      shows.push({ session, screen });
      return Promise.resolve();
    },
  };
  let now = 1000;
  const src: BridgeSources = {
    model: () => model,
    settings: () => settings,
    game: () => 'Trek',
    subscribe: (f) => {
      subs.push(f);
      return () => undefined;
    },
    now: () => now,
    setInterval: () => 1,
    clearInterval: () => undefined,
    setTimeout: () => 1,
    clearTimeout: () => undefined,
  };
  return { model, base, src, handlers, activations, shows, changed: () => subs.forEach((f) => f()), tick: (ms: number) => (now += ms) };
}

describe('cmcp bridge: the renderer engine calls on the model', () => {
  it('publishes the model as "cmcp", and a tree-less model when the screen goes away', () => {
    const w = fakeWorld();
    const b = new CmcpBridge(w.base, w.src);
    const got: CmcpUI[] = [];
    b.on('cmcp', (u) => got.push(u));
    b.start();
    expect(got).toHaveLength(1);
    expect(got[0].tree?.screen).toBe('ship/sensors');
    w.changed(); // nothing changed: nothing published
    expect(got).toHaveLength(1);
    w.model.layouts.w1 = undefined;
    w.changed();
    expect(got).toHaveLength(2);
    expect(got[1].tree).toBeNull();
    expect(b.state('w1')).toBeNull();
  });

  it('routes widget events to activate with the tree, node, event, value and window', async () => {
    const w = fakeWorld();
    const b = new CmcpBridge(w.base, w.src);
    b.start();
    await b.event('w1', 'c1.fire', 'click');
    await b.paneEvent('w1', 'cmcp.room.4', 'c2.list', 'select', { row: 2 });
    expect(w.activations).toEqual([
      { session: 'w1', a: { tree: 't-main', node: 'c1.fire', event: 'click', window: 'cmcp.main.3' } },
      { session: 'w1', a: { tree: 't-dock', node: 'c2.list', event: 'select', window: 'cmcp.room.4', value: { row: 2 } } },
    ]);
    const r = await b.event('w1', 'nope', 'click');
    expect(r.errors?.[0]).toMatch(/gone/);
  });

  it('routes screen choices and Alt+] to CmcpShow', async () => {
    const w = fakeWorld();
    const b = new CmcpBridge(w.base, w.src);
    b.start();
    await b.showScreen('w1', 'ship/tactical');
    expect(await b.cycleScreen('w1', 1)).toBe('ship/tactical');
    expect(await b.cycleScreen('w1', -1)).toBe('ship/tactical'); // two screens: either way is the other one
    expect(w.shows.map((s) => s.screen)).toEqual(['ship/tactical', 'ship/tactical', 'ship/tactical']);
  });

  it('keeps LOG and screen-off locally and republishes the view state', async () => {
    const w = fakeWorld({ cmcpPortDefault: 'compact' });
    const b = new CmcpBridge(w.base, w.src);
    const got: CmcpUI[] = [];
    b.on('cmcp', (u) => got.push(u));
    b.start();
    expect(await b.viewEvent('w1', 'log_toggle')).toBe('expanded');
    expect(await b.viewEvent('w1', 'log_toggle')).toBe('compact');
    expect(await b.viewEvent('w1', 'screen_toggle')).toBe('off');
    expect(got.at(-1)!.tree!.view!.state).toBe('off');
    await b.close('w1');
    expect(b.state('w1')!.tree!.view!.state).toBe('off');
  });

  it('turns cmcp.sound into audio, cmcp.event into notes and a hit shake, cmcp.notice into the notice line; pulses while red', () => {
    const w = fakeWorld();
    const b = new CmcpBridge(w.base, w.src);
    const audio: SoundMsg[] = [];
    const notes: unknown[] = [];
    const pulses: CmcpPulse[] = [];
    b.on('cmcp-audio', (m) => audio.push(m));
    b.on('cmcp-notes', (n) => notes.push(n));
    b.on('cmcp-pulse', (p) => pulses.push(p));
    b.start();
    expect(pulses.at(-1)).toMatchObject({ active: true, alert: 'red' });
    expect(pulses.at(-1)!.roles?.r).toMatch(/^#[0-9a-f]{6}$/);
    const js = w.handlers.get('cmcp-js')!;
    js({ session: 'w1', name: 'cmcp.sound', args: ['Sound.Play', { event: 'red_alert', loop: true, volume: 50 }] });
    expect(audio[0]).toMatchObject({ op: 'play', event: 'red_alert', loop: true, volume: 0.5, category: 'alert' });
    expect(audio[0].res?.kind).toBe('recipe');
    js({ session: 'w1', name: 'cmcp.event', args: [{ type: 'hit', data: { shield: true } }] });
    expect(notes).toEqual([{ session: 'w1', notes: [{ kind: 'event', event: { type: 'hit', level: undefined, text: undefined, data: { shield: true } } }] }]);
    expect(pulses.at(-1)!.shake?.active).toBe(true);
    js({ session: 'w1', name: 'cmcp.notice', args: ['Pack ship 1.2 ready'] });
    expect(b.state('w1')!.notice?.text).toBe('Pack ship 1.2 ready');
    w.handlers.get('sound')!({ session: 'w1', sound: 'click' });
    expect(audio[1]).toMatchObject({ op: 'play', event: 'click', category: 'ui' });
  });

  it('stops sounds for Sound.Stop / Sound.StopAll', () => {
    expect(soundMsg('w1', 'Sound.Stop', { key: 'bed' })).toMatchObject({ op: 'stop', key: 'bed' });
    expect(soundMsg('w1', 'Sound.StopAll', {})).toMatchObject({ op: 'stopall' });
  });
});

describe('withCmcpBridge: the engine the renderer gets', () => {
  it('serves the CMCP calls and events from the bridge and passes everything else through', async () => {
    const w = fakeWorld();
    const lineCb = vi.fn();
    const engine = {
      ...w.base,
      on: vi.fn((ev: string, cb: (p: unknown) => void) => {
        w.handlers.set(ev, cb);
        return () => undefined;
      }),
      input: vi.fn(() => Promise.resolve()),
    } as unknown as EngineAPI;
    const e = withCmcpBridge(engine, w.src);
    const got: CmcpUI[] = [];
    e.on('cmcp', (u) => got.push(u));
    e.on('line', lineCb);
    expect((engine.on as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])).toEqual(['cmcp-js', 'sound', 'session-removed', 'session-renamed', 'line']);
    w.changed();
    expect(got[0].tree?.theme).toBe('klingon');
    expect((await e.cmcpState('w1'))?.tree?.screen).toBe('ship/sensors');
    await e.cmcpShowScreen('w1', 'ship/tactical');
    expect(w.shows).toEqual([{ session: 'w1', screen: 'ship/tactical' }]);
    await e.cmcpEvent('w1', 'c1.fire', 'click');
    expect(w.activations[0].a).toMatchObject({ tree: 't-main', node: 'c1.fire', event: 'click' });
    await expect(e.cmcpCommand('w1', 'alert.set', {})).rejects.toThrow(/not available/);
    await e.input('w1', 'look');
    expect(engine.input).toHaveBeenCalledWith('w1', 'look');
  });
});

describe('the LCARS renderer on the bridge', () => {
  it('draws the screen in the skin (frame, nav from the frame, port, red alert) and sends nav and widget clicks back', async () => {
    const w = fakeWorld();
    const engine = {
      ...w.base,
      on: (ev: string, cb: (p: unknown) => void) => {
        w.handlers.set(ev, cb);
        return () => undefined;
      },
      cmcpReducedMotion: () => Promise.resolve(),
    } as unknown as EngineAPI;
    const e = withCmcpBridge(engine, w.src);
    const rt = new GfxRuntime();
    rt.paused = true;
    const ops: GfxOp[] = [];
    const apply = rt.apply.bind(rt);
    rt.apply = (o: GfxOp[]): void => {
      ops.push(...o);
      apply(o);
    };
    const ctl = new CmcpController(e, () => rt);
    ctl.attach();
    const created = ops.filter((o) => o.op === 'create');
    const ids = created.map((o) => String(o.id));
    expect(ids).toContain('cmcp.port');
    expect(ids).toContain('portframe');
    expect(ids).toContain('alertedge'); // red alert: the edge
    const nav = created.filter((o) => String(o.id).startsWith('nv.nav'));
    // the klingon skin's own tab names for the frame's screens
    expect(nav.map((o) => (o.props as { text: string }).text)).toEqual(expect.arrayContaining(['WEAPONS']));
    // a nav tab: the screen through CmcpShow
    const tac = nav.find((o) => (o.props as { text: string }).text === 'WEAPONS')!;
    ctl.handleGfxEvent('w1', { scene: 'cmcp', id: String(tac.id), event: 'click', x: 0, y: 0 });
    // a widget: its activation
    const fire = created.find((o) => String(o.id).startsWith('c1.fire'));
    expect(fire).toBeTruthy();
    await Promise.resolve();
    expect(w.shows).toEqual([{ session: 'w1', screen: 'ship/tactical' }]);
    // LOG: the text expands (the view state comes back in the model)
    const log = created.find((o) => o.id === 'logbtn')!;
    ctl.handleGfxEvent('w1', { scene: 'cmcp', id: String(log.id), event: 'click', x: 0, y: 0 });
    await Promise.resolve();
    await Promise.resolve();
    expect(ctl.logState('w1')).toBe(true);
  });
});
