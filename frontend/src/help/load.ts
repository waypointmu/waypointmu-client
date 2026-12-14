// The help window's content at run time: this client's own topics (bundled) and the installed help package, which the Go
// side reads (engine.ReadHelpPackage: window.go.main.HelpApp.HelpPackage in the help window's process, App.HelpPackage in
// the main window), built with the same code the tests use (build/core.mjs). Nothing of the help package is bundled.
import { buildHelp } from './build/core.mjs';
import extra from './build/extra-aliases.json';
import { HOME_ID } from './home';
import { setHelpData } from './data';
import { isWebApp } from '../lib/host';
import type { HelpTopicsFile, SearchIndexFile } from './types';

/** What the Go side returns (engine.HelpPackage). */
export interface HelpPackage {
  found: boolean;
  dir?: string;
  version?: string;
  client: string;
  topics?: Record<string, string>;
}

type Bound = { HelpPackage?: () => Promise<HelpPackage> };

const own = import.meta.glob('./topics/*.md', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

/** The line shown when the package is missing, as wpmu says it. */
export const HELP_NOT_INSTALLED = 'Help is not installed: /lib install help';

/** A host build's own help inputs (the web package ships the help topics and its web-only overrides). */
let hostHelp: { pkg: HelpPackage; authored: [string, string][] } | null = null;
export function setHelpInputs(pkg: HelpPackage, authored: [string, string][] = []): void {
  hostHelp = { pkg, authored };
  loading = null;
}

/** Whether a Go side (or the host build) serves the help package (not in the tests or the browser preview). */
export const helpBound = (): boolean => !!hostHelp || !!bound()?.HelpPackage;

function bound(): Bound | undefined {
  const main = (window as unknown as { go?: { main?: { HelpApp?: Bound; App?: Bound } } }).go?.main;
  return main?.HelpApp?.HelpPackage ? main.HelpApp : main?.App;
}

/** The page shown in place of the help when the package is not installed (or did not load). */
function missing(why: string): { topicsFile: HelpTopicsFile; indexFile: SearchIndexFile } {
  return {
    topicsFile: {
      aliases: {},
      commands: {},
      topics: [
        {
          id: HOME_ID,
          title: 'Help',
          parent: '',
          order: 0,
          keywords: [],
          aliases: [],
          source: 'authored',
          headings: [],
          body: `${HELP_NOT_INSTALLED}\n\nType \`/lib install help\` in a world's input line; the help opens here once it is installed.${why ? `\n\n${why}` : ''}`,
        },
      ],
    },
    indexFile: { entries: [] },
  };
}

/** Build the help from a package and install it; a missing package or a build problem installs the "not installed" page. */
export function installHelp(pkg: HelpPackage | undefined, extraAuthored: [string, string][] = []): boolean {
  if (!pkg?.found || !pkg.topics) {
    const m = missing('');
    setHelpData(m.topicsFile, m.indexFile);
    return false;
  }
  try {
    const authoredFiles: [string, string][] = [
      ...Object.entries(own).map(([p, text]) => [p.replace(/^.*\//, ''), text] as [string, string]),
      ...extraAuthored,
    ];
    const out = buildHelp({
      authoredFiles,
      sharedFiles: Object.entries(pkg.topics),
      extra,
      clientVersion: pkg.client,
      frontEnd: isWebApp() ? 'web' : 'gui',
    });
    setHelpData(out.topicsFile as HelpTopicsFile, out.indexFile as SearchIndexFile);
    return true;
  } catch (e) {
    const m = missing(
      `The help package in ${pkg.dir ?? '?'} did not load: ${e instanceof Error ? e.message : String(e)}`,
    );
    setHelpData(m.topicsFile, m.indexFile);
    return false;
  }
}

let loading: Promise<boolean> | null = null;

/**
 * A host build's own help inputs (the web package ships the help topics and its web-only overrides).
 * When set, it replaces the Go-side package lookup. Authored files with the same id as a shared topic
 * replace it, so a web file can override or cancel a shared page.
 */


/** Load the help once from the Go side (no binding, as in the tests and the browser preview: keep what is installed). */
export function loadHelp(): Promise<boolean> {
  if (hostHelp) {
    const h = hostHelp;
    loading ??= Promise.resolve(installHelp(h.pkg, h.authored));
    return loading;
  }
  const b = bound();
  if (!b?.HelpPackage) return Promise.resolve(false);
  loading ??= b
    .HelpPackage()
    .then((p) => installHelp(p))
    .catch(() => installHelp(undefined));
  return loading;
}
