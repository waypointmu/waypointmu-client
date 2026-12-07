// The browser mock of Mudlet mode and packages (api/mudlet.ts): one package library with
// activations per world (waypointmu docs/design/25), install questions answered through the
// consent dialog, the client extensions (the built-in cmcp-0.2 in every world), and a small
// Mudlet repository. Attached worlds ("@relay/...") are this computer's like any other; their
// activations wait for local relayed scripts, as in the real engine.
import type {
  LibraryItem,
  LibraryOp,
  LibWorld,
  MudletEvents,
  PackageAction,
  PackageConsent,
  PackageInfo,
  PackageUpdate,
  PkgSettingField,
  PkgSettingsView,
  PkgVersion,
  RepoListing,
  WorldPackages,
  WorldPkg,
} from './mudlet';

type Emit = <E extends keyof MudletEvents>(event: E, payload: MudletEvents[E]) => void;

const REPO: RepoListing = {
  updated: '2026-11-30',
  fetched: 0,
  packages: [
    {
      name: 'echo',
      title: 'Echo',
      author: 'Mudlet',
      version: '1.0',
      description: 'Echoes what you type.',
      icon: false,
      page: 'https://packages.mudlet.org/packages/echo',
    },
    {
      name: 'GUIFlex',
      title: 'GUIFlex',
      author: 'Mudlet community',
      version: '2.3',
      description: 'A flexible Geyser interface.',
      icon: false,
      page: 'https://packages.mudlet.org/packages/guiflex',
    },
  ],
};

interface Act {
  world: string;
  enabled: boolean;
  rule?: boolean;
  adoptedFrom?: string[];
  /** the version the world runs (default: the entry's newest) */
  version?: string;
}

interface Entry {
  id: string;
  kind: string;
  lang?: string;
  version: string;
  scope: string;
  scopes: string[];
  trust: string;
  origin: string;
  source: string;
  originWorlds: string[];
  acts: Act[];
  suspended: boolean;
  autoAdd?: { all: boolean; gameTypes: string[]; excluded: string[] };
  global?: { on: boolean; excluded: string[]; included: string[] };
  globalApproved?: number;
  builtin?: boolean;
  starts?: boolean;
  installed: number;
  /** earlier versions still in the library, oldest first */
  older?: string[];
  pinned?: string;
  linked?: boolean;
  /** what an update would fetch */
  next?: string;
}

const attached = (w: string): boolean => w.startsWith('@') && w.includes('/');

const extension = (id: string, version: string, builtin: boolean): Entry => ({
  id,
  kind: 'extension',
  lang: 'js',
  version,
  scope: builtin ? 'world' : 'global',
  scopes: [builtin ? 'world' : 'global'],
  trust: builtin ? 'official' : 'user',
  origin: builtin ? '~/.wpmu/libs' : 'registry',
  source: builtin ? '~/.wpmu/libs' : 'registry',
  originWorlds: [],
  acts: [],
  suspended: false,
  global: { on: true, excluded: [], included: [] },
  builtin: builtin || undefined,
  starts: true,
  installed: 0,
});

export class MockMudlet {
  private lib = new Map<string, Entry>();
  private next = 0;
  private waiting = new Map<number, { q: PackageConsent; done: (yes: boolean) => void }>();
  /** Packages a relay runs for an attached world (read only): tests put them here. */
  readonly relay = new Map<string, PackageInfo[]>();

  constructor(private readonly emit: Emit) {
    this.lib.set('cmcp-0.2', extension('cmcp-0.2', '0.2.7', true));
    this.lib.set('notes-ext', extension('notes-ext', '0.4.1', false));
  }

  private entry(id: string): Entry {
    const e = [...this.lib.values()].find((x) => x.id.toLowerCase() === id.toLowerCase());
    if (!e) throw new Error(`no package "${id}" in the library`);
    return e;
  }

  private ask(world: string, name: string, source: string, size: number): Promise<boolean> {
    const q: PackageConsent = {
      id: ++this.next,
      world,
      title: `Install the Mudlet package "${name}"?`,
      warn: 'Mudlet packages are not signed: it runs with the rights every Mudlet script has in this world.',
      lines: [`from: ${source}`, `size: ${size} bytes`],
      kind: 'mudlet',
      name,
      source,
      sha256: '0'.repeat(64),
      size,
    };
    return new Promise((resolve) => {
      this.waiting.set(q.id, { q, done: resolve });
      this.emit('package.consent', q);
    });
  }

