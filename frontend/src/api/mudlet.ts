// Mudlet mode and packages (waypointmu-client app_mudlet.go, internal/engine mudlet.go and
// packages.go). Keep 1:1 with the Go JSON.

/** An installed package of a world (engine.PkgInfo). */
export interface PackageInfo {
  name: string;
  title: string;
  /** "mudlet" (.mpackage, .zip, .xml) or "wpk" */
  kind: string;
  version?: string;
  /** file, url, mudlet-repo, registry, game, script, link */
  origin: string;
  source: string;
  path: string;
  linked?: boolean;
  enabled: boolean;
  sha256?: string;
  signer?: string;
  author?: string;
  description?: string;
  /** unix ms */
  installed?: number;
  grants: string[];
  /** what it has in the world's runtime now, by kind (triggers, windows...) */
  running: Record<string, number>;
  /** its page in Mudlet's repository */
  page?: string;
  info?: Record<string, string>;
}

/** An install question (engine.PkgConsent): the player answers it before anything is installed. */
export interface PackageConsent {
  id: number;
  world: string;
  title: string;
  /** the trust warning ("not signed"), absent when there is none */
  warn?: string;
  lines: string[];
  kind: string;
  name: string;
  source: string;
  sha256?: string;
  size: number;
  /** a game's offer: closing its dialog keeps the question waiting */
  offer?: boolean;
  /** the window session its world is shown in */
  session?: string;
  /** set when it is not an install: 'lua-library' asks which Lua library a Mudlet package runs on */
  question?: string;
  /** what Yes does, the Yes button's label (with question) */
  yes?: string;
  /** what No does, the No button's label (with question) */
  no?: string;
  /** set for a question of an attached engine: the package installs there (internal/attach) */
  host?: string;
  /** the world's name on that engine */
  hostWorld?: string;
}

/** A package's data folder in one world (waypointmu 25 1.3, 1.4). */
export interface PackageData {
  world: string;
  id: string;
  dir: string;
  size: number;
  files: number;
}

/** Where a world's packages install and run (attach.Where): always this computer (waypointmu 25 5.3); for an attached world it also names the relay. */
export interface PackageWhere {
  /** an attached world (a relay's) */
  remote: boolean;
  /** the relay's name */
  host?: string;
  /** the world's name as the window shows it */
  session?: string;
  /** the relay can list what it runs for the world (read only) */
  supported: boolean;
  /** "installs on this computer for world X" */
  text: string;
}

/** What one world runs of a package and which version controls apply (engine.PkgVersion). A "...No" field is why that control is off. */
export interface PkgVersion {
  running: string;
  /** the library's pin: it holds for every world */
  pinned?: string;
  linked?: boolean;
  enabled: boolean;
  updateNo?: string;
  reloadNo?: string;
  pinNo?: string;
  rollbackNo?: string;
  /** the version Roll back switches the world to */
  rollbackTo?: string;
  /** a rollback starts the world's data for it afresh (Mudlet) */
  resetsData?: boolean;
  /** a .mudcpk: one version for every world, so a rollback changes them all */
  everyWorld?: boolean;
}

/** One package's outcome of "Update all" (engine.PkgUpdate). */
export interface PackageUpdate {
  id: string;
  message?: string;
  error?: string;
}

/** One world's activation of a library package (engine.LibWorld). */
export interface LibWorld {
  world: string;
  /** running, waiting, failed, breached, stopped, excluded or inactive (25 1.2) */
  state: string;
  why?: string;
  position?: number;
  of?: number;
  /** added by the package's auto-add rule */
  rule?: boolean;
  /** the worlds whose game delivered it, when it was adopted here (D3) */
  adoptedFrom?: string[];
  trust?: string;
  /** an attached (relay's) world */
  attached?: boolean;
  ver?: PkgVersion;
}

/** A client-wide activation (engine.LibGlobal). */
export interface LibGlobal {
  on: boolean;
  excluded: string[];
  included: string[];
}

/** An auto-add rule (engine.LibAutoAdd, 25 1.1a). */
export interface LibAutoAdd {
  all: boolean;
  gameTypes: string[];
  excluded: string[];
}

