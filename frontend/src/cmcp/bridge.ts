// The engine side squatClient's CMCP renderer expects, for the WaypointMU Client. squatClient's renderer (controller.ts, PaneHost.tsx)
// was fed by squatClientDaemon's Go CMCP core: "cmcp" models, "cmcp-pulse" samples, "cmcp-notes", "cmcp-audio", and cmcp* calls. Here
// CMCP 0.2 runs in the cmcp-0.2 extension and reaches the window as the widget-tree model (model/) plus "cmcp-js" events, so this bridge
// builds the CmcpUI from the model (adapter.ts), keeps the view state the core kept (LOG, screen off), synthesises the red-alert pulse,
// the alert ambience and the hit shake from the alert state and the extension's events, and routes the renderer's calls back:
// widget events -> activate (the extension runs the pack's actions), screen choices -> CmcpShow.
import type { EngineAPI, EngineEventName, EngineEvents } from '../api/types';
import type { Activation } from '../model/types';
import { useModel } from '../model/store';
import { useSessions, useSettings } from '../state/stores';
import { buildUi, locateNode, SYNTH_PORT, type AdapterSettings, type ViewState } from './adapter';
import { SKINS } from './skins';
import { soundMsg, recipeFor } from './sounds';
import type { CmcpEventResult, CmcpPulse, CmcpUI } from './types';

/** What the bridge needs of the real engine. */
export type BridgeBase = Pick<EngineAPI, 'on' | 'activate' | 'cmcpShow'>;

/** The events the bridge produces itself (the renderer subscribes to them through the engine). */
export const BRIDGE_EVENTS = new Set<string>(['cmcp', 'cmcp-pulse', 'cmcp-notes', 'cmcp-audio']);

export interface BridgeSettings extends AdapterSettings {
  cmcpAlertPulse?: 'theme' | 'on' | 'off';
  cmcpAlertAmbient?: 'theme' | 'on' | 'off';
  cmcpHitShake?: 'theme' | 'on' | 'off';
}

