import type { DeveloperInfo, GpEvent, GplusOp, GplusView, GplusWidgetInfo } from './gplus';
import type { CmcpEventResult, CmcpNote, CmcpPulse, CmcpUI } from '../cmcp/types';
import type { Activation, ModelState } from '../model/types';
import { MockMudlet } from './mock-mudlet';
import type {
  LibraryItem,
  LibraryOp,
  PackageAction,
  PackageConsent,
  PackageData,
  PackageInfo,
  PackageUpdate,
  PkgSettingsView,
  PackageWhere,
  RepoListing,
  WorldPackages,
} from './mudlet';
import { DEFAULT_SETTINGS } from './types';
import type {
  ConnectSettings,
  HintSettings,
  PoppedPanel,
  RelayBook,
  RelayWorld,
  RelayWorldChange,
  RelayWorldPut,
  WindowEntry,
  WorldFileInfo,
  WorldPin,
  WorldTypes,
} from './types';
import { MockScripting } from './mock-scripting';
import type { ScriptLogEntry } from './scripting';
import { GAME_TYPES } from '../lib/modules';
import { mergeLimits, validateLimits } from '../lib/scriptLimits';
import type {
  AddonCommand,
  MenuCommand,
  MenuEntry,
  MenuModel,
  GrantInfo,
  PermAnswer,
  PermQuestion,
  TlsQuestion,
  DiagInfo,
  DiagStatus,
  DiagZipOptions,
  DiagZipResult,
  ConnectTarget,
  LayoutBundle,
  LayoutInfo,
  LayoutStarter,
  ThemeFile,
  DiagReport,
  BugReportFile,
  BugReportExtras,
  BugReportInfo,
  DiagLevel,
  EditAttrFlagResult,
  EditAttrLockResult,
  EditAttrOwnerResult,
  EditExamineResult,
  EditLinesResult,
  EditReplyResult,
  EditTestLockResult,
  EditAttrInfoResult,
  EditAttrResult,
  EditCatalogResult,
  EditControlsResult,
  EditDetailsResult,
  EditNearbyResult,
  EditObjectResult,
  EditResolveResult,
  EditResult,
  EditSearchResult,
  EngineAPI,
  EngineEventName,
  EngineEvents,
  FileResult,
  ScriptFolders,
  HistoryEntry,
  HistoryPage,
  HistoryQueryOpts,
  LibStatus,
  AskQuestion,
  Line,
  LineKind,
  SearchHit,
  SessionInfo,
  Settings,
  SpeechEvent,
  SpeechRoute,
  SpeechStatus,
  SessionData as TFSessionData,
  SquatterConfig,
  SquatterKind,
  TFAutomation,
  TFExecResult,
  TFKeyResult,
  TFScript,
  TFScriptResult,
  TFPreset,
  TFWorld,
  TFWorldPut,
  Span,
  WorldConfig,
  GfxOp,
} from './types';
import { chatterLine, roomLines, sampleGroup } from './mock-samples';
import { MockGame } from './mock-game';
import { MOCK_EMOJI_TSV } from './mock-emoji';

/** A speech call the mock recorded. */
export interface MockSpeechCall {
  op: 'start' | 'stop' | 'cancel' | 'consent';
  session?: string;
  route?: SpeechRoute;
  mode?: string;
  allow?: boolean;
}

export interface MockOptions {
  /** Stream sample lines into connected sessions on a timer. */
  stream?: boolean;
  streamIntervalMs?: number;
  connectDelayMs?: number;
  /** "demo": seeded sessions incl. an ended one and unread backlog. "empty": nothing. */
  scenario?: 'demo' | 'empty' | 'tf';
}

/** Canned text the mock returns for any path it has not been given (see MockEngine.setFile). */
const MOCK_UPLOAD = '@@ demo upload\n&GREET me=Hello,\n  [name(%#)]\n\nthink uploaded\n';

const plain = (spans: Span[]): string => spans.map((s) => s.s).join('');

export const MOCK_FINGERPRINT = 'SHA256:3f:9a:1c:de:ad:be:ef:00:11:22:33:44:55:66:77:88';

type Listener = (p: never) => void;

/** Same rule as engine.MaskSecret: connect/create <name> <password> and @password lines. */
const SECRET_RES = [
  /^\s*(?:co|con|conn|conne|connec|connect|cr|cre|crea|creat|create)\s+(?:"[^"]*"|\S+)\s+\S/i,
  /^\s*@(?:pass|password|newpass|newpassword)\s+\S/i,
];
const hasSecret = (text: string): boolean =>
  text.split('\n').some((l) => SECRET_RES.some((re) => re.test(l.replace(/\r$/, ''))));

interface SessionData {
  info: SessionInfo;
  lines: Line[];
  acked: number;
  timer?: ReturnType<typeof setInterval>;
  tick: number;
  password?: boolean;
}

export class MockEngine implements EngineAPI {
  private listeners = new Map<string, Set<Listener>>();
  private worlds: WorldConfig[] = [];
  private squatters: SquatterConfig[] = [];
  private pending = new Map<string, SquatterConfig>();
  private tfWorlds = new Map<string, TFWorld[]>();
  private tfTemp = 0;
  private tfScripts = new Map<string, Map<string, { content: string; mtime: number }>>();
  /** Mock of TinyFugue's squat_scripts setting: 'off' refuses, 'safe' / 'on' accept. */
  tfScriptsMode: 'off' | 'safe' | 'on' = 'safe';
  private gmcpData = new Map<string, Record<string, unknown>>();
  private msdpData = new Map<string, Record<string, unknown>>();
  private settings: Settings = { ...DEFAULT_SETTINGS };
  /** Libraries, extensions and the Script log (Preferences > Scripting and Extensions). */
  readonly scripting = new MockScripting((id) => this.emit('extensions', { id }));
  /** Packages and Mudlet's repository (mock-mudlet.ts). */
  readonly mudlet = new MockMudlet((e, p) => this.emit(e, p as EngineEvents[typeof e]));
  private sessions = new Map<string, SessionData>();
  private passwords = new Map<string, string>();
  private counter = 0;
  private opts: Required<MockOptions>;
  private fg = '';
  /** Every input sent, for tests and demos. */
  readonly sent: { session: string; text: string }[] = [];
  /** Per-world command history, oldest first (key: world id, else host:port). */
  private histories = new Map<string, { list: HistoryEntry[]; next: number }>();

  constructor(opts: MockOptions = {}) {
    this.opts = {
      stream: opts.stream ?? false,
      streamIntervalMs: opts.streamIntervalMs ?? 900,
      connectDelayMs: opts.connectDelayMs ?? 0,
      scenario: opts.scenario ?? 'demo',
    };
    this.worlds = [
      this.world('w-hogwarts', 'Hogwarts MUSH', 'mush.example.com', 4201, true, 'Fantasy'),
      this.world('w-moon', 'Moon Base Alpha', 'moon.example.org', 6250, false, 'Sci-Fi'),
      this.world('w-realm', 'Old Realm', 'realm.example.net', 4000, false, 'Fantasy'),
      this.world('w-login', 'Login Demo', 'login.example.net', 7000, true, 'Demo'),
    ];
    this.squatters = [
      {
        id: 'sq-home',
        name: 'Home server',
        host: 'squat.example.com',
        port: 7443,
        fingerprint: MOCK_FINGERPRINT,
        paired: true,
      },
    ];
    // the Home server relay's own worlds (its group in the World manager): this device is its admin
    this.relayBooks.set('sq-home', {
      relay: 'sq-home',
      worlds: [
        { name: 'dune', host: 'dune.example.org', port: '2000', passSet: false, rev: 3 },
        {
          name: 'startrekkin',
          host: 'startrekkin.net',
          port: '1791',
          passSet: true,
          rev: 2,
          group: 'Star Trek',
          gameType: 'pennmush',
        },
      ],
      groups: ['Star Trek'],
      rev: 4,
      role: 'admin',
    });
    if (this.opts.scenario === 'demo') this.seedDemo();
    if (this.opts.scenario === 'tf') this.seedTF();
  }

  /** Scenario 'tf': a paired TinyFugue squatter with one session TinyFugue controls. */
  private seedTF(): void {
    this.squatters.push({
      id: 'sq-tf',
      name: 'Home TinyFugue',
      host: 'tf.example.com',
      port: 10328,
      fingerprint: MOCK_FINGERPRINT,
      paired: true,
      kind: 'tf-squatterd',
      role: 'admin',
      instance: 'tf-1',
      features: ['worldedit', 'tfexec', 'gmcp', 'msdp', 'control'],
      state: 'connected',
    });
    this.tfWorlds.set('sq-tf', [
      { name: 'alpha', host: 'alpha.example.org', port: '4201', type: 'tiny', char: 'bob', passSet: true },
      { name: 'beta', host: 'beta.example.org', port: '6250', passSet: false },
    ]);
    const sd = this.makeSession('', 'alpha', 'alpha.example.org', 4201, false, 'connected');
    sd.info.via = 'sq-tf';
    sd.info.link = 'attached';
    sd.info.tf = { world: 'alpha', fg: true, input: 'tf', automation: 'tf' };
    this.preload(sd, 20);
    this.fg = sd.info.id;
  }

  private world(
    id: string,
    name: string,
    host: string,
    port: number,
    tls: boolean,
    group: string,
  ): WorldConfig {
    return {
      id,
      name,
      host,
      port,
      tls,
      tlsVerify: 'strict',
      encoding: 'utf-8',
      via: 'direct',
      group,
      login: { template: 'connect {name} {password}', charName: 'Guest', hasPassword: false },
    };
  }

  private seedDemo(): void {
    const now = Date.now();
    const a = this.makeSession(
      'w-hogwarts',
      'Hogwarts MUSH',
      'mush.example.com',
      4201,
      true,
      'connected',
      now - 3600_000,
    );
    this.preload(a, 300);
    a.acked = a.info.lastSeq; // foreground, caught up
    a.info.unread = 0;
    const b = this.makeSession(
      'w-moon',
      'Moon Base Alpha',
      'moon.example.org',
      6250,
      false,
      'connected',
      now - 7200_000,
    );
    this.preload(b, 40);
    b.acked = b.info.lastSeq - 12;
    this.refreshUnread(b);
    const c = this.makeSession(
      'w-realm',
      'Old Realm',
      'realm.example.net',
      4000,
      false,
      'connected',
      now - 9000_000,
    );
    this.preload(c, 25);
    c.acked = c.info.lastSeq - 25;
    this.appendLine(
      c,
      [{ s: 'The server is going down for maintenance. Back in 5 minutes.', fg: 11 }],
      'game',
      false,
      false,
    );
    this.appendLine(c, [{ s: 'Connection closed by foreign host.', fg: 1 }], 'system', false, false);
    this.refreshUnread(c);
    this.endData(c, 'remote_closed', 'EOF from server', now - 600_000);
    const d = this.makeSession(
      'w-login',
      'Login Demo',
      'login.example.net',
      7000,
      true,
      'connected',
      now - 1000,
    );
    this.appendLine(d, [{ s: 'Welcome to Login Demo!', fg: 11 }], 'game');
    this.appendLine(d, [{ s: 'Password: ' }], 'game', true);
    d.info.remoteEcho = true;
    d.password = true;
    this.fg = a.info.id;
    this.startStreams();
  }

  private preload(sd: SessionData, n: number): void {
    for (let i = 0; i < n; i++) {
      const g = sampleGroup(i);
      for (const spans of g) this.appendLine(sd, spans, 'game', false, false);
    }
  }

  private makeSession(
    worldId: string,
    name: string,
    host: string,
    port: number,
    tls: boolean,
    state: SessionInfo['state'],
    startedAt = Date.now(),
  ): SessionData {
    const id = `s-${(++this.counter).toString(16).padStart(6, '0')}`;
    const info: SessionInfo = {
      id,
      name,
      host,
      port,
      tls,
      state,
      startedAt,
      firstSeq: 0,
      lastSeq: 0,
      unread: 0,
      attached: 1,
      remoteEcho: false,
      via: this.worlds.find((w) => w.id === worldId)?.via ?? 'direct',
      ...(worldId ? { worldId } : {}),
      // the mock game is a PennMUSH-like one (what the Object Editor module is for)
      gameType: 'pennmush',
      gameFamily: 'mush',
      gameTypeSource: 'probe',
    };
    const sd: SessionData = { info, lines: [], acked: 0, tick: 0 };
    this.sessions.set(id, sd);
    return sd;
  }