/** One package of the library as the app-wide Package Manager lists it (engine.LibItem). */
export interface LibraryItem {
  id: string;
  title: string;
  /** mudlet, wpk, lib (a library) or extension (a client extension) */
  kind: string;
  lang?: string;
  version?: string;
  /** world or global */
  scope: string;
  scopes: string[];
  /** official, user or game */
  trust: string;
  origin?: string;
  source?: string;
  builtin?: boolean;
  /** installed, active, suspended or broken */
  state: string;
  stateText: string;
  suspendedBy?: string;
  /** "client-wide", "Achaea, Nexus", "every world (not Dune)", "not active" */
  where: string;
  activeIn: string[];
  worlds: LibWorld[];
  global?: LibGlobal;
  autoAdd?: LibAutoAdd;
  originWorlds?: string[];
  globalApproved?: number;
  linked?: boolean;
  path?: string;
  signer?: string;
  sha256?: string;
  author?: string;
  description?: string;
  installed?: number;
  versions: string[];
  /** the version updates leave it at */
  pinned?: string;
  canWorld: boolean;
  canGlobal: boolean;
  /** a client extension this client starts (false: listed only) */
  starts?: boolean;
  note?: string;
  /** the Client-reach capabilities its manifest declares (perm.ClientCaps), for the client-level prompt */
  clientCaps?: CapLine[];
}

/** One declared setting of a package with its value in force (mpkg.SettingField, 25 5.1 phase H). */
export interface PkgSettingField {
  key: string;
  /** bool, int, number, string, choice or colour */
  type: string;
  /** the default; absent for a secret */
  default?: boolean | number | string;
  label?: string;
  help?: string;
  choices?: string[];
  min?: number;
  max?: number;
  /** a secret: its value is never sent to the window */
  secret?: boolean;
  /** kept per world for a client-wide package */
  perWorld?: boolean;
  /** the value in force (the default when isSet is false); absent for a secret */
  value?: boolean | number | string;
  isSet: boolean;
  /** where the value is kept: the world, '' client-wide */
  world?: string;
}

/** A package's Settings section (mpkg.SettingsView). */
export interface PkgSettingsView {
  id: string;
  kind: string;
  scope: string;
  world?: string;
  fields: PkgSettingField[];
  /** replaces the fields: a Mudlet package keeps its settings itself; none declared */
  note?: string;
}

/** A capability a package declares, in words (perm.Wording), for the client-level prompt. */
export interface CapLine {
  cap: string;
  wording: string;
}

/** A library operation (engine.LibOp). */
export interface LibraryOp {
  op:
    | 'activate'
    | 'deactivate'
    | 'remove'
    | 'uninstall'
    | 'suspend'
    | 'resume'
    | 'autoadd'
    | 'autoadd-exclude'
    | 'autoadd-include'
    | 'global-on'
    | 'global-off'
    | 'global-exclude'
    | 'global-include'
    | 'scope'
    | 'order'
    | 'reenable'
    | 'reload'
    | 'update'
    | 'pin'
    | 'rollback';
  id: string;
  world?: string;
  arg?: string;
  pos?: number;
  keepData?: boolean;
  /** approved in the client-level prompt (25 7.2) */
  approved?: boolean;
}

/** One row of a world's Packages section (engine.WorldPkg). */
export interface WorldPkg {
  id: string;
  title: string;
  kind: string;
  lang?: string;
  version?: string;
  state: string;
  why?: string;
  rule?: boolean;
  adoptedFrom?: string[];
  trust?: string;
  excluded?: boolean;
  /** set when the world lists the package itself */
  ver?: PkgVersion;
}

/** A world's Packages section (engine.WorldPkgs, 25 5.2). */
export interface WorldPackages {
  /** the world's package name (its TF name, or an attached session's id) */
  world: string;
  packages: WorldPkg[];
  every: WorldPkg[];
  extensions: WorldPkg[];
  attached?: boolean;
}

/** One package of Mudlet's repository (engine.RepoPackage). */
export interface RepoPackage {
  name: string;
  title: string;
  author: string;
  version: string;
  description: string;
  icon: boolean;
  /** https://packages.mudlet.org/packages/<slug> */
  page: string;
  /** the version installed in the world, absent when it is not */
  installed?: string;
}

export interface RepoListing {
  updated: string;
  fetched: number;
  packages: RepoPackage[];
}

export type PackageAction = 'enable' | 'disable' | 'reload' | 'uninstall' | 'update';

/** What a game offers its players (Client.GUI) does: Preferences > Security. */
export type MudletPush = 'never' | 'ask' | 'automatic';

export interface MudletEvents {
  /** An install question for the player (one dialog at a time). */
  'package.consent': PackageConsent;
  /** A world's packages changed: reload the list. */
  packages: { world: string };
  /** An attached engine's install question went away (its link was lost): drop it. */
  'package.consent.gone': { id: number };
  /** What an attached engine is doing for a package request. */
  'packages.progress': { world: string; text: string };
  /** The keys ([Qt key code, modifiers]) a world's Mudlet key bindings take, after they changed. */
  mudletkeys: { session: string; keys: [number, number][] };
}

