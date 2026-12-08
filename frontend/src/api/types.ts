// Mirrors docs/UI-CONTRACT.md and pkg/proto. Keep 1:1.

export type Color = number | string; // 0-15 theme ANSI, 16-255 xterm palette, "#rrggbb" truecolor

export interface Span {
  s: string;
  fg?: Color;
  bg?: Color;
  b?: true;
  dim?: true;
  i?: true;
  u?: true;
  st?: true;
  blink?: true;
  rev?: true;
  /** A URL, or for MXP/Pueblo links that send or prompt, the text (linkKind says which). */
  link?: string;
  linkKind?: 'url' | 'send' | 'prompt' | 'mudlet';
  /** The link's hint (tooltip). */
  hint?: string;
}

export type LineKind = 'game' | 'echo' | 'system';

export interface Line {
  session: string;
  seq: number;
  ts: number;
  kind: LineKind;
  spans: Span[];
  prompt?: true;
}

export type SessionState = 'connecting' | 'connected' | 'ended';

export type SessionLink = 'attached' | 'detached' | 'unreachable';

export interface SessionInfo {
  id: string;
  name: string;
  host: string;
  port: number;
  tls: boolean;
  state: SessionState;
  startedAt: number;
  firstSeq: number;
  lastSeq: number;
  unread: number;
  attached: number;
  remoteEcho: boolean;
  via: 'direct' | string;
  /** A relay's session: the name of the relay that holds it. */
  viaName?: string;
  /** Squatter sessions only: attached (live), detached (suspended / closed on purpose) or unreachable (connection lost). */
  link?: SessionLink;
  /** Id of the world this session was opened from (absent for quick connects). */
  worldId?: string;
  endedAt?: number;
  endReason?: string;
  endDetail?: string;
  lastText?: string;
  /** The world runs Mudlet mode now (its Lua has Mudlet's layer: keys, links, windows). */
  mudlet?: boolean;
  /** Kind of game ("pennmush", "cobramush", "tinymux", "evennia", "circlemud", ... "other"); absent until known. */
  gameType?: string;
  /** Module family of the game: "mush" for the MU* family; absent when unknown or not a MU*. */
  gameFamily?: string;
  /** The game type's name for menus ("CobraMUSH"). */
  gameTypeName?: string;
  /** How sure the client is, 0..1 (1 for the world's or the player's choice). */
  gameTypeConfidence?: number;
  /** What decided it ("MSSP CODEBASE=PennMUSH 1.8.8p0"). */
  gameTypeSignal?: string;
  /** What detection found, also while a choice is in force. */
  gameTypeDetected?: string;
  /** The settings the connection was opened with. */
  encoding?: string;
  tlsVerify?: string;
  /** world or user: a choice; mssp, gmcp, probe, banner or hint: detection (engine session.Detector). */
  gameTypeSource?: GameTypeSource;
  /** TinyFugue squatter sessions only: who may type and who runs triggers. */
  tf?: TFInfo;
  /** The connection's text is UTF-8 (the effective charset: CHARSET negotiation, else the world's encoding); absent = true. */
  utf8?: boolean;
  /** The effective charset's name ("UTF-8", "ISO-8859-1"...). */
  charset?: string;
}

/** Where a session's game type came from: the world's or the player's choice, or a detection signal. */
export type GameTypeSource = 'world' | 'user' | 'mssp' | 'gmcp' | 'probe' | 'banner' | 'hint';

/** Is the game type a choice (the world's or the player's) rather than detected? */
export const isGameTypeChoice = (s: GameTypeSource | undefined): boolean => s === 'world' || s === 'user';

/** A world's pinned TLS certificate (App.WorldPin). */
export interface WorldPin {
  fingerprint: string;
  host?: string;
  port?: string;
  /** when it was pinned, ms since the epoch */
  added?: number;
}

/** TinyFugue's world file, the one a bare /saveworld writes (App.WorldFile). */
export interface WorldFileInfo {
  /** its path; '' when WORLDFILE is not defined */
  path: string;
  /** its file name, for the "Save to" box */
  name: string;
  /** it is the world list's own worlds.tf, which every save writes already: nothing more to offer */
  shared: boolean;
  /** /restrict file forbids writing it */
  restricted?: boolean;
}

/** Who may type into a TinyFugue session. */
export type TFInput = 'tf' | 'remote' | 'both';
/** Who runs triggers/macros for a TinyFugue session. */
export type TFAutomation = 'tf' | 'client';
export type TFPreset = 'viewer' | 'copilot' | 'takeover' | 'full';

/** Control state of one TinyFugue connection (engine proto.TFInfo). */
export interface TFInfo {
  /** TinyFugue's own name for the world this connection belongs to. */
  world: string;
  /** TinyFugue's keyboard is currently on this connection. */
  fg: boolean;
  input: TFInput;
  automation: TFAutomation;
  /** Device id holding automation (when automation is "client"). */
  controllerDevice?: string;
}

export interface WorldLogin {
  template: string;
  charName?: string;
  hasPassword: boolean;
  delayMs?: number;
}

/** A TinyFugue world type (/addworld -T) that tf-lib knows. */
export interface WorldTypeInfo {
  type: string;
  label: string;
  summary: string;
}

export interface WorldTypes {
  types: WorldTypeInfo[];
  /** game type or family -> the type a new world starts with ('' none) */
  byGameType: Record<string, string>;
}

export interface WorldConfig {
  /** this world's sound is muted (the speaker button, the tab menu); the global soundMuted setting mutes every world */
  soundMuted?: boolean;
  id: string;
  name: string;
  group?: string;
  /**
   * A shortcut to a world defined on a relay (the World manager's relay groups): `via` is the relay and this
   * names its world there; connecting opens that world on the relay. A rename there renames it here.
   */
  relayWorld?: string;
  host: string;
  port: number;
  /** TinyFugue's world type (/addworld -T: tiny, tiny.mush, lp, diku, telnet...; '' or absent: none). */
  type?: string;
  tls: boolean;
  tlsVerify: 'strict' | 'pin' | 'insecure';
  encoding: 'utf-8' | 'latin1';
  via: 'direct' | string;
  notes?: string;
  login?: WorldLogin;
  autoConnect?: boolean;
  macrosFile?: string;
  /** The layout this world uses (id of a built-in or user layout; empty = the default). */
  layout?: string;
  /** Overrides game-type detection ("" = detect). */
  gameType?: string;
  /** Local echo for this world: '' follows the setting, 'on' or 'off'. */
  localEcho?: '' | 'on' | 'off';
  /** The one CMCP version this world declares: empty = the default (2), '1' for an older game. */
  cmcp?: '' | '1' | '2';
  /** A local development game: its definition, packs and sounds may come over plain http from its own loopback origin. */
  devHttp?: boolean;
  /** This world's script limits; a field left out inherits the global value (Preferences > Scripting > Script limits). */
  scriptLimits?: ScriptLimits;
  /** MXP and Pueblo for this world: '' follows the global setting. */
  mxp?: ProtocolMode | '';
  pueblo?: ProtocolMode | '';
  /** Lua and JavaScript in this world: '' follows the global switch, 'on' or 'off' (TF is always on). */
  lua?: '' | 'on' | 'off';
  js?: '' | 'on' | 'off';
  /** This world's Lua dialect (wpmu's lua_mode): '' or 'native', or 'mudlet'. */
  luaMode?: '' | 'native' | 'mudlet';
  /** lua_force_mudlet (waypointmu 16 2.7): modules, comma separated, or 'all', that use Mudlet's own; '' follows %lua_force_mudlet. */
  luaForceMudlet?: string;
  /** What a package this game offers (Client.GUI) does: '' follows the global setting. */
  mudletPush?: MudletPush | '';
  /** What a game's new panel does (waypointmu docs/design/19 §5.3): allow, ask or deny; '' follows the global setting. */
  uiPlace?: UIPlace | '';
  /** Who may add addon commands in this world, by scope; a scope left out follows the global setting. */
  addonCommands?: AddonCommandPolicy;
  /** Emoji shortcodes and the picker in this world: '' follows the global setting (docs/design/18 A6). */
  emoji?: '' | 'on' | 'off';
  /** Typed emoticons in this world: '' follows the global setting. */
  emojiType?: '' | 'on' | 'off';
}

/** MXP and Pueblo: auto (the game turns it on), on or off. */
export type ProtocolMode = 'auto' | 'on' | 'off';

/**
 * The limits that stop a runaway Lua or JavaScript package (Go core.ScriptLimits, docs/design/06
 * "Limits"). Durations are text like "100ms" or "5s" (a plain number is milliseconds), sizes text
 * like "64M"; a field left out is the default (globally) or the global value (in a world).
 */
export interface ScriptLimits {
  script_soft_deadline?: string;
  script_deadline?: string;
  script_alias_deadline?: string;
  script_load_deadline?: string;
  script_memory?: string;
  script_memory_ext?: string;
  lua_max_instructions?: number;
  script_send_rate?: number;
  script_breach_max?: number;
  script_breach_window?: string;
  mudlet_max_windows?: number;
  mudlet_max_nodes?: number;
  mudlet_ui_rate?: number;
  /** Mudlet Lua's debug reflection functions (debug.getupvalue, setupvalue...): "on" or "off". */
  lua_debug_reflection?: 'on' | 'off';
  /** Scripts paused at once in a world (wait, wpmu.sleep). */
  script_max_waits?: number;
  /** Scripts of one package paused at once in a world. */
  script_max_waits_package?: number;
  /** How long one run of a script may pause in all. */
  script_max_wait_time?: string;
}

