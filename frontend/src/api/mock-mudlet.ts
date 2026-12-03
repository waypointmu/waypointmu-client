// The browser mock of Mudlet mode and packages (api/mudlet.ts): a package list per world, install
// questions answered through the consent dialog, and a small Mudlet repository.
import type { MudletEvents, PackageAction, PackageConsent, PackageInfo, RepoListing } from './mudlet';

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

export class MockMudlet {
  private byWorld = new Map<string, PackageInfo[]>();
  private next = 0;
  private waiting = new Map<number, { q: PackageConsent; done: (yes: boolean) => void }>();

  constructor(private readonly emit: Emit) {}

  private list(world: string): PackageInfo[] {
    let l = this.byWorld.get(world);
    if (!l) {
      l = [];
      this.byWorld.set(world, l);
    }
    return l;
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

  async install(world: string, arg: string): Promise<string> {
    if (!world) throw new Error('open a world first: packages are installed into a world');
    const name = (arg.split(/[\\/]/).pop() ?? arg).replace(/\.(mpackage|zip|xml|wpk)$/i, '');
    if (!(await this.ask(world, name, arg, 1024))) return `% ${name} was not installed.`;
    const l = this.list(world).filter((p) => p.name !== name);
    l.push({
      name,
      title: name,
      kind: 'mudlet',
      version: '1.0',
      origin: arg.includes('/') ? 'file' : 'mudlet-repo',
      source: arg,
      path: `~/.wpmu/mudlet/${world}/packages/${name}`,
      enabled: true,
      grants: [],
      running: { scripts: 1 },
      installed: Date.now(),
    });
    this.byWorld.set(world, l);
    this.emit('packages', { world });
    return `% ${name} installed in ${world}.`;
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

  packages(world: string): PackageInfo[] {
    return this.list(world).map((p) => ({ ...p }));
  }

  action(world: string, action: PackageAction, name: string): string {
    const l = this.list(world);
    const p = l.find((x) => x.name === name);
    if (!p) throw new Error(`${name} is not installed in ${world}`);
    switch (action) {
      case 'enable':
        p.enabled = true;
        p.running = { scripts: 1 };
        break;
      case 'disable':
        p.enabled = false;
        p.running = {};
        break;
      case 'uninstall':
        this.byWorld.set(
          world,
          l.filter((x) => x !== p),
        );
        break;
      default:
        break;
    }
    this.emit('packages', { world });
    return `% ${name}: ${action} done.`;
  }

  repo(world: string): RepoListing {
    const have = new Map(this.list(world).map((p) => [p.name.toLowerCase(), p.version ?? '?']));
    return {
      ...REPO,
      fetched: Date.now(),
      packages: REPO.packages.map((p) => ({ ...p, installed: have.get(p.name.toLowerCase()) })),
    };
  }
}
