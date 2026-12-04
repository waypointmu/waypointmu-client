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
  /** a game's Client.GUI offer */
  offer?: boolean;
  /** set for a question of an attached engine: the package installs there (internal/attach) */
  host?: string;
  /** the world's name on that engine */
  hostWorld?: string;
}

/** Where a world's packages install and run (attach.Where): this computer, or the engine an attached world runs on. */
export interface PackageWhere {
  remote: boolean;
  /** the attached engine's name */
  host?: string;
  hostWorld?: string;
  /** the world's name as the window shows it */
  session?: string;
  /** the engine manages packages for attached windows (a newer wpmu) */
  supported: boolean;
  /** this device may install and change packages there (operator or admin) */
  canChange: boolean;
  /** "installs on Nexus for world X, where the world runs" / "installs on this computer" */
  text: string;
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
  /** Where a world's packages install and run. */
  packageWhere(world: string): Promise<PackageWhere>;
  /** Packages installed on this computer for an attached world: they never run there. */
  misplacedPackages(world: string): Promise<PackageInfo[]>;
  /** The attached worlds that have packages installed on this computer. */
  misplacedPackageWorlds(): Promise<string[]>;
  /** Installs a misplaced package on the attached world's engine and removes the local copy. */
  movePackageToHost(world: string, name: string): Promise<string>;
  /** Removes a misplaced package's local copy without installing it anywhere. */
  removeLocalPackage(world: string, name: string): Promise<string>;
}

/** Package files the window installs when dropped on it. */
export const PACKAGE_FILE = /\.(mpackage|zip|xml|wpk)$/i;
