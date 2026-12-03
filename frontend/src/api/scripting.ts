// The engine's side of Preferences > Scripting and Preferences > Extensions (waypointmu-client
// app_scripting.go; Go engine LibEntry, ExtView, ScriptLogEntry).

/** One library the client needs and what is installed of it (engine LibEntry, wpmu --libs). */
export interface LibEntry {
  id: string;
  /** the versions this client works with, e.g. "^0.4.0" */
  range: string;
  /** the installed version ('' unknown or not installed) */
  version: string;
  /** where it is loaded from */
  dir: string;
  /** ~/.wpmu/libs, $TFLIBDIR, $WPMU_SCRIPTLIBS, development folder, library folder */
  source: string;
  /** a registry-signed release recorded in libs.lock */
  signed: boolean;
  installed: boolean;
  /** after a check: the registry's newest release in range */
  latest?: string;
  /** latest is newer than the installed version */
  update?: boolean;
  /** what is recorded in ~/.wpmu/state.json (shared with wpmu): 'installed' | 'declined' | 'ask' */
  decision?: string;
  /** what happens when an update is out: 'ask' | 'on' | 'off' */
  autoUpdate?: string;
}

/** One client extension (engine ExtView: waypointmu mpkg.ExtInfo and what the client adds). */
export interface ExtView {
  id: string;
  version: string;
  description: string;
  /** where it is loaded from */
  dir: string;
  /** "library folder", "~/.wpmu/libs", "development folder", "not installed ..." */
  source: string;
  /** a registry-signed release (libs.lock) */
  signed: boolean;
  signer?: string;
  /** loaded from a development folder (unsigned, unchecked) */
  dev: boolean;
  /** running in the world asked about */
  running: boolean;
  /** permissions it holds in that world ("gmcp:Char (automatic)") */
  grants: string[];
  /** on in that world (its own switch, else the global one) */
  enabled: boolean;
  /** the global switch */
  global: boolean;
  /** the world's own switch; absent = follows the global one */
  override?: boolean | null;
  note?: string;
  /** the permissions its manifest declares */
  permissions: string[];
  /** this client starts it (cmcp-0.2, wpmu-ui); false = listed only */
  starts: boolean;
}

/** A Lua or JavaScript error or warning in the Script log (engine ScriptLogEntry). */
export interface ScriptLogEntry {
  seq: number;
  /** RFC 3339 */
  time: string;
  world: string;
  lang: 'lua' | 'js';
  /** the package, plugin or extension ('' = typed at the console) */
  source: string;
  level: 'error' | 'warn';
  text: string;
}

/** Where Lua and JavaScript errors show. */
export type ScriptErrorsWhere = 'output' | 'log' | 'both';

/** The scripting and extension methods of EngineAPI. */
export interface ScriptingAPI {
  /** The libraries the client needs and what is installed of each (no network). */
  libraries(): Promise<LibEntry[]>;
  /** Records a library's decision ('installed', 'declined', 'ask') in ~/.wpmu/state.json. */
  setLibDecision(id: string, decision: string): Promise<void>;
  /** Records a library's update preference ('ask', 'on', 'off'); id '' sets the default. */
  setLibAutoUpdate(id: string, v: string): Promise<void>;
  /** The same with the registry's newest release of each (asks the registry). */
  checkLibraryUpdates(): Promise<LibEntry[]>;
  /** Install the newer releases (and any missing library); one line per library. */
  updateLibraries(): Promise<string[]>;
  /** The folder downloaded libraries live in (~/.wpmu/libs). */
  libFolder(): Promise<string>;
  /** The Script log, oldest first. */
  scriptLog(): Promise<ScriptLogEntry[]>;
  clearScriptLog(): Promise<void>;
  /** The client extensions for a saved world ('' = all worlds). */
  extensions(worldId: string): Promise<ExtView[]>;
  /** Switch an extension in a saved world ('' = every world): on, off, or default (follow the global switch). */
  setExtension(worldId: string, id: string, state: 'on' | 'off' | 'default'): Promise<void>;
  /** Stop and start an extension where it runs ('' = every world). */
  reloadExtension(worldId: string, id: string): Promise<void>;
  /** Load an extension from a development folder ('' = its installed copy again). */
  setExtensionDev(id: string, dir: string): Promise<void>;
}