/** The engine asks the player for a permission (Wails event `perm-ask`, docs/design/06 "How a grant is asked"). */
export interface PermQuestion {
  id: number;
  world: string;
  /** the package or extension id */
  subject: string;
  kind: 'package' | 'extension';
  /** its signer key or hash; '' = unsigned */
  signer: string;
  cap: string;
  why: string;
  /** what the capability lets it do, in the engine's words (perm.Wording) */
  wording?: string;
  /** offer "Allow in every world": a package you installed, active in several worlds */
  everyWorld?: boolean;
}

/**
 * A TLS certificate the client refused (Wails event `tls-refused`): the world's policy is strict (verify) and the
 * certificate did not verify, or the world is pinned and the server sent a different certificate.
 */
export interface TlsQuestion {
  session: string;
  /** the saved world ('' for a quick connect) */
  worldId?: string;
  world: string;
  host: string;
  port: string;
  reason: 'untrusted' | 'changed' | 'none';
  /** SHA-256 of the certificate the server sent, AA:BB:... */
  fingerprint: string;
  /** the pinned fingerprint (reason changed) */
  pinned?: string;
  subject?: string;
  why?: string;
}

/** A remembered permission grant (Preferences > Security > Granted permissions). */
export interface GrantInfo {
  world: string;
  subject: string;
  signer: string;
  cap: string;
  since: string;
}

export type PermAnswer = 'once' | 'always' | 'everyworld' | 'deny';

/** Where new worlds open (a relay group's "Open new worlds on" in the World manager; state.json, section gui). */
export interface ConnectSettings {
  /** "" for this computer, else a relay's id. */
  via: string;
  /** The relay the last relay connection went through (its id). */
  lastRelay?: string;
}

export interface SquatterConfig {
  id: string;
  name: string;
  host: string;
  port: number;
  fingerprint?: string;
  paired: boolean;
  /** "squatterd" (default, absent in old records) or "tf-squatterd" (a TinyFugue bridge). */
  kind?: SquatterKind;
  /** "gtf": a tf-squatterd that is GoTinyFugue's built-in squatter (own worlds, own triggers, no scripts upload). */
  flavor?: 'gtf';
  /** tf-squatterd: "tf" (TinyFugue runs the triggers) or "client" (this client does while connected). */
  automation?: TFAutomation;
  /** tf-squatterd: this device's role, TinyFugue's instance id and offered features. */
  role?: 'viewer' | 'operator' | 'admin';
  instance?: string;
  features?: string[];
  /** Live connection state (absent in older engines / mock). */
  state?: SquatterState;
  /** fingerprint_mismatch | auth_failed | unreachable | rate_limited | connection_lost */
  problem?: string;
  message?: string;
  sessions?: number;
  /** Its sessions are detached by Suspend (they keep running there). */
  suspended?: boolean;
}

/**
 * A world defined on a relay (waypointmu docs/design/27): TinyFugue's record without the password (`passSet`
 * says whether one is stored there), its group and game type (world settings there), and the relay's session
 * id while the relay holds it connected. `rev` is the record's revision: an edit names the one it is based on.
 */
export interface RelayWorld {
  name: string;
  host: string;
  /** As TinyFugue keeps it: a number or a service name. */
  port: string;
  type?: string;
  char?: string;
  passSet: boolean;
  tls?: boolean;
  echo?: boolean;
  charset?: string;
  temp?: boolean;
  rev?: number;
  group?: string;
  gameType?: string;
  session?: string;
}

/** A relay's worlds as its group in the World manager shows them, live (the `relay-worlds` event). */
export interface RelayBook {
  relay: string;
  worlds: RelayWorld[];
  /** The relay's groups, empty ones included. */
  groups: string[];
  rev: number;
  /** This device's link role there: only admin edits the relay's worlds. */
  role?: 'viewer' | 'operator' | 'admin';
  /** Why the worlds are not shown (the relay is not connected, or too old). */
  error?: string;
}

/** An edit of a relay's world: add (baseRev 0) or change; the password is write-only. */
export interface RelayWorldPut {
  world: RelayWorld;
  baseRev: number;
  password?: string;
  clearPassword?: boolean;
  /** Also write the relay's world file (it does anyway when it saves world edits). */
  save?: boolean;
}

/** One change to a relay's worlds (put, delete, rename). */
export interface RelayWorldChange {
  op: 'put' | 'delete' | 'rename';
  name: string;
  oldName?: string;
  world?: RelayWorld;
  created?: boolean;
  rev: number;
  author?: string;
}

/** "wpmu" is a wpmu engine (usually `wpmu --headless`) this window attaches to as a head. */
export type SquatterKind = 'wpmu' | 'squatterd' | 'tf-squatterd';

export type SquatterState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'unreachable' | 'refused';

/** One entry of the "While you were away" summary. */
export interface AwayItem {
  session: string;
  name: string;
  squatter: string;
  unread: number;
  ended: boolean;
  endReason?: string;
  endedAt?: number;
  lastText?: string;
}

export interface Settings {
  theme: string;
  /** GMCP+ screens (Tools > Layout Settings): the default view of a place not chosen for. */
  gplusView?: '' | 'immersive' | 'widgets';
  /** The input line's (and editor's) height of each world, in pixels. */
  inputHeights?: Record<string, number>;
  gplusNoOffers?: boolean;
  gplusTextSize?: '' | 'compact' | 'balanced' | 'large';
  gplusTextSide?: '' | 'auto' | 'left' | 'right' | 'stacked';
  gplusTextCols?: number;
  gplusLogKey?: string;
  gplusOffKey?: string;
  /** The default layout (id); a world may choose its own. Empty = classic. */
  layout?: string;
  fontFamily: string;
  fontSize: number;
  scrollbackLines: number;
  timestamps: boolean;
  boldAsBright: boolean;
  minContrast: number;
  linkify: boolean;
  notifications: boolean;
  /** Light the taskbar button (the Dock icon on a Mac) when new text arrives while the window is in the background. */
  taskbarFlash: boolean;
  /** Show the number of unread lines on the taskbar button (Windows) or the Dock icon (Mac). */
  iconBadge: boolean;
  screenReader: boolean;
  pauseOnScroll: boolean;
  defaultEncoding: 'utf-8' | 'latin1';
  truecolor: true;
  /** Height in px of the single-line input area; 0 = automatic (one line, grows to 8). */
  inputHeight: number;
  /** Height in px of the editor-mode area. */
  editorHeight: number;
  /** Editor mode: lines starting with whitespace continue the previous line. */
  softcodeJoin: boolean;
  /** Editor mode: drop blank lines and `@@` comment-only lines. */
  stripBlankLines: boolean;
  /** Editor mode: pause between the lines of a block (ms; 0 = send at once). */
  sendLineDelayMs: number;
  /** History entries kept per world. */
  historyMax: number;
  /** The user's scripts folder ('' = the app-data folder): a relative /load, /log, /save starts here. Applies at the next start. */
  /** The folder user themes live in; empty = the default themes folder in the app-data folder. Applies at once. */
  themesDir?: string;
  scriptsDir?: string;
  /** Extra library folders /load and /require search before the shipped library, so they override it. Applies at the next start. */
  libDirs?: string[];
  /** Editor mode: ask before sending a buffer with bracket problems. */
  warnUnbalanced: boolean;
  /** Bring a lost link to a squatter back by itself (laptop sleep, network drop). */
  autoReconnectSquatters: boolean;
  /** TinyFugue squatters: show lines TinyFugue's /gag hid (they are marked, not removed). */
  showGagged: boolean;
  /** Show what you type in the output (off by default). A world can override it; /kecho (TinyFugue's kecho) changes it everywhere. */
  localEcho: boolean;
  /** Send TinyFugue (admin devices, squat_scripts on) a script that keeps WaypointMU's own queries off its screen. */
  tfHideQueries: boolean;
  /** CMCP: advertise it to games (off = text only). */
  cmcp: boolean;
  /** Console theme: tng soft klingon romulan tos ferengi ops. */
  consoleTheme: string;
  /** Follow the theme and sound era the ship or console suggests. */
  useShipTheme: boolean;
  /** Sound era override ("" = the game's). */
  soundEra: string;
  /** The player's local sound folder (never uploaded). */
  soundFolder: string;
  soundVolume: number;
  soundMuted: boolean;
  /** CMCP screens start switched off (the text has the whole area); Alt+S or the pane's button brings them back. */
  /** Draw a screen for ship rooms, the turbolift and away teams too (default off: only a console you man gets a screen). */
  cmcpRoomScreens: boolean;
  cmcpStartCollapsed: boolean;
  cmcpPackConsent: 'always' | 'ask' | 'never';
  cmcpAlertRecolour: 'theme' | 'full' | 'edge' | 'off';
  cmcpAlertPulse: 'theme' | 'on' | 'off';
  cmcpAlertAmbient: 'theme' | 'on' | 'off';
  cmcpHitShake: 'theme' | 'on' | 'off';
  cmcpTextLayout: 'auto' | 'left' | 'stacked';
  /** Console theme: follow the ship's suggested theme (default) or always use `consoleTheme`. */
  consoleThemeMode: 'ship' | 'fixed';
  /** Text view size: compact (the theme's own, ~20%, animated LOG toggle), balanced (45%, default), large (60%). */
  cmcpPortDefault: 'compact' | 'balanced' | 'large';
  /** Calm mode: eased motion 2.5 times slower. */
  cmcpCalm: boolean;
  soundCategoryVolumes?: Record<string, number>;
  /** Height in px of the text under a world's screens (the drag splitter); 0 = the default (45%). */
  screenTextHeight?: number;
  /** The window's title bar: system, themed or integrated; absent = the platform's default (integrated on macOS and
   * Windows, system on Linux). Read when the window is made: a change applies at the next start. */
  titleBar?: 'system' | 'themed' | 'integrated';
  /** The size the player dragged a resizable dialog to, by dialog title (px); absent = the dialog's own size. */
  dialogSizes?: Record<string, { w: number; h: number }>;
  /** Global script limits (empty or absent = the defaults); a world may override each one. */
  scriptLimits?: ScriptLimits;
  /** MXP and Pueblo: auto (default), on or off; a world may override them. */
  mxp?: ProtocolMode | '';
  pueblo?: ProtocolMode | '';
  /** The player said no to the first-run library download (asked again from Help). */
  libsDeclined?: boolean;
  /** Lua and JavaScript switched off in every world (a world may switch them back on); TF is always on. */
  luaOff?: boolean;
  jsOff?: boolean;
  /** Where Lua and JavaScript errors show (default output), and whether their stack traces are kept. */
  scriptErrors?: ScriptErrorsWhere;
  scriptStackTraces?: boolean;
  /** What a package a game offers (Client.GUI) does: never (default), ask or automatic. */
  mudletPush?: MudletPush | '';
  /** What a game's new panel does (waypointmu docs/design/19 §5.3): allow, ask or deny; '' follows the global setting. */
  uiPlace?: UIPlace | '';
  /** Who may add addon commands (toolbar buttons and menu items), by scope (waypointmu 06 "Addon commands"). */
  addonCommands?: AddonCommandPolicy;
  /** Emoji shortcodes, the popup and the picker in the input bar (docs/design/18 A3). */
  emoji: boolean;
  /** Typed emoticons (":)" and the space after it) become emoji (A5). */
  emojiType: boolean;
  /** Where spoken words go: into the input bar, or sent as a command (B7). */
  speechRoute: SpeechRoute;
  /** The talk key (keyName notation: "F8", "C-F9"); hold to talk, tap to toggle. */
  speechKey: string;
  /** The recognition language ("en-US"); empty = the system's. */
  speechLanguage: string;
  /** The user allowed the microphone (asked once). */
  speechConsent: boolean;
}