  private startStreams(): void {
    if (!this.opts.stream) return;
    for (const sd of this.sessions.values()) this.startStream(sd);
  }

  private startStream(sd: SessionData): void {
    if (!this.opts.stream || sd.timer || sd.info.state !== 'connected' || sd.password) return;
    sd.timer = setInterval(() => {
      for (const spans of sampleGroup(sd.tick++)) this.appendLine(sd, spans, 'game');
    }, this.opts.streamIntervalMs);
  }

  private stopStream(sd: SessionData): void {
    if (sd.timer) clearInterval(sd.timer);
    sd.timer = undefined;
  }

  /** Stop all timers (tests / HMR). */
  dispose(): void {
    for (const sd of this.sessions.values()) this.stopStream(sd);
  }

  private refreshUnread(sd: SessionData): void {
    sd.info.unread = Math.max(0, sd.info.lastSeq - sd.acked);
  }

  private emit<E extends EngineEventName>(event: E, payload: EngineEvents[E]): void {
    const set = this.listeners.get(event);
    if (set) for (const cb of [...set]) (cb as (p: EngineEvents[E]) => void)(payload);
  }

  private snapshot(sd: SessionData): SessionInfo {
    return { ...sd.info };
  }

  private appendLine(sd: SessionData, spans: Span[], kind: LineKind, prompt = false, live = true): Line {
    const seq = sd.info.lastSeq + 1;
    const line: Line = {
      session: sd.info.id,
      seq,
      ts: Date.now(),
      kind,
      spans,
      ...(prompt ? { prompt: true as const } : {}),
    };
    sd.lines.push(line);
    sd.info.lastSeq = seq;
    if (sd.info.firstSeq === 0) sd.info.firstSeq = seq;
    if (kind === 'game') {
      const txt = plain(spans).trim();
      if (txt) sd.info.lastText = txt;
    }
    this.refreshUnread(sd);
    if (live) {
      this.emit('line', line);
      this.emit('session', this.snapshot(sd));
    }
    return line;
  }

  /** Test/demo hook: inject a game line into a session as if the server sent it. */
  pushLine(sessionId: string, spans: Span[], kind: LineKind = 'game'): Line {
    return this.appendLine(this.must(sessionId), spans, kind);
  }

  /** Test/demo hook: end a session. */
  endSession(sessionId: string, reason: string, detail?: string): void {
    this.endData(this.must(sessionId), reason, detail);
  }

  private endData(sd: SessionData, reason: string, detail?: string, at = Date.now()): void {
    this.stopStream(sd);
    sd.info.state = 'ended';
    sd.info.endedAt = at;
    sd.info.endReason = reason;
    if (detail) sd.info.endDetail = detail;
    sd.info.remoteEcho = false;
    sd.info.attached = 0;
    this.emit('session', this.snapshot(sd));
  }

  private must(id: string): SessionData {
    const sd = this.sessions.get(id);
    if (!sd) throw new Error(`no such session: ${id}`);
    return sd;
  }

  // ---- worlds + settings
  async listWorlds(): Promise<WorldConfig[]> {
    return this.worlds.map((w) => ({ ...w }));
  }
  async saveWorld(w: WorldConfig): Promise<WorldConfig> {
    if (w.scriptLimits) {
      const bad = validateLimits(mergeLimits(this.settings.scriptLimits ?? {}, w.scriptLimits));
      if (bad) throw new Error(bad);
    }
    const saved: WorldConfig = { ...w, id: w.id || `w-${++this.counter}` };
    if (saved.login)
      saved.login = { ...saved.login, hasPassword: saved.login.hasPassword || this.passwords.has(saved.id) };
    const i = this.worlds.findIndex((x) => x.id === saved.id);
    if (i >= 0) this.worlds[i] = saved;
    else this.worlds.push(saved);
    return { ...saved };
  }
  async deleteWorld(id: string): Promise<void> {
    this.worlds = this.worlds.filter((w) => w.id !== id);
    this.passwords.delete(id);
  }
  async setWorldPassword(id: string, password: string): Promise<void> {
    const w = this.worlds.find((x) => x.id === id);
    if (!w) throw new Error(`no such world: ${id}`);
    if (password) this.passwords.set(id, password);
    else this.passwords.delete(id);
    w.login = {
      template: w.login?.template ?? 'connect {name} {password}',
      ...w.login,
      hasPassword: !!password,
    };
  }
  async getSettings(): Promise<Settings> {
    return { ...this.settings };
  }
  async saveSettings(s: Settings): Promise<void> {
    // App.SaveSettings checks the limits (core.ScriptLimits.Validate); so does the mock
    const bad = validateLimits(s.scriptLimits ?? {});
    if (bad) throw new Error(bad);
    this.settings = { ...s };
  }

  // ---- permissions (docs/design/06 "Permissions")
  private permQuestions: PermQuestion[] = [];
  private permNext = 0;
  private grantList: GrantInfo[] = [];
  /** Every answer given, for tests. */
  readonly permAnswers: { id: number; answer: PermAnswer }[] = [];
  /** Addon commands by session (demos and tests: addAddonCommand). */
  addonCmds: Record<string, AddonCommand[]> = {};
  addonRuns: { session: string; id: number }[] = [];
  private addonNext = 0;
  /** A script adds a command (demos and tests): emits `addon-commands`. */
  addAddonCommand(session: string, c: Partial<AddonCommand> & { name: string }): AddonCommand {
    const cmd: AddonCommand = {
      package: '',
      menu: true,
      toolbar: true,
      enabled: true,
      ...c,
      id: ++this.addonNext,
    };
    (this.addonCmds[session] ??= []).push(cmd);
    this.emit('addon-commands', { session });
    this.emit('menus', this.menuModelNow());
    return cmd;
  }
  async addonCommands(session: string): Promise<AddonCommand[]> {
    return (this.addonCmds[session] ?? []).map((c) => ({ ...c }));
  }
  async runAddonCommand(session: string, id: number): Promise<void> {
    const c = (this.addonCmds[session] ?? []).find((x) => x.id === id);
    if (!c) throw new Error(`no command ${id}`);
    if (!c.enabled) throw new Error(`the command "${c.name}" is switched off`);
    this.addonRuns.push({ session, id });
  }
  async removeAddonCommand(session: string, id: number): Promise<boolean> {
    const before = this.addonCmds[session]?.length ?? 0;
    this.addonCmds[session] = (this.addonCmds[session] ?? []).filter((x) => x.id !== id);
    const removed = this.addonCmds[session].length < before;
    if (removed) {
      this.emit('addon-commands', { session });
      this.emit('menus', this.menuModelNow());
    }
    return removed;
  }
  // ---- world menus (waypointmu 25 3.6, 5.4): the addon commands of the world in front, plus app-wide ones
  /** App-wide menu items and toolbar buttons (client-level extensions): addAppMenuItem. */
  appCmds: MenuCommand[] = [];
  menuRuns: { world: string; id: number }[] = [];
  /** A client-level extension adds an app-wide item (demos and tests): emits `menus`. */
  addAppMenuItem(c: Partial<MenuCommand> & { name: string }): MenuCommand {
    const cmd: MenuCommand = {
      package: '',
      menu: true,
      toolbar: false,
      enabled: true,
      ...c,
      id: ++this.addonNext,
    };
    this.appCmds.push(cmd);
    this.emit('menus', this.menuModelNow());
    return cmd;
  }
  /** A world's script or package adds a menu item (top: its world's own menu): emits `menus`. */
  addMenuItem(world: string, c: Partial<MenuCommand> & { name: string }): MenuCommand {
    const cmd = this.addAddonCommand(world, { toolbar: false, ...c } as Partial<AddonCommand> & {
      name: string;
    });
    return cmd as MenuCommand;
  }
  /** The model the engine's wm.Menus gives for the world in front (menus.go). */
  menuModelNow(): MenuModel {
    const world = this.fg;
    const owner = (c: MenuCommand, w: string): string =>
      `${c.package ? `package ${c.package}` : 'your scripts'}${w ? ` in world ${w}` : ''}`;
    const tree = (cs: MenuCommand[], w: string): MenuEntry[] => {
      const root: MenuEntry[] = [];
      for (const c of cs) {
        let at = root;
        for (const p of (c.menuPath ?? '')
          .split('/')
          .map((x) => x.trim())
          .filter(Boolean)) {
          let e = at.find((x) => !x.command && !x.separator && x.title === p);
          if (!e) at.push((e = { title: p, hover: owner(c, w), children: [] }));
          at = e.children!;
        }
        const hover = c.tooltip ? `${c.tooltip} (${owner(c, w)})` : owner(c, w);
        at.push(
          c.separator ? { title: '', separator: true, hover } : { title: c.name, hover, command: { ...c } },
        );
      }
      return root;
    };
    const m: MenuModel = {
      focus: world,
      toolbar: this.appCmds.filter((c) => c.toolbar).map((c) => ({ ...c })),
    };
    m.app = tree(
      this.appCmds.filter((c) => c.menu),
      '',
    );
    const mine = ((this.addonCmds[world] ?? []) as MenuCommand[]).map((c) => ({ ...c, world }));
    m.toolbar!.push(...mine.filter((c) => c.toolbar));
    const byPkg = new Map<string, MenuCommand[]>();
    const tops = new Map<string, MenuCommand[]>();
    for (const c of mine.filter((x) => x.menu)) {
      const into = c.top ? tops : byPkg;
      const k = c.top ?? c.package ?? '';
      into.set(k, [...(into.get(k) ?? []), c]);
    }
    if (byPkg.size) {
      const pkgs = [...byPkg.keys()].filter((p) => p).sort();
      if (byPkg.has('')) pkgs.push('');
      m.tools = {
        title: world,
        hover: `menus of the packages in world ${world}`,
        children: pkgs.map((p) => ({
          title: p || 'Your scripts',
          hover: owner(byPkg.get(p)![0], world),
          children: tree(byPkg.get(p)!, world),
        })),
      };
    }
    m.top = [...tops.entries()].map(([t, cs]) => ({
      title: t,
      hover: owner(cs[0], world),
      children: tree(cs, world),
    }));
    return m;
  }
  async menuModel(): Promise<MenuModel> {
    return this.menuModelNow();
  }
  async runMenuItem(world: string, id: number): Promise<void> {
    if (world && world !== this.fg)
      throw new Error(`the world ${world} is not in front; its commands run only while it is`);
    const c = world
      ? (this.addonCmds[world] ?? []).find((x) => x.id === id)
      : this.appCmds.find((x) => x.id === id);
    if (!c) throw new Error(`no command ${id}`);
    if (!c.enabled) throw new Error(`the command "${c.name}" is switched off`);
    this.menuRuns.push({ world, id });
  }
  async removeMenuItem(world: string, id: number): Promise<boolean> {
    if (!world) {
      const before = this.appCmds.length;
      this.appCmds = this.appCmds.filter((x) => x.id !== id);
      this.emit('menus', this.menuModelNow());
      return this.appCmds.length < before;
    }
    return this.removeAddonCommand(world, id);
  }
  async removePackageMenuItems(world: string, pkg: string): Promise<number> {
    const before = this.addonCmds[world]?.length ?? 0;
    this.addonCmds[world] = (this.addonCmds[world] ?? []).filter(
      (x) => !(x.menu && (x.package ?? '') === pkg),
    );
    const n = before - this.addonCmds[world].length;
    if (n) {
      this.emit('addon-commands', { session: world });
      this.emit('menus', this.menuModelNow());
    }
    return n;
  }