  private changed(world = ''): void {
    this.emit('packages', { world });
  }

  async install(world: string, arg: string): Promise<string> {
    if (!world) throw new Error('open a world first: packages are installed into a world');
    const name = (arg.split(/[\\/]/).pop() ?? arg).replace(/\.(mpackage|zip|xml|wpk)$/i, '');
    if (!(await this.ask(world, name, arg, 1024))) return `% ${name} was not installed.`;
    let e = [...this.lib.values()].find((x) => x.id.toLowerCase() === name.toLowerCase());
    if (!e) {
      e = {
        id: name,
        kind: 'mudlet',
        version: '1.0',
        scope: 'world',
        scopes: ['world', 'global'],
        trust: 'user',
        origin: arg.includes('/') ? 'file' : 'mudlet-repo',
        source: arg,
        originWorlds: [],
        acts: [],
        suspended: false,
        installed: Date.now(),
      };
      this.lib.set(name, e);
    }
    const a = e.acts.find((x) => x.world === world);
    if (a) a.enabled = true;
    else e.acts.push({ world, enabled: true });
    this.changed(world);
    return `% ${name} installed in ${world}.`;
  }

  /** A game's package (tests, demos): world scope, trust game, active only in the world that delivered it. */
  addGamePackage(world: string, id: string): void {
    this.lib.set(id, {
      id,
      kind: 'wpk',
      lang: 'lua',
      version: '2.1.0',
      scope: 'world',
      scopes: ['world'],
      trust: 'game',
      origin: 'game',
      source: `the game of ${world}`,
      originWorlds: [world],
      acts: [{ world, enabled: true }],
      suspended: false,
      installed: Date.now(),
    });
    this.changed(world);
  }

  /** A package with version history (tests, demos): each world runs the version given. */
  addVersionedPackage(
    id: string,
    o: {
      version: string;
      older?: string[];
      next?: string;
      linked?: boolean;
      worlds?: Record<string, string>;
    },
  ): void {
    this.lib.set(id, {
      id,
      kind: 'mudlet',
      version: o.version,
      scope: 'world',
      scopes: ['world', 'global'],
      trust: 'user',
      origin: o.linked ? 'link' : 'mudlet-repo',
      source: id,
      originWorlds: [],
      acts: Object.entries(o.worlds ?? {}).map(([world, version]) => ({ world, version, enabled: true })),
      suspended: false,
      installed: Date.now(),
      older: o.older,
      next: o.next,
      linked: o.linked,
    });
    this.changed();
  }

  /** engine.PkgVersion, in short. */
  private ver(e: Entry, a: Act): PkgVersion {
    const running = a.version ?? e.version;
    const all = [...(e.older ?? []), e.version];
    const to = all[all.indexOf(running) - 1];
    return {
      running,
      pinned: e.pinned,
      linked: e.linked,
      enabled: a.enabled,
      updateNo: e.linked
        ? 'A linked folder has nothing to download. Reload picks up your edits.'
        : e.pinned
          ? `Pinned to ${e.pinned}. Unpin it to update.`
          : undefined,
      reloadNo: !a.enabled
        ? 'Not active in this world. Activate it first.'
        : e.suspended
          ? 'Suspended everywhere. Resume it first.'
          : undefined,
      pinNo: e.linked ? "A linked folder always runs the folder's files." : undefined,
      rollbackTo: to,
      rollbackNo: to
        ? undefined
        : 'No earlier version is in the library (a version goes when nothing uses it).',
      resetsData: !!to && e.kind === 'mudlet',
    };
  }