/** Where a spoken phrase goes: the input bar or sent as a command. */
export type SpeechRoute = 'input' | 'send';

/** What the engine can do for speech to text (App.SpeechInfo, speech.Availability plus the live state). */
export interface SpeechStatus {
  /** a backend is present and usable */
  available: boolean;
  /** this build has speech support (the wpmu_speech tag) */
  compiled: boolean;
  backend: string;
  /** recognition runs on this computer */
  onDevice: boolean;
  /** why it is not available */
  why: string;
  /** uninitialized, ready, starting, listening, processing, error */
  state: string;
  /** the session holding the microphone ("" = none, or the Home tab) */
  owner: string;
  /** the user's consent (speechConsent) */
  consent: boolean;
}

/** A speech event of the engine (B2), for the session holding the microphone. */
export interface SpeechEvent {
  kind: 'partial' | 'result' | 'state' | 'error' | 'handover' | 'consent';
  session: string;
  text?: string;
  state?: string;
  route?: string;
  /** a phrase of the user's own capture (the mic button, the hotkey, /speech) */
  user?: boolean;
}

/** Result of `readTextFile` (the /upload command). Failures are reported inside the result. */
/** The folders TinyFugue files live in (see docs/LIB.md "Where files go"). */
export interface ScriptFolders {
  scripts: string;
  appData: string;
  lib: string;
  tfLib: string;
  home: string;
}

export interface FileResult {
  ok: boolean;
  error?: string;
  path: string;
  name: string;
  /** bytes on disk */
  size: number;
  encoding: string;
  /** Decoded text, LF line endings, BOM removed. */
  text: string;
}

/** One remembered input. A multi-line editor block is ONE entry (text contains newlines). */
export interface HistoryEntry {
  id: number;
  /** unix milliseconds */
  ts: number;
  text: string;
}

export interface HistoryQueryOpts {
  regex?: boolean;
  caseSensitive?: boolean;
  limit?: number;
  offset?: number;
}

/** One library the first-run dialog offers (engine LibInfo). */
export interface LibInfo {
  id: string;
  version: string;
  size: number;
  licence: string;
  url: string;
}

/** What the library dialog shows (engine LibStatus). */
export interface LibStatus {
  missing: LibInfo[];
  absent: string[];
  /** "Not now" was chosen for cairn-tf (shared with wpmu in ~/.wpmu/state.json) */
  declined: boolean;
  /** cairn-tf, the start-up library, is missing: the window offers it at start; it offers the rest */
  cairn?: boolean;
  error?: string;
}

/**
 * A yes/no question from the start-up or a script (/lib offer, /wpask: waypointmu lang/tf/boot), shown
 * as a dialog (Wails event `wp-ask`). Closing the dialog answers no.
 */
export interface AskQuestion {
  id: number;
  title: string;
  text: string;
  details?: string[];
  /** the answer Enter gives */
  default: boolean;
}

/** A newest-first window onto the matching history entries; `total` counts all matches. */
export interface HistoryPage {
  entries: HistoryEntry[];
  total: number;
}

/**
 * `background` connects without bringing the world to the front (TinyFugue's /connect -b): the
 * worlds connected at start. A connection the user asks for comes to the front.
 */
export type ConnectTarget =
  /** `via` overrides the world's own route for this connection ("direct" or a squatter id): a reconnect keeps the route the session used. */
  | { worldId: string; via?: string; background?: boolean }
  | {
      host: string;
      port: number;
      tls: boolean;
      /** Optional settings of an ad-hoc connection (kept when a quick connect is reconnected). */
      character?: string;
      password?: string;
      name?: string;
      tlsVerify?: string;
      encoding?: string;
      /** "direct" or a squatter id. */
      via?: string;
      background?: boolean;
    };

export interface SearchHit {
  seq: number;
  preview: string;
}

export interface StatusField {
  name: string;
  text: string;
  attrs?: string;
}

import type { GplusAPI, GplusEvents } from './gplus';
import type { PanelsMsg, PoppedPanel } from '../../packages/model-view/src/types';
import type { CmcpEventResult, CmcpNote, CmcpPulse, CmcpUI } from '../cmcp/types';
import type { MudletAPI, MudletEvents, MudletPush } from './mudlet';
import type { SoundMsg } from '../cmcp/audio';
import type { ScriptErrorsWhere, ScriptingAPI, ScriptLogEntry } from './scripting';
import type {
  Activation as ModelActivation,
  Layout as ModelLayout,
  ModelState,
  Snapshot as ModelSnapshot,
  Update as ModelUpdate,
} from '../model/types';

/** Who may add addon commands: allow, ask or deny ('' follows the default or the global setting). */
export type AddonCommandDecision = '' | 'allow' | 'ask' | 'deny';
/** The three scopes: your own scripts (default allow), packages you installed and packages a game delivered (default ask). */
export type AddonCommandPolicy = Partial<Record<'user' | 'installed' | 'world', AddonCommandDecision>>;

/** A command a world's script or package added (Mudlet's addCommand; waypointmu 16, 4.8). */
export interface AddonCommand {
  id: number;
  name: string;
  /** who added it ('' for your own scripts) */
  package: string;
  icon?: string;
  tooltip?: string;
  menuPath?: string;
  shortcut?: string;
  menu: boolean;
  toolbar: boolean;
  enabled: boolean;
  checked?: boolean;
  pinned?: boolean;
  pulse?: boolean;
}

/** A menu item or toolbar button as the world menus model carries it (waypointmu ui/wm Command). */
export interface MenuCommand {
  id: number;
  /** the package that added it, as shown ('' your own scripts) */
  package?: string;
  name: string;
  icon?: string;
  tooltip?: string;
  menuPath?: string;
  /** a key sequence in Qt's notation ("Ctrl+Shift+M"; Ctrl is Cmd on macOS, Meta the Control key) */
  shortcut?: string;
  menu: boolean;
  toolbar: boolean;
  enabled: boolean;
  checked?: boolean;
  pinned?: boolean;
  pulse?: { color1: string; color2: string; interval: number };
  /** the world it belongs to ('' or absent: app-wide) */
  world?: string;
  /** the world's own top-level menu it is in */
  top?: string;
  separator?: boolean;
}

/** One entry of the menus model: a submenu (children), an item (command) or a separator. */
export interface MenuEntry {
  title: string;
  /** whose it is: "package <name> in world <world>" */
  hover?: string;
  separator?: boolean;
  command?: MenuCommand;
  children?: MenuEntry[];
}

/** The world menus for the world in front (waypointmu docs/design/25 3.6, 5.4). */
export interface MenuModel {
  /** the world in front ('' none) */
  focus: string;
  /** app-wide items: a root with children is a top-level menu, one without goes in Tools */
  app?: MenuEntry[];
  /** Tools > <world>: one submenu per package, "Your scripts" last */
  tools?: MenuEntry;
  /** the world's own top-level menus, between Tools and Window (Help on Windows and Linux) */
  top?: MenuEntry[];
  /** the toolbar: the app-wide buttons, then the world in front's */
  toolbar?: MenuCommand[];
}