export interface BridgeSources {
  model(): { trees: Parameters<typeof buildUi>[0]['trees']; layouts: Record<string, Parameters<typeof buildUi>[0]['layout']> };
  settings(): BridgeSettings;
  game(session: string): string;
  subscribe(f: () => void): () => void;
  now(): number;
  setInterval(f: () => void, ms: number): unknown;
  clearInterval(h: unknown): void;
  setTimeout(f: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
}

const storeSources = (): BridgeSources => ({
  model: () => useModel.getState(),
  settings: () => useSettings.getState().settings as BridgeSettings,
  game: (s) => useSessions.getState().sessions[s]?.name ?? '',
  subscribe: (f) => {
    const a = useModel.subscribe(f);
    const b = useSettings.subscribe(f);
    return () => { a(); b(); };
  },
  now: () => Date.now(),
  setInterval: (f, ms) => setInterval(f, ms),
  clearInterval: (h) => clearInterval(h as number),
  setTimeout: (f, ms) => setTimeout(f, ms),
  clearTimeout: (h) => clearTimeout(h as number),
});

type Listener = (p: unknown) => void;

interface Sess {
  view: ViewState;
  notice?: { id: string; text: string; kind?: string };
  noticeTimer?: unknown;
  ui: CmcpUI | null;
  json: string;
  pulseTimer?: unknown;
  pulseJson: string;
  shakeUntil: number;
}

/** "#rrggbb" mixed towards another colour by t (0..1). */
export function mix(a: string, b: string, t: number): string {
  const p = (c: string): number[] => {
    const h = c.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) || 0);
  };
  const x = p(a), y = p(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

const PULSE_MS = 2000;
const SHAKE_MS = 450;

export class CmcpBridge {
  private subs = new Map<string, Set<Listener>>();
  private sess = new Map<string, Sess>();
  private offs: (() => void)[] = [];
  private rev = 0;
  private noticeN = 0;
  reduceMotion = false;

  constructor(private base: BridgeBase, private src: BridgeSources = storeSources()) {}

  start(): () => void {
    this.offs.push(
      this.src.subscribe(() => this.refreshAll()),
      this.base.on('cmcp-js', (p) => this.onJs(p)),
      this.base.on('sound', (p) => this.onWmSound(p)),
      this.base.on('session-removed', (p) => this.drop(p.id)),
      // a renamed world's tab: what was kept for the old id is made again for the new one
      this.base.on('session-renamed', (p) => { this.drop(p.from); this.refreshAll(); }),
    );
    this.refreshAll();
    return () => this.dispose();
  }

  dispose(): void {
    this.offs.forEach((f) => f());
    this.offs = [];
    for (const id of [...this.sess.keys()]) this.drop(id);
  }

  on<E extends EngineEventName>(event: E, cb: (payload: EngineEvents[E]) => void): () => void {
    let set = this.subs.get(event);
    if (!set) this.subs.set(event, (set = new Set()));
    set.add(cb as Listener);
    // a renderer that subscribes late gets the screens already up
    if (event === 'cmcp') for (const s of this.sess.values()) if (s.ui) (cb as Listener)(s.ui);
    return () => set.delete(cb as Listener);
  }

  private emit<E extends EngineEventName>(event: E, p: EngineEvents[E]): void {
    for (const f of [...(this.subs.get(event) ?? [])]) f(p);
  }

  private st(session: string): Sess {
    let s = this.sess.get(session);
    if (!s) this.sess.set(session, (s = { view: 'default', ui: null, json: '', pulseJson: '', shakeUntil: 0 }));
    return s;
  }

  private drop(session: string): void {
    const s = this.sess.get(session);
    if (!s) return;
    this.src.clearInterval(s.pulseTimer);
    this.src.clearTimeout(s.noticeTimer);
    this.sess.delete(session);
  }

  // ---------------------------------------------------------------- the model

  /** The sessions to look at: every world with a layout, and every one the bridge has drawn. */
  refreshAll(): void {
    const ids = new Set([...Object.keys(this.src.model().layouts), ...this.sess.keys()]);
    for (const id of ids) this.refresh(id);
  }

  /** Builds the session's CmcpUI and publishes it when it changed ("cmcp" with tree null takes a screen away). */
  refresh(session: string): void {
    const m = this.src.model();
    const s = this.st(session);
    const ui = buildUi({ session, layout: m.layouts[session], trees: m.trees, view: s.view, settings: this.src.settings(), rev: this.rev, notice: s.notice, game: this.src.game(session) });
    const json = ui ? JSON.stringify({ ...ui, rev: 0 }) : '';
    if (json !== s.json) {
      s.json = json;
      if (ui) {
        ui.rev = ++this.rev;
        s.ui = ui;
        this.emit('cmcp', ui);
      } else if (s.ui) {
        // the screen went away: an empty model closes the scene and the panes
        const gone: CmcpUI = { ...s.ui, rev: ++this.rev, tree: null, panes: [], notice: undefined };
        s.ui = null;
        this.emit('cmcp', gone);
      }
    }
    this.pulse(session);
  }

  state(session: string): CmcpUI | null {
    return this.sess.get(session)?.ui ?? null;
  }

  // ---------------------------------------------------------------- alert pulse, ambience, hit shake

  private alertLevel(s: Sess): string {
    return s.ui?.alert ?? 'green';
  }

  /** One sample of what the core used to send as "cmcp-pulse"; the timer runs only while something moves. */
  private sample(session: string, s: Sess): CmcpPulse {
    const set = this.src.settings();
    const alert = this.alertLevel(s);
    const skin = SKINS[s.ui?.tree?.theme ?? ''] ?? SKINS.tng;
    const red = skin.pal.red;
    const now = this.src.now();
    const pulsing = alert === 'red' && set.cmcpAlertPulse !== 'off' && !this.reduceMotion && !!s.ui;
    const p: CmcpPulse = { session, active: pulsing, level: 0, phase: 'steady', alert };
    if (pulsing) {
      const ph = (now % PULSE_MS) / PULSE_MS;
      const lv = 0.5 - 0.5 * Math.cos(2 * Math.PI * ph);
      p.level = Math.round(lv * 100) / 100;
      p.phase = ph < 0.5 ? 'rise' : 'fall';
      p.periodMs = PULSE_MS;
      p.roles = { r: mix(red.r, '#000000', 0.55 * p.level), x: mix(red.x, '#000000', 0.45 * p.level) };
      p.edge = p.roles.r;
    }
    if (set.cmcpAlertAmbient === 'on' && s.ui && (alert === 'red' || alert === 'yellow')) {
      const edge = alert === 'red' ? red.r : '#ffcc33';
      p.ambient = { edge, roles: ['r'], hueBg: alert === 'red' ? red.bg : undefined };
    }
    if (now < s.shakeUntil) {
      const left = (s.shakeUntil - now) / SHAKE_MS;
      const a = 10 * left;
      p.shake = { active: true, x: Math.round((Math.random() * 2 - 1) * a), y: Math.round((Math.random() * 2 - 1) * a) };
    } else if (s.shakeUntil) {
      s.shakeUntil = 0;
      p.shake = { active: false, x: 0, y: 0 };
    }
    return p;
  }

  /** Publishes the pulse state when it changed, and keeps a timer running while the pulse or a shake moves. */
  private pulse(session: string): void {
    const s = this.sess.get(session);
    if (!s) return;
    const p = this.sample(session, s);
    const moving = p.active || !!p.shake?.active;
    const json = JSON.stringify({ ...p, level: p.active ? p.level : 0 });
    if (json !== s.pulseJson) {
      s.pulseJson = json;
      this.emit('cmcp-pulse', p);
    }
    if (moving && s.pulseTimer === undefined) s.pulseTimer = this.src.setInterval(() => this.pulse(session), p.shake?.active ? 33 : 100);
    else if (!moving && s.pulseTimer !== undefined) {
      this.src.clearInterval(s.pulseTimer);
      s.pulseTimer = undefined;
    }
  }

  // ---------------------------------------------------------------- the extension's events

  private onJs(p: EngineEvents['cmcp-js']): void {
    const args = p.args ?? [];
    switch (p.name) {
      case 'cmcp.sound': {
        const m = soundMsg(p.session, String(args[0] ?? ''), args[1]);
        if (m) this.emit('cmcp-audio', m);
        return;
      }
      case 'cmcp.event': {
        const e = (args[0] ?? {}) as { type?: string; level?: string; text?: string; data?: Record<string, unknown> };
        if (!e.type) return;
        this.emit('cmcp-notes', { session: p.session, notes: [{ kind: 'event', event: { type: e.type, level: e.level, text: e.text, data: e.data } }] });
        if (e.type === 'hit' && this.src.settings().cmcpHitShake !== 'off' && !this.reduceMotion) {
          const s = this.st(p.session);
          s.shakeUntil = this.src.now() + SHAKE_MS;
          if (s.pulseTimer !== undefined) {
            this.src.clearInterval(s.pulseTimer); // a faster tick while it shakes
            s.pulseTimer = undefined;
          }
          this.pulse(p.session);
        }
        return;
      }
      case 'cmcp.notice': {
        const text = String(args[0] ?? '');
        const s = this.st(p.session);
        this.src.clearTimeout(s.noticeTimer);
        s.notice = text ? { id: `n${++this.noticeN}`, text } : undefined;
        if (text) s.noticeTimer = this.src.setTimeout(() => { s.notice = undefined; this.refresh(p.session); }, 10000);
        this.refresh(p.session);
        return;
      }
      default:
        return; // cmcp.echo: the engine already shows the typed form of a command
    }
  }

  private onWmSound(p: EngineEvents['sound']): void {
    if (!p.sound) return;
    const r = recipeFor(p.sound);
    this.emit('cmcp-audio', { session: p.session, op: 'play', event: p.sound, category: 'ui', volume: 1, priority: r.priority, res: { kind: 'recipe', recipe: r.recipe } });
  }

  // ---------------------------------------------------------------- the renderer's calls

  /** A widget event of the main screen: the extension runs the pack's actions for it. */
  event(session: string, path: string, event: string, value?: unknown, window?: string): Promise<CmcpEventResult> {
    if (path === SYNTH_PORT) return Promise.resolve({ tickets: [] });
    const m = this.src.model();
    const at = locateNode(m.layouts[session], m.trees, path, window);
    if (!at) return Promise.resolve({ tickets: [], errors: [`${path}: that screen is gone`] });
    const a: Activation = { tree: at.tree, node: path, event, window: at.window, ...(value === undefined ? {} : { value }) };
    return this.base.activate(session, a).then(() => ({ tickets: [] }));
  }

  /** A widget event of a docked or floating context (its pane key is its window). */
  paneEvent(session: string, pane: string, path: string, event: string, value?: unknown): Promise<CmcpEventResult> {
    return this.event(session, path, event, value, pane);
  }

  /** LOG and screen off: the state machine the shared core kept (log_toggle: expanded <-> default; screen_toggle: off <-> default). */
  viewEvent(session: string, ev: 'log_toggle' | 'screen_toggle'): Promise<string> {
    const s = this.st(session);
    if (ev === 'log_toggle') s.view = s.view === 'expanded' ? 'default' : 'expanded';
    else s.view = s.view === 'off' ? 'default' : 'off';
    this.refresh(session);
    return Promise.resolve(s.ui?.tree?.view?.state ?? s.view);
  }

  showScreen(session: string, screen: string): Promise<void> {
    return this.base.cmcpShow(session, screen);
  }

  /** Alt+] / Alt+[: the next or previous screen of the frame's nav column. */
  cycleScreen(session: string, dir: number): Promise<string> {
    const list = this.state(session)?.screens ?? [];
    if (list.length < 2) return Promise.reject(new Error('this console has no other screen'));
    const i = Math.max(0, list.findIndex((o) => o.active));
    const next = list[(((i + (dir > 0 ? 1 : -1)) % list.length) + list.length) % list.length];
    return this.base.cmcpShow(session, next.id).then(() => next.id);
  }

  /** The console's X: the screen is put away here (the text gets the area; Alt+S or the Console button brings it back). */
  close(session: string): Promise<void> {
    const s = this.st(session);
    s.view = 'off';
    this.refresh(session);
    return Promise.resolve();
  }
}

const unavailable = (what: string) => (): Promise<never> => Promise.reject(new Error(`${what} is not available here`));

/**
 * The engine with the CMCP calls and events served by a bridge over the widget-tree model. Everything else goes to `engine` unchanged.
 */
export function withCmcpBridge<T extends EngineAPI>(engine: T, src?: BridgeSources): T {
  const b = new CmcpBridge(engine, src);
  const over: Partial<Record<keyof EngineAPI, unknown>> = {
    on: <E extends EngineEventName>(ev: E, cb: (p: EngineEvents[E]) => void) => (BRIDGE_EVENTS.has(ev) ? b.on(ev, cb) : engine.on(ev, cb)),
    cmcpState: (s: string) => Promise.resolve(b.state(s)),
    cmcpEvent: (s: string, path: string, ev: string, v?: unknown) => b.event(s, path, ev, v),
    cmcpPaneEvent: (s: string, pane: string, path: string, ev: string, v?: unknown) => b.paneEvent(s, pane, path, ev, v),
    cmcpViewEvent: (s: string, ev: 'log_toggle' | 'screen_toggle') => b.viewEvent(s, ev),
    cmcpShowScreen: (s: string, screen: string) => b.showScreen(s, screen),
    cmcpCycleScreen: (s: string, dir: number) => b.cycleScreen(s, dir),
    cmcpClose: (s: string) => b.close(s),
    cmcpPinScreen: () => Promise.resolve(),
    cmcpViewport: () => Promise.resolve(),
    cmcpReducedMotion: (on: boolean) => {
      b.reduceMotion = on;
      return Promise.resolve();
    },
    cmcpCommand: unavailable('That command'),
    cmcpSetUi: unavailable('Screen state'),
    cmcpSprite: unavailable('Sprites'),
    cmcpThemeDoc: unavailable('Theme packs'),
    cmcpPackConsent: unavailable('Pack consent'),
  };
  b.start();
  return new Proxy(engine, {
    get(t, k, r) {
      if (typeof k === 'string' && k in over) return over[k as keyof EngineAPI];
      const v: unknown = Reflect.get(t, k, r);
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
}