  private async update(e: Entry, a: Act): Promise<string> {
    const running = a.version ?? e.version;
    if (e.linked) return `% ${e.id} reloaded from ${e.source}.`;
    if (e.pinned) return `% ${e.id} is pinned to ${e.pinned}; /package pin ${e.id} off lets it update.`;
    if (!e.next || e.next === running) return `% ${e.id} ${running} is the repository's newest.`;
    if (!(await this.ask(a.world, e.id, e.source, 2048)))
      throw new Error(`not installed: ${e.id} was declined`);
    if (e.version !== e.next) {
      e.older = [...(e.older ?? []), e.version];
      e.version = e.next;
    }
    a.version = e.next;
    a.enabled = true;
    this.changed(a.world);
    return `% Installed the Mudlet package ${e.id} ${e.next} in ${a.world}.`;
  }

  async updateAll(world: string): Promise<PackageUpdate[]> {
    const out: PackageUpdate[] = [];
    for (const { e, a } of this.worldActs(world)) {
      try {
        out.push({ id: e.id, message: await this.update(e, a) });
      } catch (x) {
        out.push({ id: e.id, error: (x as Error).message });
      }
    }
    return out;
  }

  /** The version operations of libraryOp; update waits for the install question. */
  async versionOp(o: LibraryOp): Promise<string> {
    const e = this.entry(o.id);
    const a = e.acts.find((x) => x.world === o.world);
    if (o.op === 'pin') {
      e.pinned = o.arg === 'off' ? undefined : o.arg || (a?.version ?? e.version);
      this.changed(o.world);
      return e.pinned
        ? `% ${e.id} is pinned to ${e.pinned}: updates leave it alone.`
        : `% ${e.id} is no longer pinned; /package update ${e.id} brings it up to date.`;
    }
    if (!a) throw new Error(`no package "${e.id}" in ${o.world} (/package list)`);
    if (o.op === 'update') return this.update(e, a);
    if (o.op === 'reload') return `% ${e.id} reloaded from ${e.source}.`;
    const to = this.ver(e, a).rollbackTo;
    if (!to) throw new Error(`no earlier version of ${e.id} is in the library`);
    a.version = to;
    e.pinned = to;
    this.changed(o.world);
    return `% ${e.id} runs version ${to} in ${a.world}. It is pinned there (/package pin ${e.id} off).`;
  }

  answer(id: number, yes: boolean): void {
    const w = this.waiting.get(id);
    if (!w) throw new Error('that question was already answered');
    this.waiting.delete(id);
    w.done(yes);
  }

  pending(): PackageConsent[] {
    return [...this.waiting.values()].map((w) => w.q);
  }

  private actState(e: Entry, a: Act): Pick<LibWorld, 'state' | 'why'> {
    if (!a.enabled) return { state: 'inactive' };
    if (e.suspended) return { state: 'waiting', why: 'the package is suspended everywhere' };
    return { state: 'running' };
  }

  /** The world's activations in order. */
  private worldActs(world: string): { e: Entry; a: Act }[] {
    const out: { e: Entry; a: Act }[] = [];
    for (const e of this.lib.values()) {
      const a = e.acts.find((x) => x.world === world);
      if (a) out.push({ e, a });
    }
    return out;
  }

  packages(world: string): PackageInfo[] {
    return this.worldActs(world).map(({ e, a }) => ({
      name: e.id,
      title: e.id,
      kind: e.kind,
      version: e.version,
      origin: e.origin,
      source: e.source,
      path: `~/.wpmu/packages/library/${e.id}/${e.version}`,
      enabled: a.enabled,
      grants: [],
      running: (a.enabled && !e.suspended ? { scripts: 1 } : {}) as Record<string, number>,
      installed: e.installed,
    }));
  }

  action(world: string, action: PackageAction, name: string): string {
    const e = this.entry(name);
    const a = e.acts.find((x) => x.world === world);
    if (!a) throw new Error(`${name} is not installed in ${world}`);
    switch (action) {
      case 'enable':
        a.enabled = true;
        break;
      case 'disable':
        a.enabled = false;
        break;
      case 'uninstall':
        e.acts = e.acts.filter((x) => x !== a);
        if (e.acts.length === 0 && !e.global) this.lib.delete(e.id);
        break;
      default:
        break;
    }
    this.changed(world);
    return `% ${name}: ${action} done.`;
  }