export interface EngineEvents extends MudletEvents, GplusEvents {
  /** A world's addon commands changed: read them again (addonCommands). */
  'addon-commands': { session: string };
  /** The world menus changed, or another world came to the front: the new model. */
  menus: MenuModel;
  /** A package or extension asks for a permission: one prompt at a time. */
  'perm-ask': PermQuestion;
  /** A permission question was answered (here or elsewhere): drop its prompt. */
  'perm-answered': { id: number };
  /** The start-up or a script asks a yes/no question (/lib offer, /wpask). */
  'wp-ask': AskQuestion;
  /** A question was answered: drop its dialog. */
  'wp-answered': { id: number };
  /** Start-up has reached its restore step (worlds that connect at start). */
  'boot-restore': Record<string, never>;
  /** Start-up has finished (WPMU_BOOT_DONE); mode is the start mode. */
  'boot-done': { mode: string };
  /** A TLS certificate was refused: ask whether to pin it, connect insecurely, or not connect. */
  'tls-refused': TlsQuestion;
  /** The CMCP model of a session changed (throttled); `tree` is the bound console screen, null when none is up. */
  cmcp: CmcpUI;
  /** A CMCP sound, resolved by the Go side (local file, pack sample, recipe, bell) for the Web Audio engine. */
  'cmcp-audio': SoundMsg;
  /** CMCP sounds, events and replies of a session (never coalesced). */
  'cmcp-notes': { session: string; notes: CmcpNote[] };
  'cmcp-pulse': CmcpPulse;
  'sound-mute': { session: string; muted: '' | 'global' | 'world' };
  /** The Go side wrote a diagnostics snapshot: the page adds its own state lines (tabs, audio, mutes). */
  'diag-snapshot': { why: string };
  line: Line;
  /** A line of the console (its `session` is empty; the page keeps it under CONSOLE_ID). */
  console: Line;
  session: SessionInfo;
  status: { session: string; fields: StatusField[] };
  /** The game's prompt for a session (an unterminated line, or one a script set with prompt()); empty when cleared. */
  prompt: { session: string; text: string };
  notice: { level: 'info' | 'warn' | 'error'; text: string; session?: string };
  bell: { session: string };
  gmcp: { session: string; package: string; data: unknown };
  quit: Record<string, never>;
  /** A script ran /help: open the help browser on this topic. */
  help: { topic: string };
  /** A script ran /input: insert this text into the input line (it is never sent). */
  input: { text: string };
  /** A script set a session's input line (wpmu.input, Mudlet's printCmdLine): its whole text; select: select all of it. */
  'input-set': { session: string; text: string; select: boolean };
  /** A world command or script asks for a window ("worlds", "settings", "layouts", ...; "gfx" shows the graphics layer). */
  dialog: { name: string };
  /** Scene operations of the graphics language (docs/GFX.md). */
  gfx: GfxOp[];
  /** A TinyFugue variable that shapes the output window changed (wrap, wrapsize, wrapspace, wrappunct, visual, more). */
  tfvar: { name: string; value: string };
  /** The key sequences TinyFugue scripts have bound (/bind notation). */
  tfkeys: { seqs: string[] };
  /** A session was dismissed (by this or another client). */
  'session-removed': { id: string };
  /** A session's world was renamed while open: its id is the new name; the tab, scrollback and state move with it. */
  'session-renamed': { from: string; to: string };
  /** A Lua or JavaScript error went to the Script log (Preferences > Scripting > Errors). */
  'script-log': ScriptLogEntry;
  /** An extension was switched, reloaded or moved to a development folder: reload the list. */
  extensions: { id?: string };
  /** The engine changed the foreground session (e.g. a script ran /fg). */
  foreground: { session: string };
  /** The session's view filter (/limit) changed: drop the buffer and refetch scrollback. */
  reset: { session: string };
  /** A native menu item was chosen. */
  menu: { action: string };
  /** A squatter's connection state changed. */
  squatter: SquatterConfigState;
  /** A relay's worlds changed (or became (un)available): its group in the World manager shows them. */
  'relay-worlds': RelayBook;
  /** A relay renamed one of its worlds (its tab follows by session; local shortcuts follow too). */
  'relay-world-renamed': { relay: string; from: string; to: string };
  /** /suspend detached the squatter sessions (true) or Resume re-attached them (false). */
  suspend: { suspended: boolean };
  /** Sessions with unread output after (re)attaching to a squatter. */
  away: { sessions: AwayItem[] };
  /** TinyFugue asks its user (squat_takeover=ask) whether this device may take control. */
  'control-pending': { session: string; axis: 'input' | 'automation'; mode: string; deviceName?: string };
  /** Another device changed TinyFugue's world records: reload the list. */
  'tf-worlds': { squatter: string; oldName?: string; newName?: string };
  /** The list of worlds changed behind the UI's back (e.g. TinyFugue renamed one): reload it. */
  worlds: { reason?: string };
  /** MSDP variables a game sent (changed variables only). */
  msdp: { session: string; vars: Record<string, unknown> };
  /** Snapshot of a session's GMCP/MSDP data (after attach or on request). */
  data: SessionData;
  /** The layouts folder or the list of allowed layouts changed: reload the layout in use. */
  'layouts-changed': Record<string, never>;
  /** The themes folder changed: reload the theme list. */
  'themes-changed': Record<string, never>;
  /** The machine woke from sleep or the network changed: squatter links were retried. */
  system: { reason: 'resume' | 'network' };
  /** Linux: the desktop's settings portal says what colour scheme and contrast the user prefers (and when it changes). */
  'system-look': { dark: boolean; highContrast: boolean; known: boolean };
  /** A native notification was clicked: show that session. */
  'notify-click': { session: string };
  /** Lua variables (squat.var) that were set (or, with null, deleted). */
  vars: { vars: Record<string, unknown> };
  /** The widget trees (every session), replacing the window's copy (waypointmu front/gui). */
  'model.snapshot': ModelSnapshot;
  /** One tree's ordered patches; apply in sequence, or fetch model() when one is missed. */
  'model.update': ModelUpdate;
  /** A world's window-manager arrangement for this window. */
  'model.layout': ModelLayout;
  /** A world's panels after each layout: their state (pending, hidden) and attention flags (docs/design/19). */
  'model.panels': PanelsMsg;
  /** One of a world's panels went into its own window (PanelPopOut). */
  'panel-popped': PoppedPanel;
  /** That window closed: the panel is back in the main window. */
  'panel-docked': PoppedPanel;
  /** The × in a popped-out GMCP+ widget's window: the main window removes the widget. */
  'panel-remove': PoppedPanel;
  /** The app's windows changed (one opened, closed or was renamed): the whole list (winlist.go). */
  windows: WindowEntry[];
  /** An event the cmcp-0.2 extension raised for the window: cmcp.sound (pkg, message), cmcp.event (event), cmcp.notice (text), cmcp.echo (text). */
  'cmcp-js': { session: string; name: string; args: unknown[] };
  /** A world's window manager played one of its theme's sounds (a name of WMTheme.sounds). */
  sound: { session: string; sound: string };
  /** Speech to text: partial and final text, state changes, errors, handover, and the consent question. */
  speech: SpeechEvent;
}

/** A file in the user's themes folder; `json` is its contents, validated by the window. */
export interface ThemeFile {
  id: string;
  file: string;
  json: string;
  modified: number;
}

/** A layout file in the user's layouts folder (docs/LAYOUTS.md). */
export interface LayoutInfo {
  id: string;
  name: string;
  file: string;
  hash: string;
  modified: number;
  /** The user allowed this exact content to run. */
  allowed: boolean;
}

/** What the window needs to run a layout. */
export interface LayoutBundle {
  id: string;
  hash: string;
  /** Compiled JavaScript (CommonJS); empty until the user allowed the layout. */
  code?: string;
  /** The layout's <lua> block, for the engine. */
  lua?: string;
  css?: string;
  needsConsent?: boolean;
  /** Source to show when consent is needed. */
  source?: string;
  error?: string;
}

/** A layout that ships with the app, as source to copy and edit. */
export interface LayoutStarter {
  id: string;
  name: string;
  source: string;
}

/** Latest GMCP and MSDP values of a session. */
export interface SessionData {
  session: string;
  asOf: number;
  gmcp?: Record<string, unknown>;
  msdp?: Record<string, unknown>;
}

/** A world record held by TinyFugue (never contains the password). */
export interface TFWorld {
  name: string;
  host: string;
  /** A number or a service name. */
  port: string;
  type?: string;
  char?: string;
  passSet: boolean;
  tls?: boolean;
  echo?: boolean;
  charset?: string;
  /** Admins only. */
  mfile?: string;
  temp?: boolean;
}

/** Argument of putTFWorld. password is write-only: empty keeps the stored one. */
export interface TFWorldPut extends Omit<TFWorld, 'passSet'> {
  passSet?: boolean;
  password?: string;
  clearPassword?: boolean;
  setMfile?: boolean;
  /** Also run /saveworld in TinyFugue so the record survives its restart. */
  save?: boolean;
}

/** What uploading a script did: stored on TinyFugue, loaded without an error, and what TinyFugue printed. */
export interface TFScriptResult {
  stored: boolean;
  loaded: boolean;
  out: string[];
}

export interface TFScript {
  name: string;
  size: number;
  /** unix milliseconds */
  mtime: number;
}

export interface TFKeyResult {
  handled: boolean;
  text: string;
  /** a byte offset */
  cursor: number;
}

