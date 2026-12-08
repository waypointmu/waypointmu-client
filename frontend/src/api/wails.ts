// The window's side of the WaypointMU Client's Go bindings (waypointmu-client app.go, on the
// waypointmu engine through front/gui). EngineAPI (types.ts) stays the interface the whole UI is
// written against; what the Go side does not provide yet is a rejected promise ("not available in
// the WaypointMU Client yet") or, where the UI asks for it at start-up, a harmless empty answer.
import type { CmcpEventResult, CmcpUI } from '../cmcp/types';
import type { DeveloperInfo, GpEvent, GplusOp, GplusView, GplusWidgetInfo } from './gplus';
import type {
  AddonCommand,
  WorldPin,
  WorldFileInfo,
  WorldTypes,
  BugReportFile,
  BugReportInfo,
  ConnectTarget,
  BugReportExtras,
  DiagInfo,
  DiagLevel,
  DiagReport,
  DiagStatus,
  DiagZipOptions,
  DiagZipResult,
  EditAttrFlagResult,
  EditAttrInfoResult,
  EditAttrLockResult,
  EditAttrOwnerResult,
  EditAttrResult,
  EditCatalogResult,
  EditControlsResult,
  EditDetails,
  EditDetailsResult,
  EditExamineResult,
  EditLinesResult,
  EditNearbyResult,
  EditObjectResult,
  EditReplyResult,
  EditResolveResult,
  EditResult,
  EditSearchResult,
  EditTestLockResult,
  EngineAPI,
  EngineEventName,
  EngineEvents,
  FileResult,
  GfxOp,
  GrantInfo,
  HistoryPage,
  HistoryQueryOpts,
  LibStatus,
  MenuModel,
  AskQuestion,
  LayoutBundle,
  LayoutInfo,
  LayoutStarter,
  Line,
  PermAnswer,
  PermQuestion,
  ScriptFolders,
  SearchHit,
  SessionData,
  SessionInfo,
  Settings,
  SpeechRoute,
  SpeechStatus,
  SquatterConfig,
  SquatterKind,
  TFExecResult,
  TFKeyResult,
  TFScript,
  TFScriptResult,
  TFWorld,
  ThemeFile,
  WorldConfig,
} from './types';
import type {
  LibraryItem,
  LibraryOp,
  PackageUpdate,
  PackageAction,
  PackageConsent,
  PackageData,
  PackageInfo,
  PkgSettingsView,
  PackageWhere,
  RepoListing,
  WorldPackages,
} from './mudlet';
import type { Activation, ModelState } from '../model/types';
import type {
  ConnectSettings,
  HintSettings,
  PoppedPanel,
  RelayBook,
  RelayWorldChange,
  RelayWorldPut,
  WindowEntry,
} from './types';
import type { ExtView, LibEntry, ScriptLogEntry } from './scripting';

interface WailsApp {
  [method: string]: ((...args: unknown[]) => Promise<unknown>) | undefined;
}
interface WailsRuntime {
  EventsOn(event: string, cb: (...data: unknown[]) => void): () => void;
  BrowserOpenURL?(url: string): void;
}
interface WailsWindow {
  go?: { main?: { App?: WailsApp } };
  runtime?: WailsRuntime;
}

const w = (): WailsWindow => window as unknown as WailsWindow;

export function hasWails(): boolean {
  return !!(w().go?.main?.App && w().runtime?.EventsOn);
}