  library(worlds: string[]): LibraryItem[] {
    const out: LibraryItem[] = [];
    for (const e of this.lib.values()) {
      const lw: LibWorld[] = e.acts.map((a) => {
        const order = this.worldActs(a.world);
        return {
          world: a.world,
          ...this.actState(e, a),
          position: order.findIndex((x) => x.e === e) + 1,
          of: order.length,
          rule: a.rule,
          adoptedFrom: a.adoptedFrom,
          trust: a.adoptedFrom ? 'user' : e.trust,
          attached: attached(a.world),
          ver: e.kind === 'extension' ? undefined : this.ver(e, a),
        };
      });
      const activeIn = e.acts.filter((a) => a.enabled).map((a) => a.world);
      if (e.kind === 'extension' && e.global?.on) {
        for (const w of worlds) if (!e.global.excluded.includes(w)) activeIn.push(w);
      }
      const parts: string[] = [];
      if (e.global && (e.global.on || e.global.included.length)) {
        let w = e.id === 'cmcp-0.2' ? 'every world' : 'client-wide';
        if (e.global.excluded.length) w += ` (not ${e.global.excluded.join(', ')})`;
        parts.push(w);
      }
      if (e.kind !== 'extension' && activeIn.length) parts.push(activeIn.join(', '));
      if (e.autoAdd && (e.autoAdd.all || e.autoAdd.gameTypes.length))
        parts.push(
          `rule: ${e.autoAdd.all ? 'every world' : `every ${e.autoAdd.gameTypes.join(', ')} world`}`,
        );
      const state = e.suspended ? 'suspended' : parts.length ? 'active' : 'installed';
      const waiting = lw.find((w) => w.state === 'waiting');
      out.push({
        id: e.id,
        title: e.id,
        kind: e.kind,
        lang: e.lang,
        version: e.version,
        scope: e.scope,
        scopes: [...e.scopes],
        trust: e.trust,
        origin: e.origin,
        source: e.source,
        builtin: e.builtin,
        state,
        stateText: e.suspended
          ? 'Suspended (by you)'
          : state === 'active'
            ? waiting
              ? `Waiting in ${waiting.world}: ${waiting.why ?? ''}`
              : 'Running'
            : 'Installed, not active',
        where: parts.length ? parts.join('; ') : 'not active',
        activeIn,
        worlds: lw,
        global: e.global ? { ...e.global, excluded: [...e.global.excluded] } : undefined,
        autoAdd: e.autoAdd ? { ...e.autoAdd } : undefined,
        originWorlds: [...e.originWorlds],
        globalApproved: e.globalApproved,
        versions: [...(e.older ?? []), e.version],
        pinned: e.pinned,
        linked: e.linked,
        canWorld: e.scopes.includes('world'),
        canGlobal: e.trust !== 'game' && e.scopes.includes('global'),
        starts: e.starts,
        installed: e.installed,
      });
    }
    return out;
  }