export interface TFExecResult {
  ok: boolean;
  out: string[];
}

/** Payload of the `squatter` event (engine SquatterInfo). */
export interface SquatterConfigState {
  id: string;
  name: string;
  host: string;
  port: number;
  state: SquatterState;
  problem?: string;
  message?: string;
  sessions: number;
  suspended?: boolean;
}

export type EngineEventName = keyof EngineEvents;

// ---- diagnostics log (docs/DIAGNOSTICS.md)

/** How much the diagnostics log keeps (/set diaglog, Preferences > General > Diagnostics). */
export type DiagLevel = 'off' | 'errors' | 'normal' | 'verbose';
export const DIAG_LEVELS: readonly DiagLevel[] = ['off', 'errors', 'normal', 'verbose'];

export interface DiagInfo {
  mode: 'always' | 'optin' | 'off';
  available: boolean;
  enabled: boolean;
  /** the level now in force */
  level?: DiagLevel;
  /** files older than this many days are deleted */
  maxDays?: number;
  build: string;
  version: string;
  os: string;
  arch: string;
  repoSlug: string;
  contactName: string;
  contactHost: string;
  contactPort: number;
  folder: string;
}
export interface DiagSession {
  id: string;
  current: boolean;
  bytes: number;
  segments: number;
  redactions: number;
}
export interface DiagStatus {
  info: DiagInfo;
  /** sessions are this client's log files, newest first (id = the file name, current = being written); total is the folder, both clients */
  log: {
    enabled: boolean;
    session: string;
    sessions: DiagSession[];
    dropped: number;
    budget: number;
    total?: number;
  };
  redactions: number;
}
export interface DiagZipOptions {
  currentOnly: boolean;
  note: string;
  dest: string;
}
export interface DiagZipResult {
  path: string;
  size: number;
  files: { name: string; bytes: number }[];
  redactions: number;
}

// ---- in-game object/attribute editor (docs/EDIT.md sections 9 and 10)

export type EditCode =
  | 'no_session'
  | 'no_such_object'
  | 'permission'
  | 'invalid'
  | 'timeout'
  | 'session_ended'
  | 'rejected'
  | 'mismatch'
  | 'unsafe_value'
  | 'bad_reply'
  | 'ambiguous'
  | 'error';

export interface EditResult {
  ok: boolean;
  error?: string;
  code?: EditCode;
}

export interface EditObjectResult extends EditResult {
  dbref: string;
  name: string;
  type: string;
  owner: string;
  flags: string;
  /** '' when none */
  location: string;
  attrs: { name: string }[];
}

export interface EditAttrResult extends EditResult {
  dbref: string;
  name: string;
  exists: boolean;
  /** raw stored text, literal %r */
  value: string;
  /** %r shown as newline, %t as tab */
  editable: string;
}

export interface EditResolveResult extends EditResult {
  dbref: string;
  name: string;
}

export type Tri = 'true' | 'false' | 'unknown';

export interface EditControlsResult extends EditResult {
  controls: Tri;
}

export interface EditAttrInfoResult extends EditResult {
  known: boolean;
  flags: string;
  flagNames: string;
  owner: string;
  writable: Tri;
}

// ---- object details of the Object Editor (docs/EDIT.md section 11). Calls never reject: check `ok`.

export interface EditLock {
  type: string;
  expr: string;
  /** lock flags by name: visual, no_inherit, no_clone, wizard, locked */
  flags: string[];
}
export interface EditObjRef {
  dbref: string;
  name: string;
}
export interface EditDetails {
  dbref: string;
  name: string;
  /** lower case: room, thing, player, exit, garbage */
  type: string;
  owner: string;
  /** '' when none */
  parent: string;
  zone: string;
  /** containing room (an exit: its source room) */
  location: string;
  home: string;
  /** exits only */
  destination: string;
  /** null: the game did not say */
  pennies: number | null;
  created: string;
  modified: string;
  flags: string[];
  flagLetters: string;
  powers: string[];
  locks: EditLock[];
  contents: EditObjRef[];
  exits: EditObjRef[];
  /** -1 when unknown */
  attrCount: number;
  /** names of the dbrefs above (owner, parent, zone, location, home, destination), where known */
  names: Record<string, string>;
  /** the warning list as the game reports it ('' = unknown) */
  warnings: string;
  /** parent, grandparent, ... */
  parentChain: EditObjRef[];
  /** player facts the game exposed: alias, channels, quota */
  extra: Record<string, string>;
}
/** Result of editDetails and of every mutation: the verified state and the game's exact reply. */
export interface EditDetailsResult extends EditResult {
  reply: string;
  details: EditDetails;
}
export interface EditCatalogItem {
  name: string;
  letter: string;
  desc: string;
}
export interface EditCatalogResult extends EditResult {
  /** false: the game gave nothing usable (let the user type a name) */
  known: boolean;
  items: EditCatalogItem[];
}
export interface EditAttrFlagResult extends EditResult {
  reply: string;
  known: boolean;
  flags: string;
  flagNames: string;
}
export interface EditPlace {
  dbref: string;
  name: string;
  type: string;
  owner: string;
}
export interface EditSearchResult extends EditResult {
  items: EditPlace[];
  /** the game refused a global room search: only your own rooms and things nearby */
  restricted: boolean;
  truncated: boolean;
}
export interface EditNearbyExit {
  dbref: string;
  name: string;
  destDbref: string;
  destName: string;
}
export interface EditNearbyResult extends EditResult {
  room: EditPlace;
  desc: string;
  exits: EditNearbyExit[];
  contents: EditPlace[];
}

export interface EditTestLockResult extends EditResult {
  result: Tri;
  /** the game's text */
  raw: string;
}
export interface EditAttrLockResult extends EditResult {
  locked: Tri;
  reply: string;
}
export interface EditAttrOwnerResult extends EditResult {
  owner: string;
  reply: string;
}
export interface EditReplyResult extends EditResult {
  reply: string;
}
export interface EditLinesResult extends EditResult {
  lines: string[];
}
/** The game's examine text with colour: one span list per line. */
export interface EditExamineResult extends EditResult {
  lines: Span[][];
}

/** One operation of the graphics scene protocol. */
export type GfxOp = { op: string; scene?: string } & Record<string, unknown>;