export interface MudletAPI {
  /** A click on a Mudlet link (echoLink, insertLink; entry: the popup's entry, 0 for a plain link). */
  mudletLink(sessionId: string, href: string, entry: number): Promise<void>;
  /** A key (Qt key code and modifiers) for the world's Mudlet key bindings; true when one took it. */
  mudletKey(sessionId: string, code: number, mods: number): Promise<boolean>;
  /** The keys ([Qt key code, modifiers]) the world's Mudlet key bindings take ("mudletkeys" brings changes). */
  mudletKeyBindings(sessionId: string): Promise<[number, number][]>;
  /** The output pane's size in px and its character cell (getMainWindowSize, calcFontSize). */
  mudletMetrics(w: number, h: number, charW: number, charH: number, fontPx: number): Promise<void>;
  /** A picture of the world's Mudlet home (a label's image) as a data URL. */
  mudletFile(sessionId: string, path: string): Promise<string>;
  packages(world: string): Promise<PackageInfo[]>;
  /** What a package that is not installed (any more) still has running: {} after a clean uninstall. */
  packageLeft(world: string, name: string): Promise<Record<string, number>>;
  packageAction(world: string, action: PackageAction, name: string): Promise<string>;
  /** Install from a file, a URL or Mudlet's repository (a name); the player is asked first. Resolves when it ended. */
  packageInstall(world: string, arg: string, origin?: string): Promise<string>;
  /** Install a dropped package file (its bytes as base64, its own name). */
  packageInstallData(world: string, name: string, base64: string): Promise<string>;
  /** Run a folder or .xml in place as a package (edits show at its reload). */
  packageLink(world: string, path: string): Promise<string>;
  pendingPackageConsents(): Promise<PackageConsent[]>;
  answerPackageConsent(id: number, yes: boolean): Promise<void>;
  mudletRepo(world: string, refresh: boolean): Promise<RepoListing>;
  mudletRepoIcon(world: string, name: string): Promise<string>;
  /** Native file dialog for a package file; '' when cancelled. */
  pickPackageFile(): Promise<string>;
  /** Where a world's packages install and run (always this computer). */
  packageWhere(world: string): Promise<PackageWhere>;
  /** The whole library: client extensions, packages, libraries (25 5.1). */
  library(): Promise<LibraryItem[]>;
  /** The worlds packages can be activated in (saved worlds' package names, attached sessions). */
  packageWorlds(): Promise<string[]>;
  libraryOp(op: LibraryOp): Promise<string>;
  /** "/package update" in a world: every package, each asking what its update asks. */
  updateAllPackages(world: string): Promise<PackageUpdate[]>;
  /** A world's Packages section; worldOrSession is a saved world's id or a session id. */
  worldPackages(worldOrSession: string): Promise<WorldPackages>;
  /** A package's data folder in a world and what it holds. */
  packageData(world: string, id: string): Promise<PackageData>;
  /** Shows it in the file manager. */
  openPackageData(world: string, id: string): Promise<void>;
  /** "Reset this world's data": it goes, and the package runs again with its own files. */
  resetPackageData(world: string, id: string): Promise<string>;
  /** A package's Settings section in a world ('' its client-wide values); secrets masked. */
  packageSettings(world: string, id: string): Promise<PkgSettingsView>;
  /** Sets one value as typed (checked against the schema); answers the section again. */
  setPackageSetting(world: string, id: string, key: string, value: string): Promise<PkgSettingsView>;
  /** Puts settings (none named: all) back to their defaults. */
  resetPackageSettings(world: string, id: string, keys: string[]): Promise<PkgSettingsView>;
  /** Whether an input line sets a package's secret setting (/package settings): kept out of the history. */
  setsSecretSetting(sessionId: string, text: string): Promise<boolean>;
  /** The notice before adding a package another world's game delivered ('' when none). */
  adoptionNotice(world: string, id: string): Promise<string>;
  /** What a relay itself runs for an attached world: read only, managed on the relay. */
  relayPackages(world: string): Promise<PackageInfo[]>;
  /** Installs on this computer a package the relay runs (from its source); the relay is left alone. */
  installRelayPackageHere(world: string, name: string): Promise<string>;
  /** Packages an earlier version installed on this computer for an attached world under its old window id. */
  oldAttachedPackages(world: string): Promise<PackageInfo[]>;
  /** Moves such a package to the world's key on this computer (nothing on the relay changes). */
  installOldPackageHere(world: string, name: string): Promise<string>;
}

/** An attached (relayed) world: a relay's window session ("@relay/id") or its package key ("host:port @relay"). */
export const isAttachedWorld = (w: string): boolean =>
  (w.startsWith('@') && w.includes('/')) || /:\d+ @\S+$/.test(w);

/** Package files the window installs when dropped on it. */
// (.wpk and .gnpk are taken so that the answer can say they are retired)
export const PACKAGE_FILE = /\.(mudcpk|wpkz|mpackage|zip|xml|wpk|gnpk)$/i;
