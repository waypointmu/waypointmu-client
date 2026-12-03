// The mock engine's libraries, extensions and Script log (Preferences > Scripting and Extensions),
// as app_scripting.go answers them: cmcp-0.2 and wpmu-ui installed from ~/.wpmu/libs, switches
// global and per world, a development folder, and a Script log the tests can add to.
import type { ExtView, LibEntry, ScriptLogEntry, ScriptingAPI } from './scripting';

const LIBS: LibEntry[] = [
  {
    id: 'tf-lib',
    range: '^5.0.8',
    version: '5.0.8',
    dir: '~/.wpmu/libs/tf-lib/5.0.8',
    source: '~/.wpmu/libs',
    signed: true,
    installed: true,
  },
  {
    id: 'cmcp-0.2',
    range: '^0.4.0',
    version: '0.4.0',
    dir: '~/.wpmu/libs/cmcp-0.2/0.4.0',
    source: '~/.wpmu/libs',
    signed: true,
    installed: true,
  },
  {
    id: 'wpmu-ui',
    range: '^0.1.0',
    version: '0.1.0',
    dir: '~/.wpmu/libs/wpmu-ui/0.1.0',
    source: '~/.wpmu/libs',
    signed: true,
    installed: true,
  },
  { id: 'mudlet-lua', range: '^4.22.1', version: '', dir: '', source: '', signed: false, installed: false },
];

const ABOUT: Record<string, string> = {
  'cmcp-0.2': "The CMCP 0.2 client: a game's CMCP screen (gauges, maps, panels) drawn above the text",
  'wpmu-ui': 'The widget toolkit JavaScript and CMCP screens draw with',
};

export class MockScripting implements ScriptingAPI {
  private libs: LibEntry[] = LIBS.map((l) => ({ ...l }));
  global: Record<string, boolean> = {};
  worlds: Record<string, Record<string, boolean>> = {};
  dev: Record<string, string> = {};
  log: ScriptLogEntry[] = [];
  /** the worlds where cmcp-0.2 runs (tests) */
  running = new Set<string>();
  /** the registry's newest releases (tests) */
  latest: Record<string, string> = { 'cmcp-0.2': '0.4.1' };

  constructor(private onChange: (id: string) => void = () => undefined) {}

  private enabled(world: string, id: string): boolean {
    const own = this.worlds[world]?.[id];
    if (world && own !== undefined) return own;
    return this.global[id] ?? true;
  }

  async libraries(): Promise<LibEntry[]> {
    return this.libs.map((l) => ({ decision: 'ask', autoUpdate: 'ask', ...l }));
  }
  async setLibDecision(id: string, decision: string): Promise<void> {
    const l = this.libs.find((x) => x.id === id);
    if (l) l.decision = decision;
  }
  async setLibAutoUpdate(id: string, v: string): Promise<void> {
    for (const l of this.libs) if (!id || l.id === id) l.autoUpdate = v;
  }
  async checkLibraryUpdates(): Promise<LibEntry[]> {
    return this.libs.map((l) => {
      const latest = this.latest[l.id] ?? (l.version || undefined);
      return { ...l, latest, update: !!latest && l.installed && latest !== l.version };
    });
  }
  async updateLibraries(): Promise<string[]> {
    const out = Object.entries(this.latest).map(
      ([id, v]) => `Installed ${id} ${v} in ~/.wpmu/libs/${id}/${v}`,
    );
    for (const [id, v] of Object.entries(this.latest)) {
      const l = this.libs.find((x) => x.id === id);
      if (l) l.version = v;
    }
    return out;
  }
  async libFolder(): Promise<string> {
    return '~/.wpmu/libs';
  }
  async scriptLog(): Promise<ScriptLogEntry[]> {
    return this.log.map((e) => ({ ...e }));
  }
  async clearScriptLog(): Promise<void> {
    this.log = [];
  }
  async extensions(worldId: string): Promise<ExtView[]> {
    return ['cmcp-0.2', 'wpmu-ui'].map((id) => {
      const lib = this.libs.find((l) => l.id === id);
      const dev = this.dev[id];
      const enabled = this.enabled(worldId, id);
      const own = this.worlds[worldId]?.[id];
      const running = !!worldId && enabled && this.running.has(worldId);
      return {
        id,
        version: dev ? '' : (lib?.version ?? ''),
        description: ABOUT[id] ?? '',
        dir: dev || (lib?.dir ?? ''),
        source: dev ? 'development folder' : '~/.wpmu/libs',
        signed: !dev,
        signer: dev ? undefined : 'WaypointMU registry',
        dev: !!dev,
        running,
        grants: id === 'cmcp-0.2' && running ? ['gmcp:Char (automatic)', 'gmcp:Cobra (automatic)'] : [],
        enabled,
        global: this.global[id] ?? true,
        override: worldId && own !== undefined ? own : undefined,
        note:
          id === 'cmcp-0.2' && !enabled
            ? worldId
              ? `CMCP is off in ${worldId}: no CMCP screen there.`
              : 'CMCP is off in every world without its own switch: no CMCP screen there.'
            : undefined,
        permissions: id === 'cmcp-0.2' ? ['gmcp:Cobra', 'gmcp:Sound', 'fetch:game-packs', 'ui:world'] : [],
        starts: true,
      };
    });
  }
  async setExtension(worldId: string, id: string, state: 'on' | 'off' | 'default'): Promise<void> {
    if (state === 'default') {
      if (!worldId) throw new Error('the global switch has no default');
      if (this.worlds[worldId]) delete this.worlds[worldId][id];
    } else if (worldId) {
      this.worlds[worldId] = { ...(this.worlds[worldId] ?? {}), [id]: state === 'on' };
    } else {
      this.global[id] = state === 'on';
    }
    this.onChange(id);
  }
  async reloadExtension(_worldId: string, id: string): Promise<void> {
    if (id !== 'cmcp-0.2' && id !== 'wpmu-ui') throw new Error(`no extension ${id}`);
    this.onChange(id);
  }
  async setExtensionDev(id: string, dir: string): Promise<void> {
    if (dir) this.dev[id] = dir;
    else delete this.dev[id];
    this.onChange(id);
  }
}