export interface EngineAPI extends ScriptingAPI, MudletAPI, GplusAPI {
  // ---- CMCP (docs/CMCP.md): the game's consoles, drawn from protocol data evaluated by the shared Go core
  /** The CMCP model of a session with its bound screen, or null when the game does not speak CMCP. */
  cmcpState(session: string): Promise<CmcpUI | null>;
  /** A widget event of the current screen (path of the CmcpNode, event name, the widget's output). */
  cmcpEvent(session: string, path: string, event: string, value?: unknown): Promise<CmcpEventResult>;
  /** a widget event of an off-screen pane (panel, dock, float); pane is the context key */
  cmcpPaneEvent(
    session: string,
    pane: string,
    path: string,
    event: string,
    value?: unknown,
  ): Promise<CmcpEventResult>;
  /** Sends a verb of the game's catalogue. */
  cmcpCommand(
    session: string,
    name: string,
    args?: Record<string, unknown>,
  ): Promise<{ id: number; echo: string }>;
  /** Extra packages an owner needs (reference counted); an empty list releases the owner. */
  cmcpAcquire(session: string, owner: string, subs: { pkg: string; rate_ms?: number }[]): Promise<void>;
  cmcpRelease(session: string, owner: string): Promise<void>;
  /** Toggles the text view: 'log_toggle' (compact <-> expanded) or 'screen_toggle' (console screen off/on). Returns the state. */
  cmcpViewEvent(session: string, ev: 'log_toggle' | 'screen_toggle'): Promise<string>;
  /** Shows another screen of the current console locally (the console-switch column); subscriptions follow. */
  cmcpShowScreen(session: string, screen: string): Promise<void>;
  /** Next (dir > 0) or previous available screen of the console; returns the one shown. */
  cmcpCycleScreen(session: string, dir: number): Promise<string>;
  cmcpPinScreen(session: string, pin: boolean): Promise<void>;
  /** The player's answer to the first-use question about a game's interface pack. */
  cmcpPackConsent(session: string, packId: string, allow: boolean): Promise<void>;
  cmcpThemeDoc(session: string, themeId: string): Promise<Record<string, unknown>>;
  cmcpReducedMotion(on: boolean): Promise<void>;
  /** a line of the web view's own diagnostics (classified by its prefix) for the diagnostics log */
  clientLog(line: string): Promise<void>;
  /** The console's lines newer than afterSeq (0 = all that are kept): start-up output and whatever scripts print with no world. */
  consoleLines(afterSeq: number): Promise<Line[]>;
  /** Run a line typed into the console (a TinyFugue command, with no world). */
  consoleInput(text: string): Promise<void>;
  /** the build's diagnostics policy and constants (docs/DIAGNOSTICS.md) */
  diagInfo(): Promise<DiagInfo>;
  /** logging state and the sizes of the current and the previous session's logs */
  diagStatus(): Promise<DiagStatus>;
  /** the dialog's on/off switch (persists) */
  diagSetEnabled(on: boolean): Promise<void>;
  /** set and record the level (Preferences > General > Diagnostics) */
  diagSetLevel(level: DiagLevel): Promise<void>;
  /** delete every diagnostics log */
  diagClear(): Promise<void>;
  /** the last n lines of the current session that contain filter */
  diagView(n: number, filter: string): Promise<string[]>;
  /** one line of the page's own timeline (layer ui, web-audio, error, snapshot...; session is the engine's session id or "") */
  diagLog(layer: string, session: string, text: string): Promise<void>;
  /** write a state snapshot now */
  diagSnapshot(): Promise<void>;
  /** the last few error lines (already redacted) for the issue form */
  diagSummary(): Promise<string[]>;
  /** build the redacted zip (Downloads folder, or a Save As dialog); null when the user cancelled the dialog. Nothing is uploaded. */
  diagBuildZip(o: DiagZipOptions, saveAs: boolean): Promise<DiagZipResult | null>;
  /** show a saved zip in Finder / Explorer / the file manager */
  diagReveal(path: string): Promise<void>;
  /** delete a saved diagnostics zip */
  diagDeleteZip(path: string): Promise<void>;
  /** open the project's issue form or issue list in the browser (other addresses are refused) */
  diagOpenUrl(url: string): Promise<void>;
  /** which build is running: git commit ("-dirty" with uncommitted changes) and build time */
  buildInfo(): Promise<{ commit: string; time: string }>;
  /** the developer sound self-test folder ("" in a normal run) */
  audioSelfTestDir(): Promise<string>;
  /** developer live self-test script ("host:port|command|command"), "" in a normal run */
  audioSelfTestLive(): Promise<string>;
  /** ask the game to close the active context (the X of the console window); the game decides, nothing is hidden here */
  cmcpClose(session: string, reason: 'user' | 'client'): Promise<void>;
  /** mute or unmute one session's world (persisted on a saved world, else for this connection) */
  setWorldSoundMuted(session: string, muted: boolean): Promise<void>;
  /** what mutes a session: 'global', 'world' or '' */
  soundMuteState(session: string): Promise<'' | 'global' | 'world'>;
  cmcpViewport(session: string, widthPx: number, scale: number, monoPx: number): Promise<void>;
  /** A widget wrote a screen UI key ($ui.team). */
  cmcpSetUi(session: string, key: string, value: unknown): Promise<void>;
  /** A sprite of the current pack with the theme's tokens resolved (JSON text). */
  cmcpSprite(session: string, sprite: string): Promise<string>;
  /** Every open graphics scene as operations (for a window that mounts after a script ran). */
  gfxSnapshot(): Promise<GfxOp[]>;
  /** A pointer event on a graphics object; the script's handler runs. */
  gfxEvent(scene: string, id: string, event: string, x: number, y: number): Promise<void>;
  listWorlds(): Promise<WorldConfig[]>;
  saveWorld(w: WorldConfig): Promise<WorldConfig>;
  deleteWorld(id: string): Promise<void>;
  setWorldPassword(id: string, password: string): Promise<void>;
  getSettings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<void>;
  /** A world's addon commands (the toolbar strip). */
  addonCommands(session: string): Promise<AddonCommand[]>;
  /** Runs one (a click on its button). */
  runAddonCommand(session: string, id: number): Promise<void>;
  /** Removes one, whoever added it. */
  removeAddonCommand(session: string, id: number): Promise<boolean>;
  /** The world menus for the world in front (also the "menus" event). */
  menuModel(): Promise<MenuModel>;
  /** Runs a menu item or toolbar button (world '' for an app-wide one). */
  runMenuItem(world: string, id: number): Promise<void>;
  /** Right-click > Remove on one menu item or toolbar button. */
  removeMenuItem(world: string, id: number): Promise<boolean>;
  /** Removes every menu item a package ('' your scripts) added in a world; how many. */
  removePackageMenuItems(world: string, pkg: string): Promise<number>;
  /** Permission questions waiting for an answer (asked again when the window loads). */
  pendingPermissions(): Promise<PermQuestion[]>;
  /** Answers a permission question. */
  answerPermission(id: number, answer: PermAnswer): Promise<void>;
  /**
   * Answers a refused TLS certificate: 'pin' pins the certificate shown, 'insecure' turns checking off for the world.
   * A saved world (worldId) keeps the choice. Resolves to the pinned fingerprint ('' if none).
   */
  trustCertificate(world: string, worldId: string, mode: 'pin' | 'insecure'): Promise<string>;
  /** The certificate pinned for a saved world, or null. */
  worldPin(worldId: string): Promise<WorldPin | null>;
  /** Forgets a saved world's pinned certificate: the next connection pins again (pin mode). */
  forgetWorldPin(worldId: string): Promise<void>;
  /** TinyFugue's world file (WORLDFILE), for the World manager's "Save to" box. */
  worldFile(): Promise<WorldFileInfo>;
  /** The TinyFugue world types the World manager offers, and the one a new world starts with by game type. */
  worldTypes(): Promise<WorldTypes>;
  /**
   * Writes a saved world's line into TinyFugue's world file in /saveworld's format, keeping the rest of the file
   * (oldName: its name before a rename, whose line goes too). No password is written. Resolves to the file's path.
   */
  saveWorldToWorldFile(worldId: string, oldName: string): Promise<string>;
  /** The remembered permission grants. */
  grants(): Promise<GrantInfo[]>;
  /** Removes a remembered grant; the package's next use of it fails (or asks again). */
  revokeGrant(g: GrantInfo): Promise<void>;
  /** Where new worlds open: via "" (this computer) or a relay's id; lastRelay is the relay used last. */
  connectSettings(): Promise<ConnectSettings>;
  /** Chooses where new worlds open (a relay group's "Open new worlds on"). */
  setConnectVia(via: string): Promise<void>;
  listSquatters(): Promise<SquatterConfig[]>;
  pairSquatter(
    host: string,
    port: number,
    name: string,
    pairCode: string,
    /** "squatterd" (default), "tf-squatterd", or "gtf" (stored as a tf-squatterd with flavor "gtf"). */
    kind?: SquatterKind | 'gtf',
    /** A relay already paired that this pairs again (a new code, address or name): it keeps its id. */
    replace?: string,
  ): Promise<{ id: string; fingerprint: string }>;
  // ---- a relay's worlds (the World manager's relay groups, waypointmu docs/design/27)
  /** The relay's worlds and groups, and this device's role there. */
  relayWorlds(relay: string): Promise<RelayBook>;
  /** Add (baseRev 0) or change a relay's world: admin devices only. */
  putRelayWorld(relay: string, req: RelayWorldPut): Promise<RelayWorldChange>;
  /** Rename a relay's world (a connected one stays connected): admin devices only. */
  renameRelayWorld(
    relay: string,
    req: { name: string; newName: string; baseRev: number; save?: boolean },
  ): Promise<RelayWorldChange>;
  /** Delete a relay's world (not while it is connected there): admin devices only. */
  deleteRelayWorld(relay: string, req: { name: string; baseRev: number; save?: boolean }): Promise<void>;
  /** Open a relay's world: its session when the relay holds it connected, else the relay connects it. */
  openRelayWorld(relay: string, name: string): Promise<SessionInfo>;
  confirmSquatter(id: string, accept: boolean): Promise<void>;
  removeSquatter(id: string): Promise<void>;
  /** Reconnect a squatter right now (the app also does this by itself unless turned off in Settings). */
  reconnectSquatter(id: string): Promise<void>;
  // ---- TinyFugue squatters (docs/TF-SQUATTER.md in the daemon repository)
  /** Change one control axis of a TinyFugue session; resolves when TinyFugue applied it (may wait for its user). */
  setControl(sessionId: string, axis: 'input' | 'automation', mode: string): Promise<void>;
  /** Apply a preset: viewer (watch), copilot (type too), takeover (type + run triggers), full. */
  controlPreset(sessionId: string, preset: TFPreset): Promise<void>;
  /** Store and apply which side runs triggers for a TinyFugue squatter. */
  setSquatterAutomation(squatterId: string, mode: TFAutomation): Promise<void>;
  listTFWorlds(squatterId: string): Promise<TFWorld[]>;
  putTFWorld(squatterId: string, w: TFWorldPut): Promise<void>;
  deleteTFWorld(squatterId: string, name: string): Promise<void>;
  /** Rename a world record in TinyFugue (also while connected); a world of this app routed through it follows. */
  renameTFWorld(squatterId: string, name: string, newName: string): Promise<void>;
  /** Rename the world behind a TinyFugue connection (its tab) in TinyFugue; the tab and the local world follow. */
  renameTFSession(sessionId: string, newName: string): Promise<void>;
  /**
   * Rename any connection. A saved world is renamed with it, a connection through TinyFugue renames
   * TinyFugue's world record, a quick connect only changes the tab.
   */
  renameSession(sessionId: string, newName: string): Promise<void>;
  /** Open a connection from one of TinyFugue's own world records. */
  connectTFWorld(squatterId: string, name: string): Promise<SessionInfo>;
  /** Run a TinyFugue command (admin devices only). */
  tfExec(squatterId: string, line: string): Promise<TFExecResult>;
  /**
   * Upload a script (a TinyFugue macro file) to TinyFugue, and with `load` activate it. Admin devices
   * only. TinyFugue's squat_scripts decides: off refuses, "safe" runs it sandboxed (no shell, files,
   * new connections or Lua, also when its macros run later), "on" with TinyFugue's own rights.
   * Names are letters, digits, . _ - and end in .tf; the same name replaces the old script.
   */
  putTFScript(squatterId: string, name: string, content: string, load: boolean): Promise<TFScriptResult>;
  listTFScripts(squatterId: string): Promise<TFScript[]>;
  deleteTFScript(squatterId: string, name: string): Promise<void>;
  sendGmcp(sessionId: string, pkg: string, dataJson: string): Promise<void>;
  /** The key sequences TinyFugue scripts have bound. */
  tfKeyBindings(): Promise<string[]>;
  /** Run the script binding of one keystroke; text and cursor (a byte offset) are the input line as it is. */
  tfKey(sessionId: string, seq: string, text: string, cursor: number): Promise<TFKeyResult>;
  sendMsdp(sessionId: string, varsJson: string): Promise<void>;
  getSessionData(sessionId: string): Promise<SessionData>;
  /** Retry lost squatter links immediately (wake, window shown, network back); returns how many it is retrying. */
  nudgeSquatters(): Promise<number>;
  /** Set what kind of game a session is ("" or "auto" detects it again). */
  setGameType(sessionId: string, gameType: string): Promise<void>;
  /** Layout files (docs/LAYOUTS.md). `loadLayout` compiles; a layout nobody allowed comes back with `needsConsent`. */
  listLayouts(): Promise<LayoutInfo[]>;
  loadLayout(id: string): Promise<LayoutBundle>;
  allowLayout(id: string, hash: string, allow: boolean): Promise<void>;
  readLayout(id: string): Promise<string>;
  /** Saves a layout (it must compile) and allows it to run. */
  saveLayout(id: string, source: string): Promise<LayoutInfo>;
  deleteLayout(id: string): Promise<void>;
  layoutStarters(): Promise<LayoutStarter[]>;
  layoutsDir(): Promise<string>;
  /** Lua variables (squat.var), shared with layouts both ways. */
  luaVars(): Promise<Record<string, unknown>>;
  setLuaVar(name: string, value: unknown): Promise<void>;
  /** Loads the `<lua>` block of the layout in use (empty id or code unloads the previous one). */
  setLayoutLua(id: string, code: string): Promise<void>;
  /** The themes folder: `<id>.json` or `<id>/theme.json` per theme. */
  listThemes(): Promise<ThemeFile[]>;
  themesDir(): Promise<string>;
  /** Light (on) or clear (off) the taskbar button / Dock icon: there is new activity and the window is in the background. */
  requestAttention(on: boolean): Promise<void>;
  /** The unread count on the app icon (taskbar overlay on Windows, Dock badge on a Mac); 0 clears it. */
  setBadge(n: number): Promise<void>;
  /** A native desktop notification; `session` is what a click on it should bring to the front. */
  notify(title: string, body: string, session: string): Promise<void>;
  saveTheme(id: string, json: string): Promise<void>;
  deleteTheme(id: string): Promise<void>;
  /** Link a session to a saved world (after saving a quick connect as a world). */
  setSessionWorld(sessionId: string, worldId: string): Promise<void>;
  /** /suspend: detach squatter sessions (they keep running) and minimise; returns how many were detached. */
  suspend(): Promise<number>;
  /** Re-attach suspended squatter sessions; what was missed is replayed. */
  resume(): Promise<void>;
  /** Quit the application (File > Quit on Windows and Linux). */
  quit(): Promise<void>;
  /** The application version (About dialog). */
  appVersion(): Promise<string>;
  /** Platform facts for Help > Diagnostics (OS, build, paths). */
  diagnostics(): Promise<DiagReport>;
  /** Tools > Report a Bug: the build, the system and where the zip goes. */
  bugReportInfo(): Promise<BugReportInfo>;
  /** the bug report's optional attachments: the diagnostics log's last day and the DevTools capture */
  bugReportExtras(): Promise<BugReportExtras>;
  /** A PNG of the window as the user sees it, base64 (only when the user asks for a screenshot). */
  captureWindow(): Promise<string>;
  /** Write the confirmed files into the report zip in Downloads; resolves to its path. */
  saveBugReport(files: BugReportFile[], reveal: boolean): Promise<string>;
  /** Ask where to save a text file and write it; resolves to the path, or "" when cancelled. */
  saveTextFile(defaultName: string, text: string): Promise<string>;
  /** Put text on the system clipboard (the web view may refuse its own clipboard). */
  copyText(text: string): Promise<void>;
  connect(target: ConnectTarget): Promise<SessionInfo>;
  /** Open an ended session again as the world it was (a quick connect logs in again with its character). */
  reconnect(sessionId: string): Promise<SessionInfo>;
  /** A click on an MXP or Pueblo link that sends: the text goes to the game as typed, never through TinyFugue. */
  sendLink(sessionId: string, text: string): Promise<void>;
  /** The libraries that are not installed and what downloading them means (asks the registry when one is missing). */
  libraryStatus(): Promise<LibStatus>;
  /** Download and install the missing libraries; one line per library. */
  fetchLibraries(): Promise<string[]>;
  /** "Not now" at the first-run library prompt (shared with wpmu: ~/.wpmu/state.json). */
  declineLibraries(): Promise<void>;
  /** Questions from the start-up or scripts waiting for an answer (asked again when the window loads). */
  pendingQuestions(): Promise<AskQuestion[]>;
  /** Answers a question; closing its dialog is no. */
  answerQuestion(id: number, yes: boolean): Promise<void>;
  /** True once, when start-up has reached its restore step: connect the worlds marked "connect at start". */
  claimAutoConnect(): Promise<boolean>;
  /** The start mode: 'normal', or the modes in use ('safe', 'no-stdlib', 'no-rc', 'no-ext'). */
  bootMode(): Promise<string>;
  /** Starts the client again in safe mode (Help > Restart in Safe Mode) and quits this one. */
  restartSafe(): Promise<void>;
  disconnect(sessionId: string): Promise<void>;
  dismiss(sessionId: string): Promise<void>;
  listSessions(): Promise<SessionInfo[]>;
  foreground(sessionId: string): Promise<void>;
  /** Runs a line that is not wholly the player's own: it cannot raise what code may do. */
  input(sessionId: string, text: string): Promise<void>;
  /** A line the player entered in the input box, every character their own (lib/provenance.ts). */
  inputTyped(sessionId: string, text: string): Promise<void>;
  /** What the session's input box holds now, so scripts can read it (wpmu.input.get). */
  inputText(sessionId: string, text: string): Promise<void>;
  resize(sessionId: string, cols: number, rows: number): Promise<void>;
  scrollback(sessionId: string, opts: { beforeSeq?: number; limit: number }): Promise<Line[]>;
  search(
    sessionId: string,
    query: string,
    opts: { regex?: boolean; caseSensitive?: boolean },
  ): Promise<SearchHit[]>;
  ack(sessionId: string, seq: number): Promise<void>;
  /** Remember one input (a multi-line block is one entry). Never stores secret lines or text typed while echo is off. */
  recordHistory(sessionId: string, text: string): Promise<void>;
  /** The session's WORLD history, newest first; rejects with the reason when `regex` is invalid. */
  history(sessionId: string, query: string, opts: HistoryQueryOpts): Promise<HistoryPage>;
  deleteHistory(sessionId: string, id: number): Promise<void>;
  clearHistory(sessionId: string): Promise<void>;
  /** Native file dialog (text/code filters, starts in the last folder). Resolves '' when cancelled. */
  pickFile(title: string): Promise<string>;
  /** Read a text file the user chose or typed (regular file, <= 5 MiB, no binary). */
  readTextFile(path: string): Promise<FileResult>;
  /** Native folder dialog; resolves '' when cancelled. */
  pickFolder(title: string, start: string): Promise<string>;
  /** Show a folder in the system file manager. */
  openFolder(path: string): Promise<void>;
  /** Where TinyFugue files are right now (for Settings > Scripts). */
  scriptFolders(): Promise<ScriptFolders>;
  // ---- in-game object/attribute editor (docs/EDIT.md). These never reject: check `ok`.
  editFetchObject(sessionId: string, dbref: string): Promise<EditObjectResult>;
  editFetchAttr(sessionId: string, dbref: string, attr: string): Promise<EditAttrResult>;
  /** `value` is the editor text (real newlines); the engine stores %r and verifies by reading back. */
  editSaveAttr(sessionId: string, dbref: string, attr: string, value: string): Promise<EditResult>;
  editResolve(sessionId: string, target: string): Promise<EditResolveResult>;
  editControls(sessionId: string, dbref: string): Promise<EditControlsResult>;
  editAttrInfo(sessionId: string, dbref: string, attr: string): Promise<EditAttrInfoResult>;
  // ---- object details (docs/EDIT.md section 11): silent like the calls above; never typed input
  editDetails(sessionId: string, dbref: string): Promise<EditDetailsResult>;
  editListFlags(sessionId: string): Promise<EditCatalogResult>;
  editListPowers(sessionId: string): Promise<EditCatalogResult>;
  editSetFlag(sessionId: string, dbref: string, flag: string, on: boolean): Promise<EditDetailsResult>;
  editSetPower(sessionId: string, dbref: string, power: string, on: boolean): Promise<EditDetailsResult>;
  editSetAttrFlag(
    sessionId: string,
    dbref: string,
    attr: string,
    flag: string,
    on: boolean,
  ): Promise<EditAttrFlagResult>;
  editRename(sessionId: string, dbref: string, name: string): Promise<EditDetailsResult>;
  editChown(sessionId: string, dbref: string, owner: string): Promise<EditDetailsResult>;
  /** parent '' or 'none' clears */
  editSetParent(sessionId: string, dbref: string, parent: string): Promise<EditDetailsResult>;
  editSetZone(sessionId: string, dbref: string, zone: string): Promise<EditDetailsResult>;
  /** expr '' or 'none' removes the lock */
  editSetLock(sessionId: string, dbref: string, lockType: string, expr: string): Promise<EditDetailsResult>;
  editSetHome(sessionId: string, dbref: string, room: string): Promise<EditDetailsResult>;
  editSetDestination(sessionId: string, dbref: string, room: string): Promise<EditDetailsResult>;
  editMove(sessionId: string, dbref: string, dest: string): Promise<EditDetailsResult>;
  editSetLockFlag(
    sessionId: string,
    dbref: string,
    lockType: string,
    flag: string,
    on: boolean,
  ): Promise<EditDetailsResult>;
  /** evaluates the stored lock for a target (dbref or name) with elock() */
  editTestLock(
    sessionId: string,
    dbref: string,
    lockType: string,
    target: string,
  ): Promise<EditTestLockResult>;
  editSetAttrLock(sessionId: string, dbref: string, attr: string, on: boolean): Promise<EditAttrLockResult>;
  editAttrChown(sessionId: string, dbref: string, attr: string, player: string): Promise<EditAttrOwnerResult>;
  editRenameAttr(sessionId: string, dbref: string, from: string, to: string): Promise<EditReplyResult>;
  editDeleteAttr(sessionId: string, dbref: string, attr: string): Promise<EditReplyResult>;
  /** list: space separated warning names, e.g. 'normal' or 'none' */
  editSetWarnings(sessionId: string, dbref: string, list: string): Promise<EditDetailsResult>;
  editWCheck(sessionId: string, dbref: string): Promise<EditLinesResult>;
  /** mode: '' | 'all' | 'brief' */
  editExamine(sessionId: string, dbref: string, mode: string): Promise<EditExamineResult>;
  editSearchRooms(sessionId: string, query: string): Promise<EditSearchResult>;
  editNearby(sessionId: string, dbref: string): Promise<EditNearbyResult>;
  /** The widget trees and window layouts as the engine has them now (a window that (re)loads). */
  model(): Promise<ModelState>;
  /** A click (or Enter, Space) on a widget of a tree, or a change of an input widget. */
  activate(sessionId: string, a: ModelActivation): Promise<void>;
  /** Shows a screen of the world's cmcp-0.2 console (the frame's nav, the screen menu); "" returns to the game's choice. */
  cmcpShow(sessionId: string, screen: string): Promise<void>;
  // ---- emoji and speech to text (docs/design/18)
  /** The engine's emoji table (gemoji): emoji \t category \t shortcodes \t tags \t "1" for a skin tone \t description. */
  emojiTable(): Promise<string>;
  /** A layout move on a world's panel (docs/design/19): dock (arg edge), float, tab (arg the other window), untab, hide, show, reset, depth, cycle. */
  panelPlace(session: string, window: string, op: string, arg: string): Promise<void>;
  /**
   * A mouse drag done by the engine's window manager (wm.BeginDrag): zone title (move a float),
   * an edge or corner (resize it) or divider (a dock's depth); dx, dy in cells. Rejects when the
   * manager refuses or has no such panel here; the window then places it itself (panelPlace).
   */
  panelDrag(session: string, window: string, zone: string, dx: number, dy: number): Promise<void>;
  /** Shows a package's pending panels in a world; always: its panels are placed from now on (the world's uiPlaceAllow). */
  acceptPanels(session: string, owner: string, always: boolean): Promise<void>;
  /** Pops one of a world's panels out into its own window (panelwin.go). */
  panelPopOut(session: string, window: string, title: string): Promise<void>;
  /** The panels out in their own windows. */
  panelsPopped(): Promise<PoppedPanel[]>;
  /** Every open window of the app (the main window, help, Developer Tools, popped-out panels), in opening order. */
  windowList(): Promise<WindowEntry[]>;
  /** Brings one of them to the front (the Window menu). */
  raiseWindow(id: string): Promise<void>;
  /** Brings the next (dir 1) or previous (dir -1) window of the list to the front (Ctrl-`). */
  cycleWindow(dir: number): Promise<void>;
  /** The hint strip's mode and category switches, kept in state.json (docs/design/19 §8.5). */
  hintSettings(): Promise<HintSettings>;
  setHintSettings(hs: HintSettings): Promise<void>;
  /** The shortcode popup's list, ranked by the engine's emoji.Suggest (the same as wpmu). */
  emojiSuggest(prefix: string, recent: string[], max: number): Promise<{ char: string; code: string }[]>;
  /** Whether speech to text is available, and its state. */
  speechInfo(): Promise<SpeechStatus>;
  /** Starts listening for a session (the user's own capture). */
  speechStart(sessionId: string, route: SpeechRoute, mode: 'ptt' | 'continuous'): Promise<void>;
  /** Stops listening and keeps the pending phrase. */
  speechStop(sessionId: string): Promise<void>;
  /** Stops listening and drops the pending phrase. */
  speechCancel(sessionId: string): Promise<void>;
  /** The answer to the one-time consent question. */
  speechConsent(allow: boolean): Promise<void>;
  on<E extends EngineEventName>(event: E, cb: (payload: EngineEvents[E]) => void): () => void;
}