/** Open a URL externally through the Wails runtime when present, else window.open. */
export function openExternal(url: string): void {
  const rt = w().runtime;
  if (rt?.BrowserOpenURL) rt.BrowserOpenURL(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

/** The message of every feature the Go side does not have yet. */
export const NOT_YET = 'not available in the WaypointMU Client yet';

/** A rejected promise for a feature the WaypointMU Client does not have yet. */
export function notYet<T>(): Promise<T> {
  return Promise.reject(new Error(NOT_YET));
}

/** Go marshals a nil slice as JSON null; the UI always wants a list. */
function list<T>(p: Promise<T[] | null | undefined>): Promise<T[]> {
  return p.then((v) => v ?? []);
}

/** The Home tab's id in the window ('console') is "" (no world) to the engine. */
const sid = (id: string): string => (id === 'console' ? '' : id);

/** Go's nil slices arrive as null. */
const settingsView = (v: PkgSettingsView): PkgSettingsView => ({ ...v, fields: v.fields ?? [] });

/** Calls a bound Go method; a missing binding rejects with NOT_YET. */
function call<T>(method: string, ...args: unknown[]): Promise<T> {
  const fn = w().go?.main?.App?.[method];
  if (!fn) return Promise.reject(new Error(`${NOT_YET} (App.${method})`));
  return fn(...args) as Promise<T>;
}

/** The object editor moves into the object-editor extension (docs/design/11); until then every Edit* call reports this. */
const editUnavailable = <T extends EditResult>(empty: Omit<T, keyof EditResult>): Promise<T> =>
  Promise.resolve({ ...empty, ok: false, code: 'error', error: NOT_YET } as T);

const emptyDetails = (dbref: string): EditDetails => ({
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
});

const noDetails = (dbref: string): Promise<EditDetailsResult> =>
  editUnavailable<EditDetailsResult>({ reply: '', details: emptyDetails(dbref) });

/** Without the App.DiagInfo binding (an older build, or the page alone) the log is reported unavailable, so the UI hides it. */
const NO_DIAG: DiagInfo = {
  mode: 'off',
  available: false,
  enabled: false,
  build: '',
  version: '',
  os: '',
  arch: '',
  repoSlug: '',
  contactName: '',
  contactHost: '',
  contactPort: 0,
  folder: '',
};

/** App.Hello(): what the engine has at the moment the window starts. */
export interface Hello {
  version: string;
  engine: string;
  sessions: SessionInfo[];
  foreground: string;
}

/** Engine events delivered inside the Go side's "lines" batches. */
const LINE_EVENTS = new Set<string>(['line', 'console']);

/** EngineAPI backed by the WaypointMU Client's bindings (window.go.main.App.*) and runtime events. */
export class WailsEngine implements EngineAPI {
  // ---- the contract with app.go
  hello = (..._a: unknown[]) =>
    call<Hello | null>('Hello').then((h) => ({
      version: h?.version ?? '',
      engine: h?.engine ?? '',
      sessions: h?.sessions ?? [],
      foreground: h?.foreground ?? '',
    }));
  listSessions = () => list(call<SessionInfo[] | null>('ListSessions'));
  connect = (t: ConnectTarget) => call<SessionInfo>('Connect', t);
  reconnect = (id: string) => call<SessionInfo>('Reconnect', id);
  sendLink = (id: string, text: string) => call<void>('SendLink', id, text);
  // ---- Mudlet mode and packages (app_mudlet.go)
  mudletLink = (id: string, href: string, entry: number) => call<void>('MudletLink', sid(id), href, entry);
  mudletKey = (id: string, code: number, mods: number) => call<boolean>('MudletKey', sid(id), code, mods);
  mudletKeyBindings = (id: string) => list(call<[number, number][] | null>('MudletKeyBindings', sid(id)));
  mudletMetrics = (w: number, h: number, cw: number, ch: number, px: number) =>
    call<void>('MudletMetrics', Math.round(w), Math.round(h), cw, ch, px);
  mudletFile = (id: string, path: string) => call<string>('MudletFile', sid(id), path);
  packages = (world: string) =>
    list(call<PackageInfo[] | null>('Packages', sid(world))).then((ps) =>
      ps.map((p) => ({ ...p, grants: p.grants ?? [], running: p.running ?? {} })),
    );
  packageLeft = (world: string, name: string) =>
    call<Record<string, number> | null>('PackageLeft', sid(world), name).then((m) => m ?? {});
  packageAction = (world: string, action: PackageAction, name: string) =>
    call<string>('PackageAction', sid(world), action, name);
  packageInstall = (world: string, arg: string, origin = '') =>
    call<string>('PackageInstall', sid(world), arg, origin);
  packageInstallData = (world: string, name: string, b64: string) =>
    call<string>('PackageInstallData', sid(world), name, b64);
  packageLink = (world: string, path: string) => call<string>('PackageLink', sid(world), path);
  pendingPackageConsents = () =>
    list(call<PackageConsent[] | null>('PendingPackageConsents')).then((qs) =>
      qs.map((q) => ({ ...q, lines: q.lines ?? [] })),
    );
  answerPackageConsent = (id: number, yes: boolean) => call<void>('AnswerPackageConsent', id, yes);
  mudletRepo = (world: string, refresh: boolean) =>
    call<RepoListing>('MudletRepo', sid(world), refresh).then((r) => ({ ...r, packages: r.packages ?? [] }));
  mudletRepoIcon = (world: string, name: string) => call<string>('MudletRepoIcon', sid(world), name);
  pickPackageFile = () => call<string>('PickPackageFile');
  packageWhere = (world: string) => call<PackageWhere>('PackageWhere', sid(world));
  library = () =>
    list(call<LibraryItem[] | null>('Library')).then((l) =>
      l.map((x) => ({
        ...x,
        scopes: x.scopes ?? [],
        activeIn: x.activeIn ?? [],
        worlds: x.worlds ?? [],
        versions: x.versions ?? [],
      })),
    );
  packageWorlds = () => list(call<string[] | null>('PackageWorlds'));
  libraryOp = (op: LibraryOp) => call<string>('LibraryOp', op);
  updateAllPackages = (w: string) => call<PackageUpdate[]>('UpdateAllPackages', w);
  worldPackages = (w: string) =>
    call<WorldPackages>('WorldPackages', sid(w)).then((p) => ({
      ...p,
      packages: p.packages ?? [],
      every: p.every ?? [],
      extensions: p.extensions ?? [],
    }));
  packageData = (world: string, id: string) => call<PackageData>('PackageData', sid(world), id);
  openPackageData = (world: string, id: string) => call<void>('OpenPackageData', sid(world), id);
  resetPackageData = (world: string, id: string) => call<string>('ResetPackageData', sid(world), id);
  adoptionNotice = (world: string, id: string) => call<string>('AdoptionNotice', sid(world), id);
  packageSettings = (world: string, id: string) =>
    call<PkgSettingsView>('PackageSettings', sid(world), id).then(settingsView);
  setPackageSetting = (world: string, id: string, key: string, value: string) =>
    call<PkgSettingsView>('SetPackageSetting', sid(world), id, key, value).then(settingsView);
  resetPackageSettings = (world: string, id: string, keys: string[]) =>
    call<PkgSettingsView>('ResetPackageSettings', sid(world), id, keys).then(settingsView);
  setsSecretSetting = (id: string, text: string) => call<boolean>('SetsSecretSetting', sid(id), text);
  relayPackages = (world: string) =>
    list(call<PackageInfo[] | null>('RelayPackages', sid(world))).then((ps) =>
      ps.map((p) => ({ ...p, grants: p.grants ?? [], running: p.running ?? {} })),
    );
  installRelayPackageHere = (world: string, name: string) =>
    call<string>('InstallRelayPackageHere', sid(world), name);
  oldAttachedPackages = (world: string) =>
    list(call<PackageInfo[] | null>('OldAttachedPackages', sid(world))).then((ps) =>
      ps.map((p) => ({ ...p, grants: p.grants ?? [], running: p.running ?? {} })),
    );
  installOldPackageHere = (world: string, name: string) =>
    call<string>('InstallOldPackageHere', sid(world), name);
  libraryStatus = () => call<LibStatus>('LibraryStatus');
  fetchLibraries = () => list(call<string[] | null>('FetchLibraries'));
  declineLibraries = () => call<void>('DeclineLibraries');
  pendingQuestions = () =>
    list(call<AskQuestion[] | null>('PendingQuestions')).then((qs) =>
      qs.map((q) => ({ ...q, details: q.details ?? [] })),
    );
  answerQuestion = (id: number, yes: boolean) => call<void>('AnswerQuestion', id, yes);
  bootMode = () => call<string>('BootMode');
  claimAutoConnect = () => call<boolean>('ClaimAutoConnect');
  restartSafe = () => call<void>('RestartSafe');
  disconnect = (id: string) => call<void>('Disconnect', id);
  dismiss = (id: string) => call<void>('Dismiss', id);
  foreground = (id: string) => call<void>('Foreground', id);
  input = (id: string, text: string) => call<void>('Input', sid(id), text);
  inputTyped = (id: string, text: string) => call<void>('InputTyped', sid(id), text);
  inputText = (id: string, text: string) => call<void>('InputText', sid(id), text);
  consoleInput = (text: string) => call<void>('Input', '', text);
  resize = (id: string, cols: number, rows: number) => call<void>('Resize', id, cols, rows);
  scrollback = (id: string, opts: { beforeSeq?: number; limit: number }) =>
    list(call<Line[] | null>('Scrollback', id, opts.beforeSeq ?? 0, opts.limit));
  consoleLines = (afterSeq: number) => list(call<Line[] | null>('ConsoleLines', afterSeq));
  ack = (id: string, seq: number) => call<void>('Ack', id, seq);
  listWorlds = () => list(call<WorldConfig[] | null>('ListWorlds'));
  saveWorld = (x: WorldConfig) => call<WorldConfig>('SaveWorld', x);
  deleteWorld = (id: string) => call<void>('DeleteWorld', id);
  setWorldPassword = (id: string, pw: string) => call<void>('SetWorldPassword', id, pw);
  getSettings = () => call<Settings>('GetSettings');
  saveSettings = (s: Settings) => call<void>('SaveSettings', s);
  // ---- emoji and speech to text (app_speech.go, docs/design/18)
  emojiTable = () => call<string>('EmojiTable');
  panelPlace = (session: string, window: string, op: string, arg: string) =>
    call<void>('PanelPlace', session, window, op, arg);
  panelDrag = (session: string, window: string, zone: string, dx: number, dy: number) =>
    call<void>('PanelDrag', session, window, zone, dx, dy);
  acceptPanels = (session: string, owner: string, always: boolean) =>
    call<void>('AcceptPanels', session, owner, always);
  panelPopOut = (session: string, window: string, title: string) =>
    call<void>('PanelPopOut', session, window, title);
  panelsPopped = () => call<PoppedPanel[] | null>('PanelsPopped').then((r) => r ?? []);
  panelClose = (session: string, window: string) => call<void>('PanelClose', session, window);
  panelHide = (session: string, window: string, hidden: boolean) => call<void>('PanelHide', session, window, hidden);
  // GMCP+ (app_gplus.go)
  gplusState = (session: string) => call<GplusView>('GplusState', session);
  gplusActivate = (session: string, e: GpEvent) => call<void>('GplusActivate', session, e);
  gplusKey = (session: string, letter: string) => call<boolean>('GplusKey', session, letter);
  gplusCatalogue = (session: string) =>
    call<GplusWidgetInfo[] | null>('GplusCatalogue', session).then((r) => r ?? []);
  gplusArrange = (session: string, op: GplusOp) => call<void>('GplusArrange', session, op);
  gplusWindow = (reducedMotion: boolean) => call<void>('GplusWindow', reducedMotion);
  developerMode = () => call<DeveloperInfo>('DeveloperMode');
  setDeveloperMode = (world: string, on: boolean) => call<void>('SetDeveloperMode', world, on);
  windowList = () => call<WindowEntry[] | null>('WindowList').then((r) => r ?? []);
  raiseWindow = (id: string) => call<void>('RaiseWindow', id);
  cycleWindow = (dir: number) => call<void>('CycleWindow', dir);
  hintSettings = () =>
    call<HintSettings>('HintSettings').then((h) => ({
      mode: h?.mode ?? 'auto',
      categories: h?.categories ?? {},
    }));
  setHintSettings = (hs: HintSettings) => call<void>('SetHintSettings', hs);
  emojiSuggest = (prefix: string, recent: string[], max: number) =>
    call<{ char: string; code: string }[] | null>('EmojiSuggest', prefix, recent, max).then((r) => r ?? []);
  speechInfo = () =>
    call<SpeechStatus | null>('SpeechInfo').then((i): SpeechStatus => ({
      available: !!i?.available,
      compiled: !!i?.compiled,
      backend: i?.backend ?? '',
      onDevice: !!i?.onDevice,
      why: i?.why ?? '',
      state: i?.state ?? 'uninitialized',
      owner: i?.owner ?? '',
      consent: !!i?.consent,
    }));
  speechStart = (id: string, route: SpeechRoute, mode: 'ptt' | 'continuous') =>
    call<void>('SpeechStart', sid(id), route, mode);
  speechStop = (id: string) => call<void>('SpeechStop', sid(id));
  speechCancel = (id: string) => call<void>('SpeechCancel', sid(id));
  speechConsent = (allow: boolean) => call<void>('SpeechConsent', allow);
  addonCommands = (id: string) => list(call<AddonCommand[] | null>('AddonCommands', sid(id)));
  runAddonCommand = (id: string, cmd: number) => call<void>('RunAddonCommand', sid(id), cmd);
  removeAddonCommand = (id: string, cmd: number) => call<boolean>('RemoveAddonCommand', sid(id), cmd);
  menuModel = () => call<MenuModel>('MenuModel').then((m) => ({ ...m, focus: m?.focus ?? '' }));
  runMenuItem = (world: string, id: number) => call<void>('RunMenuItem', sid(world), id);
  removeMenuItem = (world: string, id: number) => call<boolean>('RemoveMenuItem', sid(world), id);
  removePackageMenuItems = (world: string, pkg: string) =>
    call<number>('RemovePackageMenuItems', sid(world), pkg);
  pendingPermissions = () => list(call<PermQuestion[] | null>('PendingPermissions'));
  answerPermission = (id: number, answer: PermAnswer) => call<void>('AnswerPermission', id, answer);
  trustCertificate = (world: string, worldId: string, mode: 'pin' | 'insecure') =>
    call<string>('TrustCertificate', world, worldId, mode);
  worldPin = (worldId: string) => call<WorldPin | null>('WorldPin', worldId);
  forgetWorldPin = (worldId: string) => call<void>('ForgetWorldPin', worldId);
  worldFile = () => call<WorldFileInfo>('WorldFile');
  worldTypes = () => call<WorldTypes>('WorldTypes');
  renameSession = (id: string, name: string) => call<void>('RenameSession', id, name);
  saveWorldToWorldFile = (worldId: string, oldName: string) =>
    call<string>('SaveWorldToWorldFile', worldId, oldName);
  grants = () => list(call<GrantInfo[] | null>('Grants'));
  revokeGrant = (g: GrantInfo) => call<void>('RevokeGrant', g);
  // Preferences > Scripting and Extensions (app_scripting.go)
  libraries = () => list(call<LibEntry[] | null>('Libraries'));
  setLibDecision = (id: string, decision: string) => call<void>('SetLibDecision', id, decision);
  setLibAutoUpdate = (id: string, v: string) => call<void>('SetLibAutoUpdate', id, v);
  checkLibraryUpdates = () => list(call<LibEntry[] | null>('CheckLibraryUpdates'));
  updateLibraries = () => list(call<string[] | null>('UpdateLibraries'));
  libFolder = () => call<string>('LibFolder');
  scriptLog = () => list(call<ScriptLogEntry[] | null>('ScriptLog'));
  clearScriptLog = () => call<void>('ClearScriptLog');
  extensions = (worldId: string) =>
    list(call<ExtView[] | null>('Extensions', worldId)).then((xs) =>
      xs.map((x) => ({ ...x, grants: x.grants ?? [], permissions: x.permissions ?? [] })),
    );
  setExtension = (worldId: string, id: string, state: 'on' | 'off' | 'default') =>
    call<void>('SetExtension', worldId, id, state);
  reloadExtension = (worldId: string, id: string) => call<void>('ReloadExtension', worldId, id);
  setExtensionDev = (id: string, dir: string) => call<void>('SetExtensionDev', id, dir);
  recordHistory = (id: string, text: string) => call<void>('RecordHistory', sid(id), text);
  history = (id: string, q: string, opts: HistoryQueryOpts) =>
    call<HistoryPage | null>('History', sid(id), q, opts).then((p) => ({
      entries: p?.entries ?? [],
      total: p?.total ?? 0,
    }));
  sendGmcp = (id: string, pkg: string, json: string) => call<void>('SendGmcp', id, pkg, json);
  tfKeyBindings = () => list(call<string[] | null>('TfKeyBindings'));
  tfKey = (id: string, seq: string, text: string, cursor: number) =>
    call<TFKeyResult>('TfKey', sid(id), seq, text, cursor);
  model = (..._a: unknown[]) =>
    call<ModelState | null>('Model').then((m) => ({
      snapshot: { trees: m?.snapshot?.trees ?? [] },
      layouts: m?.layouts ?? [],
    }));
  activate = (id: string, a: Activation) => call<void>('Activate', id, a);
  cmcpShow = (id: string, screen: string) => call<void>('CmcpShow', id, screen);
  appVersion = () => call<string>('AppVersion');
  buildInfo = () => call<{ commit: string; time: string }>('BuildInfo');
  quit = () => call<void>('Quit');
  copyText = (text: string) => call<void>('CopyText', text);
  requestAttention = (on: boolean) => call<void>('RequestAttention', on);
  setBadge = (n: number) => call<void>('SetBadge', n);
  notify = (title: string, body: string, session: string) => call<void>('Notify', title, body, session);
  diagnostics = () => call<DiagReport>('Diagnostics');
  // Tools > Report a Bug (bugreport.go)
  bugReportInfo = () => call<BugReportInfo>('BugReportInfo');
  bugReportExtras = () => call<BugReportExtras>('BugReportExtras');
  captureWindow = () => call<string>('CaptureWindow');
  saveBugReport = (files: BugReportFile[], reveal: boolean) => call<string>('SaveBugReport', files, reveal);
  // the OS file manager and folder dialog (app_files.go, app_dlog.go)
  openFolder = (path: string) => call<void>('OpenFolder', path);
  pickFolder = (title: string, start: string) => call<string>('PickFolder', title, start);
  diagReveal = (path: string) => call<void>('DiagLogReveal', path);

  // ---- asked for at start-up: harmless empty answers
  cmcpState = (..._a: unknown[]): Promise<CmcpUI | null> => Promise.resolve(null);
  // remote attach (app_attach.go): the engines this window is a head of
  connectSettings = () => call<ConnectSettings>('ConnectSettings');
  setConnectVia = (via: string) => call<void>('SetConnectVia', via);
  listSquatters = () =>
    list(call<SquatterConfig[] | null>('ListSquatters')).catch(() => [] as SquatterConfig[]);
  nudgeSquatters = () => call<number>('NudgeSquatters').catch(() => 0);
  pairSquatter = (
    host: string,
    port: number,
    name: string,
    pairCode: string,
    kind?: SquatterKind | 'gtf',
    replace?: string,
  ) =>
    call<{ id: string; fingerprint: string }>(
      'PairSquatter',
      host,
      port,
      name,
      pairCode,
      kind ?? 'wpmu',
      replace ?? '',
    );
  // a relay's worlds (app_relayworlds.go)
  relayWorlds = (relay: string) => call<RelayBook>('RelayWorlds', relay);
  putRelayWorld = (relay: string, req: RelayWorldPut) => call<RelayWorldChange>('PutRelayWorld', relay, req);
  renameRelayWorld = (
    relay: string,
    req: { name: string; newName: string; baseRev: number; save?: boolean },
  ) => call<RelayWorldChange>('RenameRelayWorld', relay, req);
  deleteRelayWorld = (relay: string, req: { name: string; baseRev: number; save?: boolean }) =>
    call<void>('DeleteRelayWorld', relay, req);
  openRelayWorld = (relay: string, name: string) => call<SessionInfo>('OpenRelayWorld', relay, name);
  confirmSquatter = (id: string, accept: boolean) => call<void>('ConfirmSquatter', id, accept);
  removeSquatter = (id: string) => call<void>('RemoveSquatter', id);
  reconnectSquatter = (id: string) => call<void>('ReconnectSquatter', id);
  suspend = () => call<number>('Suspend');
  resume = () => call<void>('Resume');
  listLayouts = () => list(call<LayoutInfo[] | null>('ListLayouts')).catch(() => [] as LayoutInfo[]);
  layoutStarters = () =>
    list(call<LayoutStarter[] | null>('LayoutStarters')).catch(() => [] as LayoutStarter[]);
  listThemes = () => list(call<ThemeFile[] | null>('ListThemes')).catch(() => [] as ThemeFile[]);
  soundMuteState = (..._a: unknown[]): Promise<'' | 'global' | 'world'> => Promise.resolve('');
  gfxSnapshot = (..._a: unknown[]): Promise<GfxOp[]> => Promise.resolve([]);
  luaVars = (..._a: unknown[]): Promise<Record<string, unknown>> => Promise.resolve({});
  setLayoutLua = (..._a: unknown[]): Promise<void> => Promise.resolve();
  // the diagnostics log (app_dlog.go)
  diagInfo = () => call<DiagInfo>('DiagInfo').catch(() => NO_DIAG);
  diagLog = (layer: string, session: string, text: string) =>
    call<void>('DiagLog', layer, session, text).catch(() => undefined);
  diagStatus = () =>
    call<DiagStatus>('DiagStatus').then((s) => ({ ...s, log: { ...s.log, sessions: s.log.sessions ?? [] } }));
  diagSetEnabled = (on: boolean) => call<void>('DiagSetEnabled', on);
  diagSetLevel = (level: DiagLevel) => call<void>('DiagSetLevel', level);
  diagClear = () => call<void>('DiagClear');
  diagView = (n: number, filter: string) => list(call<string[] | null>('DiagView', n, filter));
  diagSnapshot = () => call<void>('DiagSnapshot');
  diagSummary = () => list(call<string[] | null>('DiagSummary'));
  diagBuildZip = (o: DiagZipOptions, saveAs: boolean) =>
    call<DiagZipResult | null>('DiagBuildZip', o, saveAs);
  diagDeleteZip = (path: string) => call<void>('DiagDeleteZip', path);
  diagOpenUrl = (url: string) => call<void>('DiagOpenURL', url);
  clientLog = (..._a: unknown[]): Promise<void> => Promise.resolve();
  cmcpReducedMotion = (..._a: unknown[]): Promise<void> => Promise.resolve();
  cmcpViewport = (..._a: unknown[]): Promise<void> => Promise.resolve();
  audioSelfTestDir = (..._a: unknown[]): Promise<string> => Promise.resolve('');
  audioSelfTestLive = (..._a: unknown[]): Promise<string> => Promise.resolve('');
  search = (..._a: unknown[]): Promise<SearchHit[]> => Promise.resolve([]);

  // ---- not yet (phase 2 and later): rejected
  setControl = (..._a: unknown[]) => notYet<void>();
  controlPreset = (..._a: unknown[]) => notYet<void>();
  setSquatterAutomation = (..._a: unknown[]) => notYet<void>();
  listTFWorlds = (..._a: unknown[]) => notYet<TFWorld[]>();
  putTFWorld = (..._a: unknown[]) => notYet<void>();
  deleteTFWorld = (..._a: unknown[]) => notYet<void>();
  renameTFWorld = (..._a: unknown[]) => notYet<void>();
  renameTFSession = (..._a: unknown[]) => notYet<void>();
  connectTFWorld = (..._a: unknown[]) => notYet<SessionInfo>();
  tfExec = (..._a: unknown[]) => notYet<TFExecResult>();
  putTFScript = (..._a: unknown[]) => notYet<TFScriptResult>();
  listTFScripts = (..._a: unknown[]) => notYet<TFScript[]>();
  deleteTFScript = (..._a: unknown[]) => notYet<void>();
  cmcpEvent = (..._a: unknown[]) => notYet<CmcpEventResult>();
  cmcpPaneEvent = (..._a: unknown[]) => notYet<CmcpEventResult>();
  cmcpCommand = (..._a: unknown[]) => notYet<{ id: number; echo: string }>();
  cmcpAcquire = (..._a: unknown[]) => notYet<void>();
  cmcpRelease = (..._a: unknown[]) => notYet<void>();
  cmcpSetUi = (..._a: unknown[]) => notYet<void>();
  cmcpViewEvent = (..._a: unknown[]) => notYet<string>();
  cmcpShowScreen = (..._a: unknown[]) => notYet<void>();
  cmcpCycleScreen = (..._a: unknown[]) => notYet<string>();
  cmcpPinScreen = (..._a: unknown[]) => notYet<void>();
  cmcpClose = (..._a: unknown[]) => notYet<void>();
  cmcpThemeDoc = (..._a: unknown[]) => notYet<Record<string, unknown>>();
  cmcpPackConsent = (..._a: unknown[]) => notYet<void>();
  cmcpSprite = (..._a: unknown[]) => notYet<string>();
  setWorldSoundMuted = (..._a: unknown[]) => notYet<void>();
  gfxEvent = (..._a: unknown[]) => notYet<void>();
  sendMsdp = (..._a: unknown[]) => notYet<void>();
  getSessionData = (..._a: unknown[]) => notYet<SessionData>();
  setGameType = (id: string, gameType: string) => call<void>('SetGameType', sid(id), gameType);
  loadLayout = (id: string) => call<LayoutBundle>('LoadLayout', id);
  allowLayout = (id: string, hash: string, allow: boolean) => call<void>('AllowLayout', id, hash, allow);
  readLayout = (id: string) => call<string>('ReadLayout', id);
  saveLayout = (id: string, source: string) => call<LayoutInfo>('SaveLayout', id, source);
  deleteLayout = (id: string) => call<void>('DeleteLayout', id);
  layoutsDir = () => call<string>('LayoutsDir');
  setLuaVar = (..._a: unknown[]) => notYet<void>();
  themesDir = () => call<string>('ThemesDir');
  saveTheme = (id: string, json: string) => call<void>('SaveTheme', id, json);
  deleteTheme = (id: string) => call<void>('DeleteTheme', id);
  setSessionWorld = (id: string, worldId: string) => call<void>('SetSessionWorld', sid(id), worldId);
  saveTextFile = (..._a: unknown[]) => notYet<string>();
  deleteHistory = (id: string, entry: number) => call<void>('DeleteHistory', sid(id), entry);
  clearHistory = (id: string) => call<void>('ClearHistory', sid(id));
  pickFile = (..._a: unknown[]) => notYet<string>();
  readTextFile = (..._a: unknown[]) => notYet<FileResult>();
  scriptFolders = (..._a: unknown[]) => notYet<ScriptFolders>();

  // ---- the object editor: the object-editor extension replaces it (never rejects: check `ok`)
  editFetchObject = (_id: string, dbref: string) =>
    editUnavailable<EditObjectResult>({
      dbref,
      name: '',
      type: '',
      owner: '',
      flags: '',
      location: '',
      attrs: [],
    });
  editFetchAttr = (_id: string, dbref: string, attr: string) =>
    editUnavailable<EditAttrResult>({ dbref, name: attr, exists: false, value: '', editable: '' });
  editSaveAttr = (..._a: unknown[]) => editUnavailable<EditResult>({});
  editResolve = (..._a: unknown[]) => editUnavailable<EditResolveResult>({ dbref: '', name: '' });
  editControls = (..._a: unknown[]) => editUnavailable<EditControlsResult>({ controls: 'unknown' });
  editAttrInfo = (..._a: unknown[]) =>
    editUnavailable<EditAttrInfoResult>({
      known: false,
      flags: '',
      flagNames: '',
      owner: '',
      writable: 'unknown',
    });
  editDetails = (_id: string, dbref: string) => noDetails(dbref);
  editListFlags = (..._a: unknown[]) => editUnavailable<EditCatalogResult>({ known: false, items: [] });
  editListPowers = (..._a: unknown[]) => editUnavailable<EditCatalogResult>({ known: false, items: [] });
  editSetFlag = (_id: string, dbref: string) => noDetails(dbref);
  editSetPower = (_id: string, dbref: string) => noDetails(dbref);
  editSetAttrFlag = (..._a: unknown[]) =>
    editUnavailable<EditAttrFlagResult>({ reply: '', known: false, flags: '', flagNames: '' });
  editRename = (_id: string, dbref: string) => noDetails(dbref);
  editChown = (_id: string, dbref: string) => noDetails(dbref);
  editSetParent = (_id: string, dbref: string) => noDetails(dbref);
  editSetZone = (_id: string, dbref: string) => noDetails(dbref);
  editSetLock = (_id: string, dbref: string) => noDetails(dbref);
  editSetHome = (_id: string, dbref: string) => noDetails(dbref);
  editSetDestination = (_id: string, dbref: string) => noDetails(dbref);
  editMove = (_id: string, dbref: string) => noDetails(dbref);
  editSetLockFlag = (_id: string, dbref: string) => noDetails(dbref);
  editTestLock = (..._a: unknown[]) => editUnavailable<EditTestLockResult>({ result: 'unknown', raw: '' });
  editSetAttrLock = (..._a: unknown[]) =>
    editUnavailable<EditAttrLockResult>({ locked: 'unknown', reply: '' });
  editAttrChown = (..._a: unknown[]) => editUnavailable<EditAttrOwnerResult>({ owner: '', reply: '' });
  editRenameAttr = (..._a: unknown[]) => editUnavailable<EditReplyResult>({ reply: '' });
  editDeleteAttr = (..._a: unknown[]) => editUnavailable<EditReplyResult>({ reply: '' });
  editSetWarnings = (_id: string, dbref: string) => noDetails(dbref);
  editWCheck = (..._a: unknown[]) => editUnavailable<EditLinesResult>({ lines: [] });
  editExamine = (..._a: unknown[]) => editUnavailable<EditExamineResult>({ lines: [] });
  editSearchRooms = (..._a: unknown[]) =>
    editUnavailable<EditSearchResult>({ items: [], restricted: false, truncated: false });
  editNearby = (..._a: unknown[]) =>
    editUnavailable<EditNearbyResult>({
      room: { dbref: '', name: '', type: '', owner: '' },
      desc: '',
      exits: [],
      contents: [],
    });

  /**
   * Engine events. The Go side sends output as "lines" batches: a line of a world becomes a 'line'
   * event, one with no world (session "") a 'console' event. Every other event keeps its name.
   */
  on<E extends EngineEventName>(event: E, cb: (payload: EngineEvents[E]) => void): () => void {
    const rt = w().runtime;
    if (!rt) return () => undefined;
    if (LINE_EVENTS.has(event)) {
      const consoleSide = event === 'console';
      return rt.EventsOn('lines', (...data: unknown[]) => {
        for (const l of (data[0] as Line[] | null) ?? []) {
          if ((l.session === '') === consoleSide) cb(l as EngineEvents[E]);
        }
      });
    }
    return rt.EventsOn(event, (...data: unknown[]) => cb(data[0] as EngineEvents[E]));
  }
}