  libraryOp(o: LibraryOp): string {
    const e = this.entry(o.id);
    const w = o.world ?? '';
    const ext = e.kind === 'extension';
    switch (o.op) {
      case 'activate': {
        if (ext && e.global) {
          e.global.excluded = e.global.excluded.filter((x) => x !== w);
          break;
        }
        if (e.suspended) throw new Error(`${e.id} is suspended everywhere; resume it first`);
        const a = e.acts.find((x) => x.world === w);
        if (a) a.enabled = true;
        else
          e.acts.push({
            world: w,
            enabled: true,
            adoptedFrom:
              e.originWorlds.length && !e.originWorlds.includes(w) ? [...e.originWorlds] : undefined,
          });
        break;
      }
      case 'deactivate':
        if (ext && e.global) e.global.excluded.push(w);
        else e.acts.forEach((a) => a.world === w && (a.enabled = false));
        break;
      case 'remove':
        e.acts = e.acts.filter((a) => a.world !== w);
        if (e.autoAdd) e.autoAdd.excluded.push(w);
        break;
      case 'uninstall':
        if (ext) throw new Error(`${e.id} is a client extension`);
        this.lib.delete(e.id);
        break;
      case 'suspend':
        if (ext) throw new Error(`${e.id} is a client extension`);
        e.suspended = true;
        break;
      case 'resume':
        e.suspended = false;
        break;
      case 'autoadd': {
        const a = (o.arg ?? 'off').toLowerCase();
        const excluded = e.autoAdd?.excluded ?? [];
        e.autoAdd =
          a === 'off'
            ? undefined
            : a === 'all'
              ? { all: true, gameTypes: [], excluded }
              : { all: false, gameTypes: a.split(','), excluded };
        break;
      }
      case 'autoadd-exclude':
      case 'autoadd-include':
        if (e.autoAdd)
          e.autoAdd.excluded =
            o.op === 'autoadd-exclude'
              ? [...e.autoAdd.excluded, w]
              : e.autoAdd.excluded.filter((x) => x !== w);
        break;
      case 'global-on':
        e.global = { ...(e.global ?? { excluded: [], included: [] }), on: true };
        break;
      case 'global-off':
        if (e.global) e.global.on = false;
        break;
      case 'global-exclude':
        if (e.global && !e.global.excluded.includes(w)) e.global.excluded.push(w);
        break;
      case 'global-include':
        if (e.global) e.global.excluded = e.global.excluded.filter((x) => x !== w);
        break;
      case 'scope':
        if (o.arg === 'global' && !o.approved) throw new Error('client-wide needs your approval');
        e.scope = o.arg ?? e.scope;
        // a re-activation, as the engine's Manager.Rescope: client-wide stops it in its worlds
        if (o.arg === 'global') {
          e.globalApproved = Date.now();
          e.acts.forEach((a) => (a.enabled = false));
          e.global = { ...(e.global ?? { excluded: [], included: [] }), on: true };
        } else if (e.global) e.global = undefined;
        break;
      case 'order': {
        const order = this.worldActs(w);
        const i = order.findIndex((x) => x.e === e);
        const to = Math.max(0, Math.min(order.length - 1, (o.pos ?? 1) - 1));
        if (i >= 0) {
          const [it] = order.splice(i, 1);
          order.splice(to, 0, it);
          // the library is one Map: rebuild it in the world's new order
          const rest = [...this.lib.values()].filter((x) => !order.some((y) => y.e === x));
          this.lib = new Map([...order.map((x) => x.e), ...rest].map((x) => [x.id, x]));
        }
        break;
      }
      default:
        break;
    }
    this.changed(w);
    return `% ${e.id}: ${o.op} done.`;
  }

  worldPackages(world: string): WorldPackages {
    const out: WorldPackages = { world, packages: [], every: [], extensions: [], attached: attached(world) };
    for (const it of this.library([world])) {
      const lw = it.worlds.find((x) => x.world === world);
      const row: WorldPkg = {
        id: it.id,
        title: it.title,
        kind: it.kind,
        lang: it.lang,
        version: lw?.ver?.running ?? it.version,
        ver: lw?.ver,
        state: lw?.state ?? 'running',
        why: lw?.why,
        rule: lw?.rule,
        adoptedFrom: lw?.adoptedFrom,
        trust: lw?.trust ?? it.trust,
      };
      if (lw) out.packages.push(row);
      else if (it.global?.on) {
        row.excluded = it.global.excluded.includes(world);
        if (row.excluded) row.state = 'excluded';
        if (it.id === 'cmcp-0.2') out.every.push(row);
        else out.extensions.push(row);
      }
    }
    return out;
  }

  adoptionNotice(world: string, id: string): string {
    const e = this.entry(id);
    if (!e.originWorlds.length || e.originWorlds.includes(world)) return '';
    return `This package was delivered by the game of world ${e.originWorlds.join(', ')} for that game; it may not work here.`;
  }

  /** Declared settings per package (the engine's manifest settings, 25 phase H); values per world. */
  readonly settingSpecs = new Map<string, Omit<PkgSettingField, 'value' | 'isSet' | 'world'>[]>([
    [
      'notes-ext',
      [
        { key: 'enabled', type: 'bool', default: true, label: 'Take notes' },
        {
          key: 'max',
          type: 'int',
          default: 100,
          label: 'Notes kept',
          min: 1,
          max: 1000,
          help: 'Older notes are dropped.',
        },
        { key: 'ratio', type: 'number', default: 0.5, label: 'Ratio', min: 0, max: 1 },
        { key: 'title', type: 'string', default: 'Notes', label: 'Window title' },
        { key: 'side', type: 'choice', default: 'right', label: 'Side', choices: ['left', 'right'] },
        { key: 'ink', type: 'colour', default: '#336699', label: 'Ink' },
        {
          key: 'token',
          type: 'string',
          label: 'API token',
          secret: true,
          help: 'Kept on this computer only.',
        },
        { key: 'mode', type: 'string', default: 'quiet', label: 'Mode in this world', perWorld: true },
      ],
    ],
  ]);
  private settingValues = new Map<string, Record<string, boolean | number | string>>();