/** BugReportInfo (bugreport.go): the build, the system and where Tools > Report a Bug writes its zip. */
export interface BugReportInfo {
  repo: string;
  version: string;
  commit: string;
  os: string;
  arch: string;
  /** a window screenshot is possible on this system (macOS, Windows) */
  canCapture: boolean;
  folder: string;
  /** the private route for a report that should not be public */
  contactName: string;
  contactHost: string;
  contactPort: number;
}

/** BugReportExtras (bugreport.go): the optional attachments as they would go in. */
export interface BugReportExtras {
  /** diaglog.txt: the last day of the diagnostics log ("" when there is none; diagLogNo says why) */
  diagLog: string;
  diagLogNo: string;
  /** the DevTools capture (.wpcap.zst) as base64 ("" when there is none; captureNo says why) */
  capture: string;
  /** its frames as text, for the review step */
  captureList: string;
  captureFrames: number;
  captureNo: string;
  /** DevTools was recording (the capture is ticked by default only then) */
  recording: boolean;
  captureRedacts: number;
}

/** One file of a bug report zip: text, or a PNG or the DevTools capture as base64. The Go side accepts only these names. */
export interface BugReportFile {
  name: 'report.txt' | 'diagnostics.txt' | 'diaglog.txt' | 'devtools-capture.wpcap.zst' | 'screenshot.png';
  text?: string;
  base64?: string;
}