  /** A package asks for a permission (demos and tests): emits `perm-ask`. */
  askPermission(q: Omit<PermQuestion, 'id'>): PermQuestion {
    const pq: PermQuestion = { ...q, id: ++this.permNext };
    this.permQuestions.push(pq);
    this.emit('perm-ask', pq);
    return pq;
  }
  async pendingPermissions(): Promise<PermQuestion[]> {
    return this.permQuestions.map((q) => ({ ...q }));
  }
  async answerPermission(id: number, answer: PermAnswer): Promise<void> {
    const q = this.permQuestions.find((x) => x.id === id);
    if (!q) throw new Error(`no permission question ${id}`);
    this.permQuestions = this.permQuestions.filter((x) => x.id !== id);
    this.permAnswers.push({ id, answer });
    if (answer === 'always')
      this.grantList.push({
        world: q.world,
        subject: q.subject,
        signer: q.signer,
        cap: q.cap,
        since: new Date().toISOString().slice(0, 10),
      });
    this.emit('perm-answered', { id });
  }
  // ---- TLS certificates (internal/engine/tlscheck.go)
  /** Every trustCertificate call, for tests. */
  readonly tlsTrusted: { world: string; worldId: string; mode: string }[] = [];
  /** A refused certificate (demos and tests): emits `tls-refused`. */
  refuseCertificate(q: TlsQuestion): void {
    this.emit('tls-refused', q);
  }
  async trustCertificate(world: string, worldId: string, mode: 'pin' | 'insecure'): Promise<string> {
    this.tlsTrusted.push({ world, worldId, mode });
    if (mode === 'pin') this.pins.set(worldId, { fingerprint: 'AA:BB', added: Date.now() });
    return mode === 'pin' ? 'AA:BB' : '';
  }
  /** Pinned certificates by world id (tests set them). */
  readonly pins = new Map<string, WorldPin>();
  async worldPin(worldId: string): Promise<WorldPin | null> {
    return this.pins.get(worldId) ?? null;
  }
  async forgetWorldPin(worldId: string): Promise<void> {
    this.pins.delete(worldId);
  }
  /** TinyFugue's world file (tests set it): the shared worlds.tf unless changed. */
  worldFileInfo: WorldFileInfo = { path: '~/.wpmu/worlds.tf', name: 'worlds.tf', shared: true };
  /** Every saveWorldToWorldFile call, for tests. */
  readonly worldFileSaves: { worldId: string; oldName: string }[] = [];
  async worldFile(): Promise<WorldFileInfo> {
    return { ...this.worldFileInfo };
  }
  /** The engine's list (waypointmu world.TFTypes), shortened. */
  async worldTypes(): Promise<WorldTypes> {
    return {
      types: [
        {
          type: '',
          label: '(none)',
          summary: 'No type: TinyMUD-style login (connect <name> <password>); flags unchanged.',
        },
        {
          type: 'tiny',
          label: 'tiny',
          summary: 'TinyMUD family: logs in with connect <name> <password>; lp off.',
        },
        {
          type: 'tiny.mush',
          label: 'tiny.mush',
          summary: "MUSH: tiny's login and flags; tf-lib's MUSH commands use MUSH syntax.",
        },
        { type: 'tiny.muck', label: 'tiny.muck', summary: "MUCK: tiny's login and flags." },
        { type: 'lp', label: 'lp', summary: 'LPMud: name and password on separate lines; lp on.' },
        {
          type: 'lpp',
          label: 'lpp',
          summary: 'LPMud with end-of-prompt markers: name and password on separate lines; lp off.',
        },
        { type: 'diku', label: 'diku', summary: 'DikuMUD: name and password on separate lines; lp on.' },
        { type: 'aber', label: 'aber', summary: 'AberMUD: name and password on separate lines; lp on.' },
        {
          type: 'prompt',
          label: 'prompt',
          summary: 'Unterminated prompts, no known login: lp on; no automatic login.',
        },
        {
          type: 'telnet',
          label: 'telnet',
          summary: 'A telnet login: answers login: and password:; lp on; local echo.',
        },
      ],
      byGameType: {
        pennmush: 'tiny.mush',
        mush: 'tiny.mush',
        muck: 'tiny.muck',
        lambdamoo: 'tiny',
        moo: 'tiny',
        lpmud: 'lp',
        lp: 'lp',
        circlemud: 'diku',
        diku: 'diku',
      },
    };
  }
  async saveWorldToWorldFile(worldId: string, oldName: string): Promise<string> {
    if (this.worldFileInfo.restricted) throw new Error('file writes are restricted (/restrict)');
    this.worldFileSaves.push({ worldId, oldName });
    return this.worldFileInfo.path;
  }
  // ---- Preferences > Scripting and Extensions (mock-scripting.ts)
  libraries = () => this.scripting.libraries();
  setLibDecision = (id: string, decision: string) => this.scripting.setLibDecision(id, decision);
  setLibAutoUpdate = (id: string, v: string) => this.scripting.setLibAutoUpdate(id, v);
  checkLibraryUpdates = () => this.scripting.checkLibraryUpdates();
  updateLibraries = () => this.scripting.updateLibraries();
  libFolder = () => this.scripting.libFolder();
  scriptLog = () => this.scripting.scriptLog();
  clearScriptLog = () => this.scripting.clearScriptLog();
  extensions = (worldId: string) => this.scripting.extensions(worldId);
  setExtension = (worldId: string, id: string, state: 'on' | 'off' | 'default') =>
    this.scripting.setExtension(worldId, id, state);
  reloadExtension = (worldId: string, id: string) => this.scripting.reloadExtension(worldId, id);
  setExtensionDev = (id: string, dir: string) => this.scripting.setExtensionDev(id, dir);
  /** A script error as the engine reports it in "log" or "both" mode (tests, demos). */
  scriptError(e: Omit<ScriptLogEntry, 'seq' | 'time'>): void {
    const ent: ScriptLogEntry = { ...e, seq: this.scripting.log.length + 1, time: new Date().toISOString() };
    this.scripting.log.push(ent);
    this.emit('script-log', ent);
  }

  async grants(): Promise<GrantInfo[]> {
    return this.grantList.map((g) => ({ ...g }));
  }
  async revokeGrant(g: GrantInfo): Promise<void> {
    this.grantList = this.grantList.filter(
      (x) => !(x.world === g.world && x.subject === g.subject && x.signer === g.signer && x.cap === g.cap),
    );
  }

