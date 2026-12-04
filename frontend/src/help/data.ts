import type { HelpTopic, HelpTopicsFile, SearchEntry, SearchIndexFile } from './types';

// The help content is not bundled: the window builds it at run time from the installed help package (load.ts) and
// installs it here; the tests install the topics build-help.mjs made from the fixture (tests/setup.ts). The exports are
// live bindings: they change when setHelpData runs.
export let TOPICS: readonly HelpTopic[] = [];
export let ALIASES: Readonly<Record<string, string>> = {};
export let COMMANDS: Readonly<Record<string, string>> = {};
export let SEARCH_ENTRIES: readonly SearchEntry[] = [];

let byId = new Map<string, HelpTopic>();
export { HOME_ID } from './home';

/** Install the help content (from load.ts at run time, from the generated fixture build in the tests). */
export function setHelpData(topicsFile: HelpTopicsFile, indexFile: SearchIndexFile): void {
  TOPICS = topicsFile.topics;
  ALIASES = topicsFile.aliases;
  COMMANDS = topicsFile.commands;
  SEARCH_ENTRIES = indexFile.entries;
  byId = new Map(TOPICS.map((t) => [t.id, t]));
}

export const getTopic = (id: string): HelpTopic | undefined => byId.get(id);

export function childrenOf(id: string): HelpTopic[] {
  return TOPICS.filter((t) => t.parent === id);
}

/** Ancestors from the root down to (not including) the topic. */
export function ancestorsOf(id: string): HelpTopic[] {
  const out: HelpTopic[] = [];
  let cur = byId.get(id);
  while (cur && cur.parent) {
    const p = byId.get(cur.parent);
    if (!p) break;
    out.unshift(p);
    cur = p;
  }
  return out;
}