/** internal/diag.Report (Go). */
export interface DiagReport {
  app: {
    version: string;
    commit: string;
    buildDate: string;
    buildType: string;
    engineVersion: string;
    swpVersion: number;
  };
  platform: {
    os: string;
    osName: string;
    osVersion: string;
    arch: string;
    goVersion: string;
    locale: string;
    timezone: string;
    numCPU: number;
    notes: string[] | null;
  };
  webview: { engine: string; version: string; note: string };
  paths: { config: string; data: string; logs: string };
}

export const DEFAULT_FONT = 'JetBrains Mono, SF Mono, Menlo, Consolas, monospace';

export const DEFAULT_SETTINGS: Settings = {
  theme: 'waypointmu',
  fontFamily: DEFAULT_FONT,
  fontSize: 14,
  scrollbackLines: 20000,
  timestamps: false,
  boldAsBright: true,
  minContrast: 3,
  linkify: true,
  notifications: false,
  taskbarFlash: true,
  iconBadge: true,
  screenReader: false,
  pauseOnScroll: true,
  defaultEncoding: 'utf-8',
  truecolor: true,
  inputHeight: 0,
  editorHeight: 240,
  softcodeJoin: true,
  stripBlankLines: true,
  sendLineDelayMs: 0,
  historyMax: 20000,
  warnUnbalanced: true,
  autoReconnectSquatters: true,
  showGagged: false,
  localEcho: false,
  tfHideQueries: true,
  cmcp: true,
  consoleTheme: 'tng',
  useShipTheme: false,
  soundEra: '',
  soundFolder: '',
  soundVolume: 70,
  soundMuted: false,
  cmcpRoomScreens: false,
  cmcpStartCollapsed: false,
  cmcpPackConsent: 'always',
  cmcpAlertRecolour: 'theme',
  cmcpAlertPulse: 'theme',
  cmcpAlertAmbient: 'theme',
  cmcpHitShake: 'theme',
  cmcpTextLayout: 'auto',
  consoleThemeMode: 'ship',
  cmcpPortDefault: 'balanced',
  cmcpCalm: false,
  scriptErrors: 'output',
  scriptStackTraces: true,
  emoji: true,
  emojiType: false,
  speechRoute: 'input',
  speechKey: 'F8',
  speechLanguage: '',
  speechConsent: false,
};

export type { PanelView, PanelsMsg, PoppedPanel } from '../../packages/model-view/src/types';

/** One of the app's windows (winlist.go WindowEntry). */
export interface WindowEntry {
  /** "main", "help", "devtools", "panel:<world>/<panel>" */
  id: string;
  kind: 'main' | 'help' | 'devtools' | 'panel' | string;
  title: string;
  pid: number;
}

export interface HintSettings {
  mode: 'auto' | 'on' | 'off';
  /** false: the category is off */
  categories: Record<string, boolean>;
}

/** A world's placement policy for game panels (ui_place). */
export type UIPlace = 'allow' | 'ask' | 'deny';