  // ---- a relay's worlds (the World manager's relay groups)
  /** Each relay's book, by relay id: what the relay defines (a test may change it and call relayChanged). */
  relayBooks = new Map<string, RelayBook>();
  private book(relay: string): RelayBook {
    const b = this.relayBooks.get(relay);
    if (b) return b;
    const q = this.squatters.find((x) => x.id === relay);
    if (!q) throw new Error(`no paired relay ${relay}`);
    return {
      relay,
      worlds: [],
      groups: [],
      rev: 0,
      error:
        q.kind === 'tf-squatterd'
          ? `${q.name} does not share its world list with this window`
          : `${q.name} is not connected`,
    };
  }
  private relayAdmin(relay: string): RelayBook {
    const b = this.book(relay);
    if (b.error) throw new Error(b.error);
    if (b.role !== 'admin')
      throw new Error("only a device paired as admin can change a relay's worlds: they are read-only here");
    return b;
  }
  /** Tells the window a relay's book changed (as the relay's change events do). */
  relayChanged(relay: string): void {
    const b = this.relayBooks.get(relay);
    if (!b) return;
    b.worlds.sort((x, y) => x.name.localeCompare(y.name));
    for (const w of b.worlds) if (w.group && !b.groups.includes(w.group)) b.groups.push(w.group);
    this.emit('relay-worlds', structuredClone(b));
  }
  async relayWorlds(relay: string): Promise<RelayBook> {
    return structuredClone(this.book(relay));
  }
  async putRelayWorld(relay: string, req: RelayWorldPut): Promise<RelayWorldChange> {
    const b = this.relayAdmin(relay);
    const cur = b.worlds.find((w) => w.name.toLowerCase() === req.world.name.toLowerCase());
    if ((cur ? cur.rev : 0) !== req.baseRev)
      throw new Error(
        `${req.world.name} was changed there meanwhile (the list shows it as it is now): make your change again`,
      );
    const w: RelayWorld = {
      ...req.world,
      passSet: req.clearPassword ? false : !!req.password || !!cur?.passSet,
      rev: b.rev + 100,
      session: cur?.session,
    };
    b.worlds = [...b.worlds.filter((x) => x !== cur), w];
    b.rev++;
    this.relayChanged(relay);
    return { op: 'put', name: w.name, world: w, created: !cur, rev: b.rev };
  }
  async renameRelayWorld(
    relay: string,
    req: { name: string; newName: string; baseRev: number },
  ): Promise<RelayWorldChange> {
    const b = this.relayAdmin(relay);
    const cur = b.worlds.find((w) => w.name === req.name);
    if (!cur) throw new Error(`no world ${req.name}`);
    if (b.worlds.some((w) => w.name.toLowerCase() === req.newName.toLowerCase()))
      throw new Error('a world with that name exists');
    cur.name = req.newName;
    cur.rev = (cur.rev ?? 0) + 100;
    b.rev++;
    if (cur.session && this.sessions.has(cur.session)) {
      const sd = this.must(cur.session);
      sd.info.name = req.newName;
      this.emit('session', this.snapshot(sd));
    }
    this.relayChanged(relay);
    this.emit('relay-world-renamed', { relay, from: req.name, to: req.newName });
    return { op: 'rename', name: req.newName, oldName: req.name, world: { ...cur }, rev: b.rev };
  }
  async deleteRelayWorld(relay: string, req: { name: string; baseRev: number }): Promise<void> {
    const b = this.relayAdmin(relay);
    const cur = b.worlds.find((w) => w.name === req.name);
    if (!cur) throw new Error(`no world ${req.name}`);
    if (cur.session && this.sessions.get(cur.session)?.info.state !== 'ended')
      throw new Error('the world is connected there: disconnect it first');
    b.worlds = b.worlds.filter((w) => w !== cur);
    b.rev++;
    this.relayChanged(relay);
  }
  async openRelayWorld(relay: string, name: string): Promise<SessionInfo> {
    const b = this.book(relay);
    const q = this.squatters.find((x) => x.id === relay);
    const w = b.worlds.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!w || !q) throw new Error(`${q?.name ?? relay}: no world ${name} there`);
    const held = w.session ? this.sessions.get(w.session) : undefined;
    if (held && held.info.state !== 'ended') return this.snapshot(held);
    const sd = this.makeSession('', w.name, w.host, Number(w.port) || 0, !!w.tls, 'connected');
    sd.info.via = relay;
    sd.info.viaName = q.name;
    sd.info.link = 'attached';
    w.session = sd.info.id;
    this.emit('session', this.snapshot(sd));
    this.relayChanged(relay);
    return this.snapshot(sd);
  }

  // ---- squatters
  connectVia: ConnectSettings = { via: '' };
  async connectSettings(): Promise<ConnectSettings> {
    return { ...this.connectVia };
  }
  async setConnectVia(via: string): Promise<void> {
    this.connectVia = { ...this.connectVia, via };
  }
  async listSquatters(): Promise<SquatterConfig[]> {
    return this.squatters.map((s) => ({ ...s }));
  }
  async pairSquatter(
    host: string,
    port: number,
    name: string,
    pairCode: string,
    kind: SquatterKind | 'gtf' = 'squatterd',
    replace = '',
  ): Promise<{ id: string; fingerprint: string }> {
    if (!pairCode.trim() && !replace) throw new Error('pair code required');
    if (replace && !this.squatters.some((q) => q.id === replace))
      throw new Error(`no paired relay ${replace}`);
    const id = replace || `sq-${++this.counter}`;
    this.pending.set(id, {
      id,
      name,
      host,
      port,
      fingerprint: MOCK_FINGERPRINT,
      paired: false,
      ...(kind === 'tf-squatterd' ? { kind } : {}),
      ...(kind === 'gtf' ? { kind: 'tf-squatterd' as const, flavor: 'gtf' as const } : {}),
    });
    return { id, fingerprint: MOCK_FINGERPRINT };
  }
  async confirmSquatter(id: string, accept: boolean): Promise<void> {
    const p = this.pending.get(id);
    if (!p) throw new Error(`no pending squatter: ${id}`);
    this.pending.delete(id);
    if (!accept) return;
    const i = this.squatters.findIndex((q) => q.id === id);
    if (i >= 0) this.squatters[i] = { ...this.squatters[i], ...p, paired: true };
    else this.squatters.push({ ...p, paired: true });
  }
  // ---- TinyFugue squatters
  private tfSession(id: string): SessionData {
    const sd = this.must(id);
    if (!sd.info.tf) throw new Error('not a TinyFugue session');
    return sd;
  }
  async setControl(sessionId: string, axis: 'input' | 'automation', mode: string): Promise<void> {
    const sd = this.tfSession(sessionId);
    const tf = { ...sd.info.tf! };
    if (axis === 'input') {
      if (mode !== 'tf' && mode !== 'remote' && mode !== 'both') throw new Error(`bad input mode: ${mode}`);
      tf.input = mode;
    } else {
      if (mode !== 'tf' && mode !== 'client') throw new Error(`bad automation mode: ${mode}`);
      tf.automation = mode;
      tf.controllerDevice = mode === 'client' ? 'mock-device' : undefined;
    }
    sd.info.tf = tf;
    this.emit('session', this.snapshot(sd));
  }
  async controlPreset(sessionId: string, preset: TFPreset): Promise<void> {
    const modes: Record<TFPreset, ['tf' | 'remote' | 'both', 'tf' | 'client']> = {
      viewer: ['tf', 'tf'],
      copilot: ['both', 'tf'],
      takeover: ['remote', 'tf'],
      full: ['remote', 'client'],
    };
    const m = modes[preset];
    if (!m) throw new Error(`bad preset: ${preset}`);
    await this.setControl(sessionId, 'input', m[0]);
    await this.setControl(sessionId, 'automation', m[1]);
  }
  async setSquatterAutomation(squatterId: string, mode: TFAutomation): Promise<void> {
    const q = this.squatters.find((x) => x.id === squatterId);
    if (!q) throw new Error(`no such squatter: ${squatterId}`);
    if (mode !== 'tf' && mode !== 'client') throw new Error(`bad automation mode: ${mode}`);
    q.automation = mode;
  }
  async listTFWorlds(squatterId: string): Promise<TFWorld[]> {
    return (this.tfWorlds.get(squatterId) ?? []).map((w) => ({ ...w }));
  }
  async putTFWorld(squatterId: string, w: TFWorldPut): Promise<void> {
    if (!w.name.trim()) throw new Error('a world needs a name');
    const list = this.tfWorlds.get(squatterId) ?? [];
    const old = list.find((x) => x.name === w.name);
    const rec: TFWorld = {
      name: w.name,
      host: w.host,
      port: w.port,
      passSet: w.clearPassword ? false : w.password ? true : (old?.passSet ?? false),
      ...(w.type ? { type: w.type } : {}),
      ...(w.char ? { char: w.char } : {}),
      ...(w.tls ? { tls: true } : {}),
    };
    this.tfWorlds.set(squatterId, [...list.filter((x) => x.name !== w.name), rec]);
  }
  async deleteTFWorld(squatterId: string, name: string): Promise<void> {
    this.tfWorlds.set(
      squatterId,
      (this.tfWorlds.get(squatterId) ?? []).filter((w) => w.name !== name),
    );
  }
  async renameTFWorld(squatterId: string, name: string, newName: string): Promise<void> {
    const list = this.tfWorlds.get(squatterId) ?? [];
    const w = list.find((x) => x.name === name);
    if (!w) throw new Error('no such world');
    if (!/^[^\s(][^\s]*$/.test(newName) || newName === 'default') throw new Error('illegal world name');
    if (list.some((x) => x.name === newName && x !== w))
      throw new Error(`a world named ${newName} already exists`);
    w.name = newName;
    delete w.temp; // a temporary world becomes a kept one
    // sessions of that world follow, like the tab of a connected world
    for (const sd of this.sessions.values()) {
      if (sd.info.via === squatterId && sd.info.tf?.world === name) {
        sd.info.name = newName;
        sd.info.tf = { ...sd.info.tf, world: newName };
        this.emit('session', this.snapshot(sd));
      }
    }
    for (const c of this.worlds) {
      if (c.via === squatterId && c.name === name) c.name = newName;
    }
    this.emit('tf-worlds', { squatter: squatterId, oldName: name, newName });
    this.emit('worlds', { reason: 'renamed in TinyFugue' });
  }
  async renameSession(sessionId: string, newName: string): Promise<void> {
    const name = newName.trim();
    if (!name) throw new Error('a name is required');
    const sd = this.must(sessionId);
    if (sd.info.tf) return this.renameTFSession(sessionId, name);
    const w = sd.info.worldId ? this.worlds.find((x) => x.id === sd.info.worldId) : undefined;
    if (w) {
      if (this.worlds.some((x) => x.id !== w.id && x.name === name))
        throw new Error(`you already have a world called "${name}"`);
      w.name = name;
      for (const o of this.sessions.values()) {
        if (o.info.worldId === w.id) {
          o.info.name = name;
          this.emit('session', this.snapshot(o));
        }
      }
      this.emit('worlds', { reason: 'renamed' });
      return;
    }
    sd.info.name = name; // a quick connect: only the tab
    this.emit('session', this.snapshot(sd));
  }
  async renameTFSession(sessionId: string, newName: string): Promise<void> {
    const sd = this.tfSession(sessionId);
    await this.renameTFWorld(sd.info.via, sd.info.tf!.world, newName);
  }
  async connectTFWorld(squatterId: string, name: string): Promise<SessionInfo> {
    const w = (this.tfWorlds.get(squatterId) ?? []).find((x) => x.name === name);
    if (!w) throw new Error(`no such world: ${name}`);
    const sd = this.makeSession('', w.name, w.host, Number(w.port) || 0, !!w.tls, 'connected');
    sd.info.via = squatterId;
    sd.info.link = 'attached';
    sd.info.tf = { world: w.name, fg: false, input: 'tf', automation: 'tf' };
    this.emit('session', this.snapshot(sd));
    // a world the user opens becomes the active tab, as the engine does (Service.ConnectTFWorld calls SetForeground)
    this.fg = sd.info.id;
    this.emit('foreground', { session: sd.info.id });
    return this.snapshot(sd);
  }
  async tfExec(squatterId: string, line: string): Promise<TFExecResult> {
    const q = this.squatters.find((x) => x.id === squatterId);
    if (q?.role !== 'admin') throw new Error('forbidden: admin role required');
    return { ok: true, out: [`ran: ${line}`] };
  }
  async putTFScript(
    squatterId: string,
    name: string,
    content: string,
    load: boolean,
  ): Promise<TFScriptResult> {
    const q = this.squatters.find((x) => x.id === squatterId);
    if (q?.role !== 'admin') throw new Error('forbidden: admin role required');
    if (this.tfScriptsMode === 'off')
      throw new Error('forbidden: script upload is off: /set squat_scripts=safe (or on) in TinyFugue');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}\.tf$/.test(name)) {
      throw new Error('a script name is letters, digits, . _ - and ends in .tf');
    }
    const m = this.tfScripts.get(squatterId) ?? new Map();
    m.set(name, { content, mtime: Date.now() });
    this.tfScripts.set(squatterId, m);
    return { stored: true, loaded: load, out: load ? [`% Loading commands from ${name}.`] : [] };
  }
  async listTFScripts(squatterId: string): Promise<TFScript[]> {
    return [...(this.tfScripts.get(squatterId) ?? new Map()).entries()].map(([name, v]) => ({
      name,
      size: v.content.length,
      mtime: v.mtime,
    }));
  }
  async deleteTFScript(squatterId: string, name: string): Promise<void> {
    if (!this.tfScripts.get(squatterId)?.delete(name)) throw new Error('no such script');
  }
  // ---- CMCP: the mock holds whatever model a test or the dev page pushes (fixtures of the real Go engine, public/cmcp/*.json)
  /** CMCP calls the UI made, in order (tests assert on them). */
  readonly cmcpCalls: { fn: string; session: string; args: unknown[] }[] = [];
  private cmcpModels = new Map<string, CmcpUI>();
  /** Publishes a CMCP model for a session, as the Go engine would (state, console, screen tree). */
  pushCmcp(ui: CmcpUI): void {
    this.cmcpModels.set(ui.session, ui);
    this.emit('cmcp', ui);
  }
  pushCmcpNotes(session: string, notes: CmcpNote[]): void {
    this.emit('cmcp-notes', { session, notes });
  }
  private cmcpCall(fn: string, session: string, ...args: unknown[]): void {
    this.cmcpCalls.push({ fn, session, args });
  }
  async cmcpState(session: string): Promise<CmcpUI | null> {
    return this.cmcpModels.get(session) ?? null;
  }
  async cmcpEvent(session: string, path: string, event: string, value?: unknown): Promise<CmcpEventResult> {
    this.cmcpCall('cmcpEvent', session, path, event, value);
    return { tickets: [] };
  }
  async cmcpPaneEvent(
    session: string,
    pane: string,
    path: string,
    event: string,
    value?: unknown,
  ): Promise<CmcpEventResult> {
    this.cmcpCall('cmcpPaneEvent', session, pane, path, event, value);
    return { tickets: [] };
  }
  async cmcpCommand(
    session: string,
    name: string,
    args?: Record<string, unknown>,
  ): Promise<{ id: number; echo: string }> {
    this.cmcpCall('cmcpCommand', session, name, args);
    return { id: this.cmcpCalls.length, echo: name };
  }
  async cmcpAcquire(
    session: string,
    owner: string,
    subs: { pkg: string; rate_ms?: number }[],
  ): Promise<void> {
    this.cmcpCall('cmcpAcquire', session, owner, subs);
  }
  async cmcpRelease(session: string, owner: string): Promise<void> {
    this.cmcpCall('cmcpRelease', session, owner);
  }
  async cmcpSetUi(session: string, key: string, value: unknown): Promise<void> {
    this.cmcpCall('cmcpSetUi', session, key, value);
  }
  async cmcpViewEvent(session: string, ev: 'log_toggle' | 'screen_toggle'): Promise<string> {
    this.cmcpCall('cmcpViewEvent', session, ev);
    return 'default';
  }
  async cmcpShowScreen(session: string, screen: string): Promise<void> {
    this.cmcpCall('cmcpShowScreen', session, screen);
  }
  async cmcpCycleScreen(session: string, dir: number): Promise<string> {
    this.cmcpCall('cmcpCycleScreen', session, dir);
    return '';
  }
  async cmcpPinScreen(session: string, pin: boolean): Promise<void> {
    this.cmcpCall('cmcpPinScreen', session, pin);
  }
  /** theme documents a test serves as downloaded packs, by theme id */
  cmcpThemeDocs: Record<string, Record<string, unknown>> = {};
  async cmcpViewport(session: string, widthPx: number, scale: number, monoPx: number): Promise<void> {
    this.cmcpCall('cmcpViewport', session, widthPx, scale, monoPx);
  }
  /** per-session world mutes of the mock (the global one is the soundMuted setting) */
  worldMuted: Record<string, boolean> = {};
  async setWorldSoundMuted(session: string, muted: boolean): Promise<void> {
    this.worldMuted[session] = muted;
    this.cmcpCall('setWorldSoundMuted', session, muted);
    this.emit('sound-mute', { session, muted: await this.soundMuteState(session) });
  }
  async soundMuteState(session: string): Promise<'' | 'global' | 'world'> {
    if (this.settings.soundMuted) return 'global';
    return this.worldMuted[session] ? 'world' : '';
  }
  async cmcpClose(session: string, reason: 'user' | 'client'): Promise<void> {
    this.cmcpCall('cmcpClose', session, reason);
  }
  clientLogs: string[] = [];
  async clientLog(line: string): Promise<void> {
    this.clientLogs.push(line);
  }
  /** the console (the client's own screen): what the tests and the demo see */
  consoleLog: Line[] = [
    {
      session: '',
      seq: 1,
      ts: Date.now(),
      kind: 'system',
      spans: [{ s: 'WaypointMU (demo): a graphical MU* client with TinyFugue-compatible scripting.' }],
    },
    {
      session: '',
      seq: 2,
      ts: Date.now(),
      kind: 'system',
      spans: [{ s: '% Loading commands from stdlib.tf.' }],
    },
  ];
  async consoleLines(afterSeq: number): Promise<Line[]> {
    return this.consoleLog.filter((l) => l.seq > afterSeq);
  }
  consoleInputs: string[] = [];
  async consoleInput(text: string): Promise<void> {
    this.consoleInputs.push(text);
    const add = (kind: Line['kind'], s: string): void => {
      const line: Line = {
        session: '',
        seq: this.consoleLog.length + 1,
        ts: Date.now(),
        kind,
        spans: [{ s }],
      };
      this.consoleLog.push(line);
      this.emit('console', line);
    };
    add('echo', text);
    add(
      'system',
      text.startsWith('/')
        ? `% ${text.slice(1).split(' ')[0]}: demo console`
        : '% No world: connect with /connect <world>.',
    );
  }
  diagState = {
    enabled: true,
    level: 'normal' as DiagLevel,
    mode: 'always' as 'always' | 'optin' | 'off',
    lines: [] as string[],
    zips: [] as string[],
    opened: [] as string[],
    cleared: 0,
  };
  async diagInfo(): Promise<DiagInfo> {
    return {
      mode: this.diagState.mode,
      available: this.diagState.mode !== 'off',
      enabled: this.diagState.enabled,
      build: 'mock-build',
      version: '0.0.0',
      os: 'darwin',
      arch: 'arm64',
      repoSlug: 'owner/repo',
      contactName: 'Someone',
      contactHost: 'mud.example.org',
      contactPort: 1701,
      folder: '/tmp/diagnostics',
      level: this.diagState.enabled ? this.diagState.level : 'off',
      maxDays: 14,
    };
  }
  async diagSetLevel(level: DiagLevel): Promise<void> {
    this.diagState.level = level;
    this.diagState.enabled = level !== 'off';
  }
  async diagStatus(): Promise<DiagStatus> {
    const bytes = this.diagState.lines.join('\n').length;
    return {
      info: await this.diagInfo(),
      log: {
        enabled: this.diagState.enabled,
        session: 's-now',
        sessions: [
          { id: 's-now', current: true, bytes, segments: 1, redactions: 2 },
          { id: 's-prev', current: false, bytes: 2048, segments: 2, redactions: 0 },
        ],
        dropped: 0,
        budget: 100 << 20,
      },
      redactions: 2,
    };
  }
  async diagSetEnabled(on: boolean): Promise<void> {
    this.diagState.enabled = on;
  }
  async diagClear(): Promise<void> {
    this.diagState.lines = [];
    this.diagState.cleared++;
  }
  async diagView(n: number, filter: string): Promise<string[]> {
    return this.diagState.lines
      .filter((l) => !filter || l.toLowerCase().includes(filter.toLowerCase()))
      .slice(-n);
  }
  async diagLog(layer: string, session: string, text: string): Promise<void> {
    if (this.diagState.enabled) this.diagState.lines.push(`[${layer}] ${session} ${text}`);
  }
  async diagSnapshot(): Promise<void> {
    this.diagState.lines.push('[snapshot] now');
  }
  async diagSummary(): Promise<string[]> {
    return ['2026-11-15 12:00:00.000 [error] boom'];
  }
  async diagBuildZip(o: DiagZipOptions, saveAs: boolean): Promise<DiagZipResult | null> {
    if (saveAs && this.diagState.zips.includes('cancel')) return null;
    const path = o.dest || '/Users/me/Downloads/squatclient-diagnostics-mock-build-2026-11-15.zip';
    this.diagState.zips.push(path);
    return { path, size: 4096, files: [{ name: 'README.txt', bytes: 10 }], redactions: 0 };
  }
  async diagReveal(_path: string): Promise<void> {}
  async diagDeleteZip(path: string): Promise<void> {
    this.diagState.zips = this.diagState.zips.filter((p) => p !== path);
  }
  async diagOpenUrl(url: string): Promise<void> {
    this.diagState.opened.push(url);
  }
  async buildInfo(): Promise<{ commit: string; time: string }> {
    return { commit: 'mock', time: 'mock' };
  }
  async audioSelfTestDir(): Promise<string> {
    return '';
  }
  async audioSelfTestLive(): Promise<string> {
    return '';
  }
  async cmcpReducedMotion(on: boolean): Promise<void> {
    this.cmcpCall('cmcpReducedMotion', String(on));
  }
  /** test helper: a pulse sample from the engine */
  pushCmcpPulse(p: CmcpPulse): void {
    this.emit('cmcp-pulse', p);
  }
  async cmcpThemeDoc(session: string, themeId: string): Promise<Record<string, unknown>> {
    this.cmcpCall('cmcpThemeDoc', session, themeId);
    const d = this.cmcpThemeDocs[themeId];
    if (!d) throw new Error('no downloaded theme ' + themeId);
    return d;
  }
  async cmcpPackConsent(session: string, packId: string, allow: boolean): Promise<void> {
    this.cmcpCall('cmcpPackConsent', session, packId, allow);
  }
  /** Sprite JSON by id, set by tests / the dev page (the real engine resolves it from the pack). */
  readonly cmcpSprites = new Map<string, string>();
  async cmcpSprite(session: string, sprite: string): Promise<string> {
    this.cmcpCall('cmcpSprite', session, sprite);
    const s = this.cmcpSprites.get(sprite);
    if (!s) throw new Error(`no sprite ${sprite}`);
    return s;
  }
  async gfxSnapshot(): Promise<GfxOp[]> {
    return [];
  }
  async gfxEvent(): Promise<void> {
    // the mock has no scripts: nothing to run
  }
  async tfKeyBindings(): Promise<string[]> {
    return [];
  }
  async tfKey(_sessionId: string, _seq: string, text: string, cursor: number): Promise<TFKeyResult> {
    return { handled: false, text, cursor };
  }
  async sendGmcp(sessionId: string, pkg: string, dataJson: string): Promise<void> {
    this.tfSession(sessionId);
    JSON.parse(dataJson);
    if (!pkg.trim()) throw new Error('a GMCP package name is required');
  }
  async sendMsdp(sessionId: string, varsJson: string): Promise<void> {
    this.tfSession(sessionId);
    if (Object.keys(JSON.parse(varsJson) as object).length === 0) throw new Error('nothing to send');
  }
  async getSessionData(sessionId: string): Promise<TFSessionData> {
    return {
      session: sessionId,
      asOf: 0,
      gmcp: this.gmcpData.get(sessionId) ?? {},
      msdp: this.msdpData.get(sessionId) ?? {},
    };
  }
  async removeSquatter(id: string): Promise<void> {
    this.squatters = this.squatters.filter((s) => s.id !== id);
    this.relayBooks.delete(id);
  }
  async reconnectSquatter(id: string): Promise<void> {
    if (!this.squatters.some((s) => s.id === id)) throw new Error(`no such squatter: ${id}`);
  }
  async nudgeSquatters(): Promise<number> {
    return 0;
  }
  async setSessionWorld(id: string, worldId: string): Promise<void> {
    const sd = this.sessions.get(id);
    if (!sd) throw new Error(`no such session: ${id}`);
    sd.info = { ...sd.info, ...(worldId ? { worldId } : {}) };
    this.emit('session', sd.info);
  }
  // ---- Lua variables and the layout's Lua block (the real Lua runs in Go; the mock keeps the variables)
  private luaVarStore = new Map<string, unknown>();
  /** Test hook: the last Lua block a layout asked to load. */
  layoutLuaLoaded: { id: string; code: string } | null = null;
  async luaVars(): Promise<Record<string, unknown>> {
    return Object.fromEntries(this.luaVarStore);
  }
  async setLuaVar(name: string, value: unknown): Promise<void> {
    if (value === null || value === undefined) this.luaVarStore.delete(name);
    else this.luaVarStore.set(name, value);
    this.emit('vars', { vars: { [name]: value ?? null } });
  }
  async setLayoutLua(id: string, code: string): Promise<void> {
    this.layoutLuaLoaded = id && code ? { id, code } : null;
  }
  // ---- themes folder (the real one is a directory on disk)
  private themeFiles = new Map<string, string>();
  async listThemes(): Promise<ThemeFile[]> {
    return [...this.themeFiles.entries()].map(([id, json]) => ({
      id,
      file: `${id}.json`,
      json,
      modified: 0,
    }));
  }
  /** what the window asked of the icon badge and the desktop notifications, for tests */
  badge: number[] = [];
  async setBadge(n: number): Promise<void> {
    this.badge.push(n);
  }
  notified: { title: string; body: string; session: string }[] = [];
  async notify(title: string, body: string, session: string): Promise<void> {
    this.notified.push({ title, body, session });
  }
  /** what the window asked of the taskbar, for tests */
  attention: boolean[] = [];
  async requestAttention(on: boolean): Promise<void> {
    this.attention.push(on);
  }
  async themesDir(): Promise<string> {
    return '~/.squatclient/themes';
  }
  async saveTheme(id: string, json: string): Promise<void> {
    this.themeFiles.set(id, json);
    this.emit('themes-changed', {});
  }
  async deleteTheme(id: string): Promise<void> {
    this.themeFiles.delete(id);
    this.emit('themes-changed', {});
  }
  // ---- layouts (the real compiler is in Go; the mock keeps sources and lets tests supply compiled code)
  private layoutFiles = new Map<
    string,
    { source: string; code?: string; lua?: string; css?: string; allowed: boolean }
  >();
  /** Test/demo hook: a layout with already compiled code. */
  setLayout(
    id: string,
    source: string,
    code: string,
    opts: { allowed?: boolean; lua?: string; css?: string } = {},
  ): void {
    this.layoutFiles.set(id, { source, code, lua: opts.lua, css: opts.css, allowed: opts.allowed ?? true });
    this.emit('layouts-changed', {});
  }
  private layoutHash(id: string): string {
    return `h-${id}-${this.layoutFiles.get(id)?.source.length ?? 0}`;
  }
  async listLayouts(): Promise<LayoutInfo[]> {
    return [...this.layoutFiles.entries()].map(([id, f]) => ({
      id,
      name: id,
      file: `${id}.layout`,
      hash: this.layoutHash(id),
      modified: 0,
      allowed: f.allowed,
    }));
  }
  async loadLayout(id: string): Promise<LayoutBundle> {
    const f = this.layoutFiles.get(id);
    if (!f) throw new Error(`no layout named "${id}"`);
    const hash = this.layoutHash(id);
    if (!f.allowed) return { id, hash, needsConsent: true, source: f.source };
    if (!f.code) return { id, hash, error: 'the mock engine cannot compile layouts' };
    return { id, hash, code: f.code, lua: f.lua, css: f.css };
  }
  async allowLayout(id: string, _hash: string, allow: boolean): Promise<void> {
    const f = this.layoutFiles.get(id);
    if (f) f.allowed = allow;
    this.emit('layouts-changed', {});
  }
  async readLayout(id: string): Promise<string> {
    const f = this.layoutFiles.get(id);
    if (!f) throw new Error(`no layout named "${id}"`);
    return f.source;
  }
  async saveLayout(id: string, source: string): Promise<LayoutInfo> {
    const prev = this.layoutFiles.get(id);
    this.layoutFiles.set(id, { source, code: prev?.code, allowed: true });
    this.emit('layouts-changed', {});
    return { id, name: id, file: `${id}.layout`, hash: this.layoutHash(id), modified: 0, allowed: true };
  }
  async deleteLayout(id: string): Promise<void> {
    this.layoutFiles.delete(id);
    this.emit('layouts-changed', {});
  }
  async layoutStarters(): Promise<LayoutStarter[]> {
    return [{ id: 'classic', name: 'Classic', source: '<App>\n  <Mush />\n  <InputBar />\n</App>\n' }];
  }
  async layoutsDir(): Promise<string> {
    return '~/.squatclient/layouts';
  }
  async setGameType(id: string, t: string): Promise<void> {
    const sd = this.sessions.get(id);
    if (!sd) throw new Error(`no such session: ${id}`);
    const auto = t === '' || t === 'auto';
    const family = GAME_TYPES.find((g) => g.type === t)?.family;
    if (!auto && t !== 'other' && !family) throw new Error(`unknown game type "${t}"`);
    sd.info = {
      ...sd.info,
      gameType: auto ? sd.info.gameTypeDetected : t,
      gameFamily: auto ? GAME_TYPES.find((g) => g.type === sd.info.gameTypeDetected)?.family : family,
      gameTypeName: auto ? undefined : (GAME_TYPES.find((g) => g.type === t)?.name ?? 'Something else'),
      gameTypeSource: auto ? (sd.info.gameTypeDetected ? 'probe' : undefined) : 'user',
      gameTypeConfidence: auto ? undefined : 1,
      gameTypeDetected:
        sd.info.gameTypeDetected ?? (sd.info.gameTypeSource === 'user' ? undefined : sd.info.gameType),
    };
    this.emit('session', sd.info);
  }
  async suspend(): Promise<number> {
    this.emit('suspend', { suspended: true });
    return 0;
  }
  async resume(): Promise<void> {
    this.emit('suspend', { suspended: false });
  }
  async appVersion(): Promise<string> {
    return '0.0.0-mock';
  }
  async diagnostics(): Promise<DiagReport> {
    return {
      app: {
        version: '0.0.0-mock',
        commit: 'mock',
        buildDate: '',
        buildType: 'mock',
        engineVersion: 'mock',
        swpVersion: 1,
      },
      platform: {
        os: 'mock',
        osName: 'Mock OS (browser preview)',
        osVersion: '0',
        arch: 'none',
        goVersion: 'none',
        locale: navigator.language,
        timezone: 'browser',
        numCPU: navigator.hardwareConcurrency || 1,
        notes: ['mock engine, not a real build'],
      },
      webview: { engine: 'browser (mock)', version: '', note: 'no native shell' },
      paths: {
        config: '~/.config/WaypointMU',
        data: '~/.config/WaypointMU',
        logs: '~/.config/WaypointMU/logs',
      },
    };
  }
  async bugReportInfo(): Promise<BugReportInfo> {
    return {
      repo: 'waypointmu/waypointmu-client',
      version: '0.0.0-mock',
      commit: 'mock',
      os: 'mock',
      arch: 'none',
      canCapture: false,
      folder: '~/Downloads',
      contactName: 'Someone',
      contactHost: 'mud.example.org',
      contactPort: 1701,
    };
  }
  /** test helper: what bugReportExtras answers */
  bugExtras: BugReportExtras = {
    diagLog: '',
    diagLogNo: 'The browser preview has no diagnostics log.',
    capture: '',
    captureList: '',
    captureFrames: 0,
    captureNo: 'The browser preview has no DevTools capture.',
    recording: false,
    captureRedacts: 0,
  };
  async bugReportExtras(): Promise<BugReportExtras> {
    return this.bugExtras;
  }
  async captureWindow(): Promise<string> {
    throw new Error('screenshots of the window are not available in the browser preview');
  }
  async saveBugReport(files: BugReportFile[]): Promise<string> {
    return `~/Downloads/waypointmu-bugreport-mock.zip (${files.map((f) => f.name).join(', ')})`;
  }
  async saveTextFile(defaultName: string, text: string): Promise<string> {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = defaultName;
    a.click();
    URL.revokeObjectURL(a.href);
    return defaultName;
  }
  async copyText(text: string): Promise<void> {
    await navigator.clipboard.writeText(text);
  }
  async quit(): Promise<void> {
    /* nothing to quit in the mock */
  }

  // ---- sessions
  async reconnect(sessionId: string): Promise<SessionInfo> {
    const old = this.sessions.get(sessionId);
    if (!old) throw new Error(`no session ${sessionId}`);
    const i = old.info;
    return i.worldId
      ? this.connect({ worldId: i.worldId })
      : this.connect({ host: i.host, port: i.port, tls: i.tls });
  }
  async sendLink(sessionId: string, text: string): Promise<void> {
    await this.input(sessionId, text);
  }
  // ---- Mudlet mode and packages (mock-mudlet.ts)
  async mudletLink(): Promise<void> {
    /* the mock runs no Mudlet scripts */
  }
  async mudletKey(): Promise<boolean> {
    return false;
  }
  async mudletKeyBindings(): Promise<[number, number][]> {
    return [];
  }
  async mudletMetrics(): Promise<void> {
    /* nothing to size */
  }
  async mudletFile(): Promise<string> {
    throw new Error('no Mudlet files in the mock');
  }
  async packages(world: string): Promise<PackageInfo[]> {
    return this.mudlet.packages(world);
  }
  async packageLeft(): Promise<Record<string, number>> {
    return {};
  }
  async packageAction(world: string, action: PackageAction, name: string): Promise<string> {
    return this.mudlet.action(world, action, name);
  }
  packageInstall(world: string, arg: string): Promise<string> {
    return this.mudlet.install(world, arg);
  }
  packageInstallData(world: string, name: string): Promise<string> {
    return this.mudlet.install(world, name);
  }
  packageLink(world: string, path: string): Promise<string> {
    return this.mudlet.install(world, path);
  }
  async pendingPackageConsents(): Promise<PackageConsent[]> {
    return this.mudlet.pending();
  }
  async answerPackageConsent(id: number, yes: boolean): Promise<void> {
    this.mudlet.answer(id, yes);
  }
  async mudletRepo(world: string): Promise<RepoListing> {
    return this.mudlet.repo(world);
  }
  async mudletRepoIcon(): Promise<string> {
    throw new Error('no icons in the mock');
  }
  async pickPackageFile(): Promise<string> {
    return '';
  }
  /** Where packages go: always this computer; the mock's attached worlds ("@q/...") come from the relay "nexus". */
  async packageWhere(world: string): Promise<PackageWhere> {
    if (world.startsWith('@'))
      return {
        remote: true,
        host: 'nexus',
        session: world,
        supported: true,
        text: `installs on this computer for world ${world}`,
      };
    return { remote: false, supported: false, text: 'installs on this computer' };
  }
  /** A saved world's package name (its TF name), or the name itself. */
  private pkgWorld(idOrName: string): string {
    const w = this.worlds.find((x) => x.id === idOrName);
    return w ? w.name.trim().replace(/[\s%$\\;"'`]/g, '_') : idOrName;
  }
  async packageWorlds(): Promise<string[]> {
    const s = new Set<string>([
      ...this.worlds.map((w) => this.pkgWorld(w.id)),
      ...this.sessions.keys(),
      ...this.mudlet.worldsWithPackages(),
    ]);
    return [...s].sort((a, b) => a.localeCompare(b));
  }
  async library(): Promise<LibraryItem[]> {
    return this.mudlet.library(await this.packageWorlds());
  }
  async libraryOp(op: LibraryOp): Promise<string> {
    if (['update', 'reload', 'pin', 'rollback'].includes(op.op)) return this.mudlet.versionOp(op);
    return this.mudlet.libraryOp(op);
  }
  async updateAllPackages(world: string): Promise<PackageUpdate[]> {
    return this.mudlet.updateAll(world);
  }
  async worldPackages(worldOrSession: string): Promise<WorldPackages> {
    return this.mudlet.worldPackages(this.pkgWorld(worldOrSession));
  }
  /** Each package's data per world (demos and tests): world -> id -> files. */
  pkgData: Record<string, Record<string, number>> = {};
  dataOpened: { world: string; id: string }[] = [];
  async packageData(world: string, id: string): Promise<PackageData> {
    const w = this.pkgWorld(world);
    const files = this.pkgData[w]?.[id] ?? 0;
    return { world: w, id, dir: `~/.wpmu/packages/${w.toLowerCase()}/data/${id}`, size: files * 1024, files };
  }
  async openPackageData(world: string, id: string): Promise<void> {
    this.dataOpened.push({ world: this.pkgWorld(world), id });
  }
  async resetPackageData(world: string, id: string): Promise<string> {
    const w = this.pkgWorld(world);
    (this.pkgData[w] ??= {})[id] = 0;
    this.emit('packages', { world: w });
    return `% ${id}'s data in ${w} was reset.`;
  }
  async packageSettings(world: string, id: string): Promise<PkgSettingsView> {
    return this.mudlet.packageSettings(world ? this.pkgWorld(world) : '', id);
  }
  async setPackageSetting(world: string, id: string, key: string, value: string): Promise<PkgSettingsView> {
    return this.mudlet.setPackageSetting(world ? this.pkgWorld(world) : '', id, key, value);
  }
  async resetPackageSettings(world: string, id: string, keys: string[]): Promise<PkgSettingsView> {
    return this.mudlet.resetPackageSettings(world ? this.pkgWorld(world) : '', id, keys);
  }
  async setsSecretSetting(_sessionId: string, text: string): Promise<boolean> {
    const m = /^\s*\/(?:package|pkg)\s+settings\s+(\S+)\s+(?:-[gw]\S*\s+(?:\S+\s+)?)?(\S+?)(?:=|\s+\S)/i.exec(
      text,
    );
    if (!m) return false;
    const spec = (this.mudlet.settingSpecs.get(m[1]) ?? []).find(
      (s) => s.key.toLowerCase() === m[2].toLowerCase(),
    );
    return !!spec?.secret;
  }
  async adoptionNotice(world: string, id: string): Promise<string> {
    return this.mudlet.adoptionNotice(this.pkgWorld(world), id);
  }
  async relayPackages(world: string): Promise<PackageInfo[]> {
    return [...(this.mudlet.relay.get(world) ?? [])];
  }
  /** Installs from the package's source on this computer; the relay's copy is left alone. */
  async installRelayPackageHere(world: string, name: string): Promise<string> {
    const p = (this.mudlet.relay.get(world) ?? []).find((x) => x.name === name);
    if (!p) throw new Error(`the relay runs no package ${name} for ${world}`);
    if (p.origin !== 'mudlet-repo' && p.origin !== 'url' && p.origin !== 'registry')
      throw new Error(
        `${name} came to the relay from a ${p.origin}: install it on this computer from that file`,
      );
    return this.mudlet.install(world, p.origin === 'mudlet-repo' ? p.name : p.source);
  }
  /** Tests put packages here to stand for ones an earlier version installed under an attached world's old id. */
  readonly oldAttached = new Map<string, PackageInfo[]>();
  async oldAttachedPackages(world: string): Promise<PackageInfo[]> {
    return [...(this.oldAttached.get(world) ?? [])];
  }
  async installOldPackageHere(world: string, name: string): Promise<string> {
    this.oldAttached.set(
      world,
      (this.oldAttached.get(world) ?? []).filter((p) => p.name !== name),
    );
    return this.mudlet.install(world, name);
  }
  async libraryStatus(): Promise<LibStatus> {
    return { missing: [], absent: [], declined: false };
  }
  async fetchLibraries(): Promise<string[]> {
    return [];
  }
  async declineLibraries(): Promise<void> {
    /* nothing to remember in the mock */
  }
  askQuestions: AskQuestion[] = [];
  askNext = 0;
  readonly askAnswers: { id: number; yes: boolean }[] = [];
  /** The start-up or a script asks a question (demos and tests): emits `wp-ask`. */
  ask(q: Omit<AskQuestion, 'id'>): AskQuestion {
    const aq: AskQuestion = { ...q, id: ++this.askNext };
    this.askQuestions.push(aq);
    this.emit('wp-ask', aq);
    return aq;
  }
  async pendingQuestions(): Promise<AskQuestion[]> {
    return this.askQuestions.map((q) => ({ ...q }));
  }
  async answerQuestion(id: number, yes: boolean): Promise<void> {
    if (!this.askQuestions.some((q) => q.id === id)) throw new Error(`no question ${id}`);
    this.askQuestions = this.askQuestions.filter((q) => q.id !== id);
    this.askAnswers.push({ id, yes });
    this.emit('wp-answered', { id });
  }
  async claimAutoConnect(): Promise<boolean> {
    return false;
  }
  async bootMode(): Promise<string> {
    return 'normal';
  }
  async restartSafe(): Promise<void> {
    /* the mock does not restart */
  }
  async connect(target: ConnectTarget): Promise<SessionInfo> {
    let sd: SessionData;
    if ('worldId' in target) {
      const w = this.worlds.find((x) => x.id === target.worldId);
      if (!w) throw new Error(`no such world: ${target.worldId}`);
      if (w.relayWorld && w.via && w.via !== 'direct') return this.openRelayWorld(w.via, w.relayWorld);
      sd = this.makeSession(w.id, w.name, w.host, w.port, w.tls, 'connecting');
    } else {
      sd = this.makeSession(
        '',
        `${target.host}:${target.port}`,
        target.host,
        target.port,
        target.tls,
        'connecting',
      );
      // by address through a TinyFugue squatter: TinyFugue makes a temporary "(unnamedN)" world for it
      const via = target.via ?? '';
      if (this.squatters.find((q) => q.id === via)?.kind === 'tf-squatterd') {
        const n = ++this.tfTemp;
        sd.info.via = via;
        sd.info.name = `(unnamed${n})`;
        sd.info.link = 'attached';
        sd.info.tf = { world: `(unnamed${n})`, fg: false, input: 'tf', automation: 'tf' };
        this.tfWorlds.set(via, [
          ...(this.tfWorlds.get(via) ?? []),
          { name: `(unnamed${n})`, host: target.host, port: String(target.port), passSet: false, temp: true },
        ]);
      } else if (via && via !== 'direct') {
        // Quick connect on a relay: the relay holds it, unnamed, as host:port @relay
        const q = this.squatters.find((x) => x.id === via);
        if (!q) throw new Error(`no relay ${via} is paired`);
        sd.info.via = via;
        sd.info.viaName = q.name;
        sd.info.link = 'attached';
        sd.info.name = `${target.host}:${target.port} @${q.name}`;
      }
    }
    const info = this.snapshot(sd);
    const finish = (): void => {
      if (sd.info.state !== 'connecting') return;
      sd.info.state = 'connected';
      this.emit('session', this.snapshot(sd));
      this.appendLine(sd, [{ s: `Connected to ${sd.info.host}:${sd.info.port}.`, fg: 10 }], 'system');
      for (const l of roomLines) this.appendLine(sd, l, 'game');
      this.startStream(sd);
    };
    if (this.opts.connectDelayMs <= 0) queueMicrotask(finish);
    else setTimeout(finish, this.opts.connectDelayMs);
    // the real engine answers the call first and the window hears about the new session a tick later, over its event channel
    // a background connect (the worlds connected at start) never comes to the front, as in the engine
    const focus = !target.background;
    if (focus) this.fg = sd.info.id;
    setTimeout(() => {
      this.emit('session', info);
      if (focus) this.emit('foreground', { session: sd.info.id });
    }, 0);
    return info;
  }
  async disconnect(sessionId: string): Promise<void> {
    const sd = this.must(sessionId);
    if (sd.info.state === 'ended') return;
    this.appendLine(sd, [{ s: 'Disconnected.', fg: 3 }], 'system');
    this.endData(sd, 'client_quit');
  }
  async dismiss(sessionId: string): Promise<void> {
    const sd = this.must(sessionId);
    if (sd.info.state !== 'ended') throw new Error('session_not_ended');
    this.sessions.delete(sessionId);
    if (this.fg === sessionId) this.fg = '';
    this.emit('session-removed', { id: sessionId });
  }
  async listSessions(): Promise<SessionInfo[]> {
    return [...this.sessions.values()].map((s) => this.snapshot(s));
  }
  async foreground(sessionId: string): Promise<void> {
    this.must(sessionId);
    const changed = this.fg !== sessionId;
    this.fg = sessionId;
    // the engine tells the window which session is in front, as the real one does (it suppresses only an echo of the window's own choice)
    // the real engine answers over an IPC round trip, so the window hears about it a tick later, never inside the call
    if (changed) setTimeout(() => this.emit('foreground', { session: sessionId }), 0);
    if (changed) this.emit('menus', this.menuModelNow());
  }

  /** What each input box reported last (tests read it: scripts would). */
  readonly inputTexts: Record<string, string> = {};
  async inputText(sessionId: string, text: string): Promise<void> {
    this.inputTexts[sessionId] = text;
  }
  /** A script setting the input line (wpmu.input.set): what the engine sends the window. */
  scriptSetsInput(session: string, text: string, select = false): void {
    this.emit('input-set', { session, text, select });
  }

  // ---- I/O
  /** The lines the input box vouched for as the player's own. */
  readonly typedLines: string[] = [];
  async inputTyped(sessionId: string, text: string): Promise<void> {
    this.typedLines.push(text);
    return this.input(sessionId, text);
  }
  async input(sessionId: string, text: string): Promise<void> {
    if (sessionId === 'console') return this.consoleInput(text); // the Home tab's command window
    const sd = this.must(sessionId);
    if (sd.info.state === 'ended') throw new Error('session_ended');
    this.sent.push({ session: sessionId, text });
    if (sd.password) {
      sd.password = false;
      sd.info.remoteEcho = false;
      this.emit('session', this.snapshot(sd));
      this.appendLine(sd, [{ s: 'Welcome back, Guest.', fg: 10 }], 'game');
      this.startStream(sd);
      return;
    }
    this.appendLine(sd, [{ s: text }], 'echo');
    if (text.trim() === '/quit') {
      this.emit('quit', {});
      return;
    }
    this.appendLine(sd, chatterLine(sd.tick++), 'game');
  }
  /** the sizes the pane reported (NAWS), for tests */
  resizes: { session: string; cols: number; rows: number }[] = [];
  async resize(sessionId: string, cols: number, rows: number): Promise<void> {
    this.resizes.push({ session: sessionId, cols, rows });
  }
  async scrollback(sessionId: string, opts: { beforeSeq?: number; limit: number }): Promise<Line[]> {
    const sd = this.must(sessionId);
    const before = opts.beforeSeq ?? Infinity;
    const eligible = sd.lines.filter((l) => l.seq < before);
    return eligible.slice(Math.max(0, eligible.length - opts.limit));
  }
  async search(
    sessionId: string,
    query: string,
    opts: { regex?: boolean; caseSensitive?: boolean },
  ): Promise<SearchHit[]> {
    const sd = this.must(sessionId);
    if (!query) return [];
    let test: (s: string) => boolean;
    if (opts.regex) {
      const re = new RegExp(query, opts.caseSensitive ? '' : 'i');
      test = (s) => re.test(s);
    } else {
      const q = opts.caseSensitive ? query : query.toLowerCase();
      test = (s) => (opts.caseSensitive ? s : s.toLowerCase()).includes(q);
    }
    return sd.lines
      .filter((l) => test(plain(l.spans)))
      .map((l) => ({ seq: l.seq, preview: plain(l.spans).slice(0, 200) }));
  }
  private histKey(sessionId: string): { key: string; sd: SessionData } {
    const sd = this.must(sessionId);
    const i = sd.info;
    return { key: i.worldId ? `w-${i.worldId}` : `h-${i.host.toLowerCase()}:${i.port}`, sd };
  }
  private hist(key: string): { list: HistoryEntry[]; next: number } {
    let h = this.histories.get(key);
    if (!h) this.histories.set(key, (h = { list: [], next: 1 }));
    return h;
  }
  async recordHistory(sessionId: string, text: string): Promise<void> {
    const { key, sd } = this.histKey(sessionId);
    if (sd.info.remoteEcho || hasSecret(text) || !text.trim()) return;
    const h = this.hist(key);
    if (h.list.at(-1)?.text === text) return;
    h.list.push({ id: h.next++, ts: Date.now(), text });
    const max = Math.min(1_000_000, Math.max(100, this.settings.historyMax || 100));
    if (h.list.length > max) h.list.splice(0, h.list.length - max);
  }
  async history(sessionId: string, query: string, opts: HistoryQueryOpts): Promise<HistoryPage> {
    const { key } = this.histKey(sessionId);
    let test: (s: string) => boolean = () => true;
    if (query && opts.regex) {
      let re: RegExp;
      try {
        re = new RegExp(query, opts.caseSensitive ? '' : 'i');
      } catch (e) {
        throw new Error(`invalid regular expression: ${e instanceof Error ? e.message : String(e)}`);
      }
      test = (s) => re.test(s);
    } else if (query) {
      const q = opts.caseSensitive ? query : query.toLowerCase();
      test = (s) => (opts.caseSensitive ? s : s.toLowerCase()).includes(q);
    }
    const all = this.hist(key)
      .list.filter((e) => test(e.text))
      .reverse();
    const off = Math.max(0, opts.offset ?? 0);
    const lim = opts.limit && opts.limit > 0 ? opts.limit : 50000;
    return { entries: all.slice(off, off + lim).map((e) => ({ ...e })), total: all.length };
  }
  async deleteHistory(sessionId: string, id: number): Promise<void> {
    const h = this.hist(this.histKey(sessionId).key);
    h.list = h.list.filter((e) => e.id !== id);
  }
  async clearHistory(sessionId: string): Promise<void> {
    this.hist(this.histKey(sessionId).key).list = [];
  }
  // ---- in-game editor (docs/EDIT.md): a fake game with objects, permissions and failure modes
  /** The fake game behind the Edit* calls: tweak latency, rejections, objects and concurrent changes in tests/demos. */
  readonly game = new MockGame();
  private editGate<T extends EditResult>(sessionId: string, rest: Omit<T, keyof EditResult>): T | null {
    const sd = this.sessions.get(sessionId);
    if (!sd) return { ...rest, ok: false, code: 'no_session', error: 'engine: no such session' } as T;
    if (sd.info.state === 'ended')
      return { ...rest, ok: false, code: 'session_ended', error: 'engine: the session has ended' } as T;
    return null;
  }
  async editFetchObject(sessionId: string, dbref: string): Promise<EditObjectResult> {
    return (
      this.editGate<EditObjectResult>(sessionId, {
        dbref,
        name: '',
        type: '',
        owner: '',
        flags: '',
        location: '',
        attrs: [],
      }) ?? this.game.fetchObject(dbref)
    );
  }
  async editFetchAttr(sessionId: string, dbref: string, attr: string): Promise<EditAttrResult> {
    return (
      this.editGate<EditAttrResult>(sessionId, {
        dbref,
        name: attr,
        exists: false,
        value: '',
        editable: '',
      }) ?? this.game.fetchAttr(dbref, attr)
    );
  }
  async editSaveAttr(sessionId: string, dbref: string, attr: string, value: string): Promise<EditResult> {
    return this.editGate<EditResult>(sessionId, {}) ?? this.game.saveAttr(dbref, attr, value);
  }
  async editResolve(sessionId: string, target: string): Promise<EditResolveResult> {
    return this.editGate<EditResolveResult>(sessionId, { dbref: '', name: '' }) ?? this.game.resolve(target);
  }
  async editControls(sessionId: string, dbref: string): Promise<EditControlsResult> {
    return this.editGate<EditControlsResult>(sessionId, { controls: 'unknown' }) ?? this.game.controls(dbref);
  }
  async editAttrInfo(sessionId: string, dbref: string, attr: string): Promise<EditAttrInfoResult> {
    return (
      this.editGate<EditAttrInfoResult>(sessionId, {
        known: false,
        flags: '',
        flagNames: '',
        owner: '',
        writable: 'unknown',
      }) ?? this.game.attrInfo(dbref, attr)
    );
  }
  // ---- object details (docs/EDIT.md section 11)
  async editDetails(sessionId: string, dbref: string): Promise<EditDetailsResult> {
    return this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ?? this.game.details(dbref);
  }
  async editListFlags(sessionId: string): Promise<EditCatalogResult> {
    return this.editGate<EditCatalogResult>(sessionId, { known: false, items: [] }) ?? this.game.listFlags();
  }
  async editListPowers(sessionId: string): Promise<EditCatalogResult> {
    return this.editGate<EditCatalogResult>(sessionId, { known: false, items: [] }) ?? this.game.listPowers();
  }
  async editSetFlag(sessionId: string, dbref: string, flag: string, on: boolean): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ?? this.game.setFlag(dbref, flag, on)
    );
  }
  async editSetPower(
    sessionId: string,
    dbref: string,
    power: string,
    on: boolean,
  ): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ??
      this.game.setPower(dbref, power, on)
    );
  }
  async editSetAttrFlag(
    sessionId: string,
    dbref: string,
    attr: string,
    flag: string,
    on: boolean,
  ): Promise<EditAttrFlagResult> {
    return (
      this.editGate<EditAttrFlagResult>(sessionId, { reply: '', known: false, flags: '', flagNames: '' }) ??
      this.game.setAttrFlag(dbref, attr, flag, on)
    );
  }
  async editRename(sessionId: string, dbref: string, name: string): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ?? this.game.rename(dbref, name)
    );
  }
  async editChown(sessionId: string, dbref: string, owner: string): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ?? this.game.chown(dbref, owner)
    );
  }
  async editSetParent(sessionId: string, dbref: string, parent: string): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ?? this.game.setParent(dbref, parent)
    );
  }
  async editSetZone(sessionId: string, dbref: string, zone: string): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ?? this.game.setZone(dbref, zone)
    );
  }
  async editSetLock(
    sessionId: string,
    dbref: string,
    lockType: string,
    expr: string,
  ): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ??
      this.game.setLock(dbref, lockType, expr)
    );
  }
  async editSetHome(sessionId: string, dbref: string, room: string): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ?? this.game.setHome(dbref, room)
    );
  }
  async editSetDestination(sessionId: string, dbref: string, room: string): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ??
      this.game.setDestination(dbref, room)
    );
  }
  async editMove(sessionId: string, dbref: string, dest: string): Promise<EditDetailsResult> {
    return this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ?? this.game.move(dbref, dest);
  }
  async editSetLockFlag(
    sessionId: string,
    dbref: string,
    t: string,
    flag: string,
    on: boolean,
  ): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ??
      this.game.setLockFlag(dbref, t, flag, on)
    );
  }
  async editTestLock(
    sessionId: string,
    dbref: string,
    t: string,
    target: string,
  ): Promise<EditTestLockResult> {
    return (
      this.editGate<EditTestLockResult>(sessionId, { result: 'unknown', raw: '' }) ??
      this.game.testLock(dbref, t, target)
    );
  }
  async editSetAttrLock(
    sessionId: string,
    dbref: string,
    attr: string,
    on: boolean,
  ): Promise<EditAttrLockResult> {
    return (
      this.editGate<EditAttrLockResult>(sessionId, { locked: 'unknown', reply: '' }) ??
      this.game.setAttrLock(dbref, attr, on)
    );
  }
  async editAttrChown(
    sessionId: string,
    dbref: string,
    attr: string,
    player: string,
  ): Promise<EditAttrOwnerResult> {
    return (
      this.editGate<EditAttrOwnerResult>(sessionId, { owner: '', reply: '' }) ??
      this.game.attrChown(dbref, attr, player)
    );
  }
  async editRenameAttr(sessionId: string, dbref: string, from: string, to: string): Promise<EditReplyResult> {
    return this.editGate<EditReplyResult>(sessionId, { reply: '' }) ?? this.game.renameAttr(dbref, from, to);
  }
  async editDeleteAttr(sessionId: string, dbref: string, attr: string): Promise<EditReplyResult> {
    return this.editGate<EditReplyResult>(sessionId, { reply: '' }) ?? this.game.deleteAttr(dbref, attr);
  }
  async editSetWarnings(sessionId: string, dbref: string, list: string): Promise<EditDetailsResult> {
    return (
      this.editGate<EditDetailsResult>(sessionId, this.noDetails(dbref)) ?? this.game.setWarnings(dbref, list)
    );
  }
  async editWCheck(sessionId: string, dbref: string): Promise<EditLinesResult> {
    return this.editGate<EditLinesResult>(sessionId, { lines: [] }) ?? this.game.wcheck(dbref);
  }
  async editExamine(sessionId: string, dbref: string, mode: string): Promise<EditExamineResult> {
    return this.editGate<EditExamineResult>(sessionId, { lines: [] }) ?? this.game.examine(dbref, mode);
  }
  async editSearchRooms(sessionId: string, query: string): Promise<EditSearchResult> {
    return (
      this.editGate<EditSearchResult>(sessionId, { items: [], restricted: false, truncated: false }) ??
      this.game.searchRooms(query)
    );
  }
  async editNearby(sessionId: string, dbref: string): Promise<EditNearbyResult> {
    return (
      this.editGate<EditNearbyResult>(sessionId, {
        room: { dbref: '', name: '', type: '', owner: '' },
        desc: '',
        exits: [],
        contents: [],
      }) ?? this.game.nearby(dbref)
    );
  }
  private noDetails(dbref: string): Omit<EditDetailsResult, keyof EditResult> {
    return {
      reply: '',
      details: {
        dbref,
        name: '',
        type: '',
        owner: '',
        parent: '',
        zone: '',
        location: '',
        home: '',
        destination: '',
        pennies: null,
        created: '',
        modified: '',
        flags: [],
        flagLetters: '',
        powers: [],
        locks: [],
        contents: [],
        exits: [],
        attrCount: -1,
        names: {},
        warnings: '',
        parentChain: [],
        extra: {},
      },
    };
  }
  /** What the next `pickFile` resolves with ('' = the user cancelled). Test/demo hook. */
  nextPick = '~/demo-script.mush';
  /** Files `readTextFile` knows (path -> text). Test/demo hook; see `setFile`. */
  private files = new Map<string, string>();
  setFile(path: string, text: string): void {
    this.files.set(path, text);
  }
  async pickFile(): Promise<string> {
    return this.nextPick;
  }
  async pickFolder(): Promise<string> {
    return this.nextPick.replace(/\/[^/]*$/, '') || '~/scripts';
  }
  async openFolder(): Promise<void> {}
  async scriptFolders(): Promise<ScriptFolders> {
    return {
      scripts: '~/.config/WaypointMU',
      appData: '~/.config/WaypointMU',
      lib: '~/.config/WaypointMU/lib/squat',
      tfLib: '~/.config/WaypointMU/lib/tf',
      home: '~',
    };
  }
  async readTextFile(path: string): Promise<FileResult> {
    const p = path.trim();
    const name = p.split(/[\\/]/).pop() || p;
    const fail = (error: string): FileResult => ({
      ok: false,
      error,
      path: p,
      name,
      size: 0,
      encoding: '',
      text: '',
    });
    if (!p) return fail('no file given');
    if (!p.startsWith('/') && !p.startsWith('~/'))
      return fail(`use an absolute path (or ~/...): "${p}" is relative`);
    const text = this.files.get(p) ?? (/missing|nope/.test(p) ? null : MOCK_UPLOAD);
    if (text === null) return fail(`file not found: ${p}`);
    return { ok: true, path: p, name, size: new TextEncoder().encode(text).length, encoding: 'utf-8', text };
  }
  async ack(sessionId: string, seq: number): Promise<void> {
    const sd = this.must(sessionId);
    sd.acked = Math.max(sd.acked, seq);
    this.refreshUnread(sd);
    this.emit('session', this.snapshot(sd));
  }

  /** The mock has no script windows: an empty model. */
  async model(): Promise<ModelState> {
    return { snapshot: { trees: [] }, layouts: [] };
  }

  /** Widget activations: recorded (tests), nothing runs. */
  activations: { session: string; a: Activation }[] = [];
  async activate(session: string, a: Activation): Promise<void> {
    this.activations.push({ session, a });
  }
  /** cmcp-0.2 screen choices: recorded (tests). */
  shows: { session: string; screen: string }[] = [];
  async cmcpShow(session: string, screen: string): Promise<void> {
    this.shows.push({ session, screen });
  }

  // ---- emoji and speech to text (docs/design/18)
  /** The emoji table the mock serves (a small sample of the engine's). */
  emojiTSV = MOCK_EMOJI_TSV;
  async emojiTable(): Promise<string> {
    return this.emojiTSV;
  }
  /** Layout moves the window asked for (a test reads them). */
  places: { session: string; window: string; op: string; arg: string }[] = [];
  async panelPlace(session: string, window: string, op: string, arg: string): Promise<void> {
    this.places.push({ session, window, op, arg });
  }
  /** Drags handed to the window manager (a test reads them); the mock has no gesture model, so the window places the panel itself. */
  drags: { session: string; window: string; zone: string; dx: number; dy: number }[] = [];
  async panelDrag(session: string, window: string, zone: string, dx: number, dy: number): Promise<void> {
    this.drags.push({ session, window, zone, dx, dy });
    throw new Error('the mock has no window manager gestures');
  }
  /** Accepted packages (a test reads them). */
  accepted: { session: string; owner: string; always: boolean }[] = [];
  async acceptPanels(session: string, owner: string, always: boolean): Promise<void> {
    this.accepted.push({ session, owner, always });
  }
  popped: PoppedPanel[] = [];
  async panelPopOut(session: string, window: string, title: string): Promise<void> {
    this.popped.push({ session, window, title });
  }
  async panelsPopped(): Promise<PoppedPanel[]> {
    return this.popped;
  }
  async panelClose(session: string, window: string): Promise<void> {
    this.popped = this.popped.filter((p) => p.session !== session || p.window !== window);
    this.emit('panel-docked', { session, window, title: '' });
  }
  hides: { session: string; window: string; hidden: boolean }[] = [];
  async panelHide(session: string, window: string, hidden: boolean): Promise<void> {
    this.hides.push({ session, window, hidden });
  }
  /** GMCP+: a test sets the view and reads what the window asked for. */
  gplusViews: Record<string, GplusView> = {};
  gplusCalls: unknown[][] = [];
  gplusWidgets: GplusWidgetInfo[] = [];
  developer: DeveloperInfo = { on: false, warning: 'Unsigned package files and folders will be able to run code.' };
  gplusShow(view: GplusView): void {
    this.gplusViews[view.session] = view;
    this.emit('gplus.model', view);
  }
  async gplusState(session: string): Promise<GplusView> {
    return this.gplusViews[session] ?? { session };
  }
  async gplusActivate(session: string, e: GpEvent): Promise<void> {
    this.gplusCalls.push(['activate', session, e]);
  }
  async gplusKey(session: string, letter: string): Promise<boolean> {
    this.gplusCalls.push(['key', session, letter]);
    return true;
  }
  async gplusCatalogue(): Promise<GplusWidgetInfo[]> {
    return this.gplusWidgets;
  }
  async gplusArrange(session: string, op: GplusOp): Promise<void> {
    this.gplusCalls.push(['arrange', session, op]);
  }
  async gplusWindow(): Promise<void> {}
  async developerMode(): Promise<DeveloperInfo> {
    return this.developer;
  }
  async setDeveloperMode(world: string, on: boolean): Promise<void> {
    this.gplusCalls.push(['developer', world, on]);
    this.developer = { ...this.developer, on };
    this.emit('gplus.developer', { on });
  }
  /** The app's windows (the main one only, unless a test adds some) and what was asked of them. */
  windows: WindowEntry[] = [{ id: 'main', kind: 'main', title: 'WaypointMU', pid: 1 }];
  windowRequests: string[] = [];
  async windowList(): Promise<WindowEntry[]> {
    return this.windows;
  }
  async raiseWindow(id: string): Promise<void> {
    this.windowRequests.push(`raise ${id}`);
  }
  async cycleWindow(dir: number): Promise<void> {
    this.windowRequests.push(`cycle ${dir}`);
  }
  /** A window opened or closed (tests). */
  setWindows(list: WindowEntry[]): void {
    this.windows = list;
    this.emit('windows', list);
  }
  hints: HintSettings = { mode: 'auto', categories: {} };
  async hintSettings(): Promise<HintSettings> {
    return { ...this.hints, categories: { ...this.hints.categories } };
  }
  async setHintSettings(hs: HintSettings): Promise<void> {
    this.hints = { ...hs, categories: { ...hs.categories } };
  }
  /** The engine's ranking (emoji.Suggest), approximated over the mock's table: exact, recent, table order. */
  async emojiSuggest(
    prefix: string,
    recent: string[],
    max: number,
  ): Promise<{ char: string; code: string }[]> {
    const rows = this.emojiTSV
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\t'))
      .map((f) => ({ char: f[0], codes: (f[2] ?? '').split(' ').filter(Boolean) }));
    const p = prefix.replace(/^:|:$/g, '');
    const hits = rows.flatMap((r) => {
      const code = r.codes.find((c) => c === p) ?? r.codes.find((c) => c.startsWith(p));
      return code ? [{ char: r.char, code, exact: code === p }] : [];
    });
    const rank = (h: { char: string; exact: boolean }): number =>
      h.exact ? -1 : recent.includes(h.char) ? recent.indexOf(h.char) : recent.length + 1;
    return hits
      .map((h, i) => ({ h, i }))
      .sort((a, b) => rank(a.h) - rank(b.h) || a.i - b.i)
      .slice(0, max)
      .map(({ h }) => ({ char: h.char, code: h.code }));
  }
  /** What speechInfo answers; a test sets `available` to try the microphone. */
  speech: SpeechStatus = {
    available: false,
    compiled: false,
    backend: '',
    onDevice: false,
    why: 'speech to text is not available in this build',
    state: 'uninitialized',
    owner: '',
    consent: false,
  };
  /** Speech calls, recorded (tests). */
  speechCalls: MockSpeechCall[] = [];
  async speechInfo(): Promise<SpeechStatus> {
    return { ...this.speech };
  }
  async speechStart(session: string, route: SpeechRoute, mode: 'ptt' | 'continuous'): Promise<void> {
    this.speechCalls.push({ op: 'start', session, route, mode });
    if (!this.speech.available) throw new Error(this.speech.why || 'speech to text is not available');
    this.speech = { ...this.speech, state: 'listening', owner: session };
    this.emit('speech', { kind: 'state', session, state: 'listening' });
  }
  async speechStop(session: string): Promise<void> {
    this.speechCalls.push({ op: 'stop', session });
    if (this.speech.owner !== session) return;
    this.speech = { ...this.speech, state: 'ready', owner: '' };
    this.emit('speech', { kind: 'state', session, state: 'ready' });
  }
  async speechCancel(session: string): Promise<void> {
    this.speechCalls.push({ op: 'cancel', session });
    if (this.speech.owner !== session) return;
    this.speech = { ...this.speech, state: 'ready', owner: '' };
    this.emit('speech', { kind: 'state', session, state: 'ready' });
  }
  async speechConsent(allow: boolean): Promise<void> {
    this.speechCalls.push({ op: 'consent', allow });
    this.speech = { ...this.speech, consent: allow };
    this.settings = { ...this.settings, speechConsent: allow };
  }
  /** Test hook: the game negotiated a charset (the engine re-publishes the session). */
  setCharset(sessionId: string, charset: string): void {
    const sd = this.must(sessionId);
    sd.info.charset = charset;
    sd.info.utf8 = /^utf-?8$/i.test(charset);
    this.emit('session', this.snapshot(sd));
  }
  /** Test hook: deliver a speech event as the engine would. */
  emitSpeech(e: SpeechEvent): void {
    this.emit('speech', e);
  }

  on<E extends EngineEventName>(event: E, cb: (payload: EngineEvents[E]) => void): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(cb as unknown as Listener);
    return () => set.delete(cb as unknown as Listener);
  }
}