  packageSettings(world: string, id: string): PkgSettingsView {
    const e = this.entry(id);
    const view: PkgSettingsView = { id: e.id, kind: e.kind, scope: e.scope, world, fields: [] };
    if (e.kind === 'mudlet') return { ...view, note: 'This package keeps its settings itself (its files).' };
    const specs = this.settingSpecs.get(e.id) ?? [];
    if (!specs.length) return { ...view, note: 'This package declares no settings.' };
    for (const s of specs) {
      const place = e.scope === 'global' && !s.perWorld ? '' : world;
      const vals = this.settingValues.get(`${place}|${e.id}`) ?? {};
      const isSet = s.key in vals;
      const f: PkgSettingField = { ...s, world: place, isSet, value: isSet ? vals[s.key] : s.default };
      if (s.secret) {
        delete f.value;
        delete f.default;
      }
      view.fields.push(f);
    }
    return view;
  }

  setPackageSetting(world: string, id: string, key: string, text: string): PkgSettingsView {
    const e = this.entry(id);
    const s = (this.settingSpecs.get(e.id) ?? []).find((x) => x.key.toLowerCase() === key.toLowerCase());
    if (!s) throw new Error(`${e.id} has no setting ${key}`);
    let v: boolean | number | string = text;
    if (s.type === 'bool') {
      if (!/^(true|false|on|off|yes|no|1|0)$/i.test(text)) throw new Error(`${s.key}: want true or false`);
      v = /^(true|on|yes|1)$/i.test(text);
    } else if (s.type === 'int' || s.type === 'number') {
      v = Number(text);
      if (!Number.isFinite(v) || (s.type === 'int' && !Number.isInteger(v)))
        throw new Error(`${s.key}: want a number`);
      if ((s.min !== undefined && v < s.min) || (s.max !== undefined && v > s.max))
        throw new Error(`${s.key}: between ${s.min} and ${s.max}`);
    } else if (s.type === 'choice' && !(s.choices ?? []).includes(text)) {
      throw new Error(`${s.key}: one of ${(s.choices ?? []).join(', ')}`);
    } else if (s.type === 'colour' && !/^#[0-9a-f]{6}$/i.test(text)) {
      throw new Error(`${s.key}: a colour #rrggbb`);
    }
    const place = e.scope === 'global' && !s.perWorld ? '' : world;
    const k = `${place}|${e.id}`;
    this.settingValues.set(k, { ...(this.settingValues.get(k) ?? {}), [s.key]: v });
    return this.packageSettings(world, id);
  }

  resetPackageSettings(world: string, id: string, keys: string[]): PkgSettingsView {
    const e = this.entry(id);
    for (const place of [world, '']) {
      const k = `${place}|${e.id}`;
      const vals = { ...(this.settingValues.get(k) ?? {}) };
      if (!keys.length) this.settingValues.delete(k);
      else {
        for (const key of keys) delete vals[key];
        this.settingValues.set(k, vals);
      }
    }
    return this.packageSettings(world, id);
  }

  /** The worlds with activations (the engine adds the saved worlds and sessions). */
  worldsWithPackages(): string[] {
    const s = new Set<string>();
    for (const e of this.lib.values()) for (const a of e.acts) s.add(a.world);
    return [...s];
  }

  repo(world: string): RepoListing {
    const have = new Map(this.packages(world).map((p) => [p.name.toLowerCase(), p.version ?? '?']));
    return {
      ...REPO,
      fetched: Date.now(),
      packages: REPO.packages.map((p) => ({ ...p, installed: have.get(p.name.toLowerCase()) })),
    };
  }
}
