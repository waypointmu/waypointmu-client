// Packages (waypointmu pkg/mpkg through app_mudlet.go and internal/engine library.go): the install
// question every install puts to the player first, the app-wide Package Manager (waypointmu
// docs/design/25 5.1: the whole library, client extensions included, with each package's page),
// the client-level prompt (7.2), and the browser of Mudlet's package repository. Everything
// installs on this computer, for attached (relayed) worlds too (5.3); what a relay itself runs is
// listed read only, with "Install on this computer".
import { useCallback, useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from './Dialog';
import { useSessions, useUi } from '../../state/stores';
import { openExternal } from '../../api/wails';
import { SHOW_MUDLET } from '../../lib/features';
import { hostHidesPackageAction, isWebApp, packagesWhere } from '../../lib/host';
import type {
  LibraryItem,
  LibraryOp,
  PackageConsent,
  PackageData,
  PackageInfo,
  PackageWhere,
  RepoListing,
  RepoPackage,
} from '../../api/mudlet';
import { isAttachedWorld, PACKAGE_FILE } from '../../api/mudlet';
import './packages.css';
import { PackageSettingsSection } from './PackageSettings';
import { Ask, UpdateAll, VersionControls, type Question } from './PackageVersion';

// ---------------------------------------------------------------- the install question

interface ConsentStore {
  queue: PackageConsent[];
  /** questions the player closed without answering: they wait behind the world's banner */
  deferred: number[];
  later(id: number): void;
  review(id: number): void;
  add(q: PackageConsent): void;
  remove(id: number): void;
  set(qs: PackageConsent[]): void;
}

export const usePackageConsents = create<ConsentStore>((set, get) => ({
  queue: [],
  deferred: [],
  later: (id) => set({ deferred: [...get().deferred.filter((x) => x !== id), id] }),
  review: (id) => set({ deferred: get().deferred.filter((x) => x !== id) }),
  add: (q) => {
    if (!get().queue.some((x) => x.id === q.id)) set({ queue: [...get().queue, q] });
  },
  remove: (id) => set({ queue: get().queue.filter((q) => q.id !== id) }),
  set: (qs) => set({ queue: [...qs], deferred: [] }),
}));

const bytes = (n: number): string =>
  n >= 1 << 20
    ? `${(n / (1 << 20)).toFixed(1)} MiB`
    : n >= 1024
      ? `${(n / 1024).toFixed(1)} KiB`
      : `${n} bytes`;

/** A button's label from what an answer does: "Use Mudlet's own Lua library (download ...)" is "Use Mudlet's own Lua library". */
export function buttonLabel(text: string | undefined, fallback: string): string {
  const t = (text ?? '').trim();
  if (!t) return fallback;
  const i = t.indexOf(' (');
  return i > 0 ? t.slice(0, i) : t;
}

/** The install question: unsigned, where from, size and sha256 said plainly; nothing is installed without Yes. */
export function PackageConsentHost() {
  const engine = useUi((s) => s.engine);
  const q = usePackageConsents((s) => s.queue.find((x) => !s.deferred.includes(x.id)));
  useEffect(() => {
    if (!engine) return;
    const off = engine.on('package.consent', (p) =>
      usePackageConsents.getState().add({ ...p, lines: p.lines ?? [] }),
    );
    const offGone = engine.on('package.consent.gone', (p) => usePackageConsents.getState().remove(p.id));
    void engine
      .pendingPackageConsents()
      .then((qs) => qs.forEach((x) => usePackageConsents.getState().add(x)))
      .catch(() => undefined);
    return () => {
      off();
      offGone();
    };
  }, [engine]);
  if (!q) return null;
  const answer = (yes: boolean): void => {
    usePackageConsents.getState().remove(q.id);
    void engine?.answerPackageConsent(q.id, yes).catch(() => undefined);
  };
  // a game's question is answered by its buttons only: Escape, the cross or a click outside must not
  // refuse the game's screens, so it waits behind the world's banner
  const close = (): void => (q.offer ? usePackageConsents.getState().later(q.id) : answer(false));
  const closing = q.offer
    ? 'Closing this dialog decides nothing: Review, above the game’s text, brings it back.'
    : null;
  if (!q.question && q.name === 'developer' && q.kind === 'mudcpk')
    // developer mode's one question (the package manager asks it; there is no second one)
    return (
      <Dialog
        title="Developer mode"
        onClose={() => answer(false)}
        footer={
          <>
            <button type="button" onClick={() => answer(false)} autoFocus>
              Cancel
            </button>
            <button type="button" className="primary" onClick={() => answer(true)}>
              Turn it on
            </button>
          </>
        }
      >
        <div className="pkg-consent" data-testid="developer-question">
          <p className="pkg-consent-title">
            <strong>{q.title}</strong>
          </p>
          <p className="pkg-warn" role="alert">
            {q.warn}
          </p>
        </div>
      </Dialog>
    );
  if (q.question)
    // not an install: a choice whose answers say what they do ('lua-library': which Lua library a
    // Mudlet package runs on; waypointmu 25 4.5), so the buttons carry them
    return (
      <Dialog
        title={
          q.question === 'lua-library' ? 'Which Lua library?' : q.question === 'trust-game' ? "Trust this game's packages?" : 'A package asks'
        }
        onClose={close}
        footer={
          <>
            <button type="button" onClick={() => answer(false)} title={q.no} autoFocus={q.question === 'trust-game'}>
              {buttonLabel(q.no, 'No')}
            </button>
            <button type="button" className="primary" onClick={() => answer(true)} title={q.yes} autoFocus={q.question !== 'trust-game'}>
              {buttonLabel(q.yes, 'Yes')}
            </button>
          </>
        }
      >
        <div className="pkg-consent" data-testid="package-question">
          <p className="pkg-consent-title">
            <strong>{q.title}</strong>
          </p>
          {q.lines.length > 0 && (
            <ul className="pkg-lines">
              {q.lines.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          )}
          <p className="hint">{closing ?? `Closing this dialog answers “${buttonLabel(q.no, 'No')}”.`}</p>
        </div>
      </Dialog>
    );
  const unsigned = q.kind === 'mudlet' || !!q.warn;
  return (
    <Dialog
      title={
        q.offer
          ? 'The game offers a package'
          : q.host
            ? `Install a package on ${q.host}`
            : 'Install a package'
      }
      onClose={close}
      footer={
        <>
          <button type="button" onClick={() => answer(false)} autoFocus>
            No
          </button>
          <button type="button" className="primary" onClick={() => answer(true)}>
            Yes, install it
          </button>
        </>
      }
    >
      <div className="pkg-consent" data-testid="package-consent">
        <p className="pkg-consent-title">
          <strong>{q.title}</strong>
        </p>
        {unsigned && q.kind === 'mudcpk' && (
          <p className="pkg-warn" role="alert">
            {q.warn}
          </p>
        )}
        {unsigned && q.kind !== 'mudcpk' && (
          <p className="pkg-warn" role="alert">
            {q.warn || 'This package is not signed: nobody vouches for what it does.'} It runs in{' '}
            {(q.host && q.hostWorld ? `${q.hostWorld} on ${q.host}` : q.world) || 'this world'} with every
            right a Mudlet script has there.
          </p>
        )}
        {!q.host && q.world.startsWith('@') && (
          <p className="pkg-where" data-testid="consent-where">
            It installs {packagesWhere()} for world {q.world}; nothing is installed on the relay.
          </p>
        )}
        {q.host && (
          <p className="pkg-where" data-testid="consent-where">
            It installs on <strong>{q.host}</strong>, in its world {q.hostWorld || q.world}, where this
            world&rsquo;s scripts run; nothing is installed {packagesWhere()}.
          </p>
        )}
        <dl className="pkg-facts">
          <dt>World</dt>
          <dd>{q.hostWorld && q.host ? `${q.hostWorld} on ${q.host}` : q.world}</dd>
          <dt>From</dt>
          <dd className="pkg-break">{q.source}</dd>
          <dt>Size</dt>
          <dd>{bytes(q.size)}</dd>
          {q.sha256 && (
            <>
              <dt>SHA-256</dt>
              <dd className="pkg-break mono">{q.sha256}</dd>
            </>
          )}
        </dl>
        {q.lines.length > 0 && (
          <ul className="pkg-lines">
            {q.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        )}
        {closing && <p className="hint">{closing}</p>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- shared

const KIND: Record<string, string> = {
  mudlet: 'Mudlet',
  wpk: 'WaypointMU',
  extension: 'Extension',
  lib: 'Library',
  mudcpk: 'Package',
};
const ORIGIN: Record<string, string> = {
  file: 'file',
  url: 'URL',
  'mudlet-repo': 'Mudlet repository',
  registry: 'WaypointMU registry',
  repository: 'a package repository',
  game: 'the game',
  script: 'a script',
  link: 'linked folder',
  rule: 'auto-add rule',
};
const TRUST: Record<string, string> = {
  official: 'official',
  user: 'you installed it',
  game: 'a game sent it',
};

/** "Mudlet", "Extension (JS)", "WaypointMU (TF)". */
function kindText(kind: string, lang?: string): string {
  const k = KIND[kind] ?? kind;
  return lang && kind !== 'mudlet' && !isWebApp() ? `${k} (${lang.toUpperCase()})` : k;
}

const errText = (e: unknown): string => String(e instanceof Error ? e.message : e).replace(/^Error: /, '');
const clean = (m: string): string => m.replace(/^%\s*/, '');

/** The world the install buttons act on by default: the foreground session. */
function useWorld(): string {
  return useSessions((s) => s.fg ?? '');
}

/** Where a world's packages install and run: always this computer (for an attached world: its relay is named). */
export function useWhere(world: string): PackageWhere | null {
  const engine = useUi((s) => s.engine);
  const [where, setWhere] = useState<PackageWhere | null>(null);
  useEffect(() => {
    if (!engine || !world) {
      setWhere(null);
      return;
    }
    let dead = false;
    void engine
      .packageWhere(world)
      .then((w) => {
        if (!dead) setWhere(w);
      })
      .catch(() => {
        if (!dead) setWhere(null);
      });
    return () => {
      dead = true;
    };
  }, [engine, world]);
  return where;
}

/** A world's name for the lists that hold its id (the id itself when it has none). */
function useWorldLabel(): (id: string) => string {
  const worlds = useUi((s) => s.worlds);
  return (id) => worlds.find((x) => x.id === id)?.name || id;
}

/** One line saying where packages go: this computer. */
function WhereLine({ where }: { where: PackageWhere | null }) {
  if (!where) return null;
  return (
    <p className="pkg-where" data-testid="pkg-where">
      {where.text.charAt(0).toUpperCase() + where.text.slice(1)}.
    </p>
  );
}

/** Installs into the world, reporting the outcome as a toast. */
export async function installPackage(world: string, arg: string, origin = ''): Promise<void> {
  const ui = useUi.getState();
  if (!ui.engine) return;
  if (!world) {
    ui.toast('error', 'Open a world first: packages are installed into a world.');
    return;
  }
  try {
    const msg = await ui.engine.packageInstall(world, arg, origin);
    if (msg) ui.toast('info', clean(msg));
  } catch (e) {
    ui.toast('error', errText(e));
  }
}

/** A package file dropped on the window: read and installed into the foreground world (asked first). */
export async function installDroppedPackage(file: File): Promise<void> {
  const ui = useUi.getState();
  const world = useSessions.getState().fg;
  if (!ui.engine) return;
  if (!world) {
    ui.toast('error', `${file.name} is a package: open a world first, packages are installed into a world.`);
    return;
  }
  if (!PACKAGE_FILE.test(file.name)) return;
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  try {
    const msg = await ui.engine.packageInstallData(world, file.name, btoa(bin));
    if (msg) ui.toast('info', clean(msg));
  } catch (e) {
    ui.toast('error', errText(e));
  }
}

// ---------------------------------------------------------------- the Package Manager (app-wide, 25 5.1)

/** What the Package Manager shows when it opens: a world filter (from a world's Packages section) and a package's page. */
interface PkgNav {
  world: string;
  selected: string;
  /** Opens the Package Manager on a world (its filter) or a package's page. */
  open(world?: string, selected?: string): void;
  set(p: Partial<Pick<PkgNav, 'world' | 'selected'>>): void;
}

export const usePkgNav = create<PkgNav>((set) => ({
  world: '',
  selected: '',
  open: (world = '', selected = '') => {
    set({ world, selected });
    useUi.getState().openDialog('packages');
  },
  set: (p) => set(p),
}));

type Show = 'all' | 'client' | 'world' | 'problems';

const problem = (p: LibraryItem): boolean =>
  p.state === 'broken' ||
  p.worlds.some((w) => w.state === 'failed' || w.state === 'breached' || w.state === 'waiting');

/** The library, the known worlds and a reload, kept current by the engine's "packages" events. */
function useLibrary(): {
  items: LibraryItem[] | null;
  worlds: string[];
  err: string;
  reload(): void;
} {
  const engine = useUi((s) => s.engine);
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [worlds, setWorlds] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const reload = useCallback(() => {
    if (!engine) return;
    void Promise.all([engine.library(), engine.packageWorlds()])
      .then(([l, w]) => {
        setItems(l);
        setWorlds(w);
        setErr('');
      })
      .catch((e: unknown) => setErr(errText(e)));
  }, [engine]);
  useEffect(() => {
    reload();
    if (!engine) return;
    const off1 = engine.on('packages', () => reload());
    const off2 = engine.on('extensions', () => reload());
    return () => {
      off1();
      off2();
    };
  }, [engine, reload]);
  return { items, worlds, err, reload };
}

/** Runs an engine call with busy, message and error state. */
function useRun(after: () => void): {
  busy: string;
  msg: string;
  err: string;
  run(what: string, f: () => Promise<string>): Promise<boolean>;
  setErr(e: string): void;
} {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const run = async (what: string, f: () => Promise<string>): Promise<boolean> => {
    setBusy(what);
    setErr('');
    setMsg('');
    try {
      setMsg(clean(await f()));
      return true;
    } catch (e) {
      setErr(errText(e));
      return false;
    } finally {
      setBusy('');
      after();
    }
  };
  return { busy, msg, err, run, setErr };
}

function Badges({ p }: { p: LibraryItem }) {
  return (
    <>
      {p.builtin && <span className="pkg-badge">built-in</span>}
      {p.trust === 'game' && <span className="pkg-badge">game</span>}
      {p.linked && <span className="pkg-badge">linked</span>}
    </>
  );
}

/** The app-wide Package Manager: the whole library (client extensions, world packages, Mudlet packages, libraries), filters, and each package's page. */
export function PackageManager() {
  const wl = useWorldLabel();
  const engine = useUi((s) => s.engine);
  const fg = useWorld();
  const nav = usePkgNav();
  const { items, worlds, err: loadErr, reload } = useLibrary();
  const [q, setQ] = useState('');
  const [show, setShow] = useState<Show>(nav.world ? 'world' : 'all');
  const [world, setWorld] = useState(nav.world || fg);
  const close = (): void => {
    usePkgNav.getState().set({ world: '', selected: '' });
    useUi.getState().openDialog(null);
  };
  useEffect(() => {
    if (nav.world) {
      setWorld(nav.world);
      setShow('world');
    }
  }, [nav.world]);
  const sel = nav.selected;
  const select = (id: string): void => usePkgNav.getState().set({ selected: id });
  const problems = (items ?? []).filter(problem).length;
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (items ?? []).filter((p) => {
      const hay = `${p.id} ${p.title} ${p.description ?? ''} ${p.kind} ${p.where}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
      switch (show) {
        case 'client':
          return p.scope === 'global' || p.kind === 'extension';
        case 'world':
          return (
            p.worlds.some((w) => w.world === world) ||
            (!!p.global?.on && !p.global.excluded?.includes(world)) ||
            !!p.global?.included?.includes(world)
          );
        case 'problems':
          return problem(p);
      }
      return true;
    });
  }, [items, q, show, world]);
  const cur = items?.find((p) => p.id === sel);
  if (cur && engine) {
    return (
      <Dialog title={`Package Manager › ${cur.title}`} onClose={close} wide>
        <PackageDetails p={cur} worlds={worlds} reload={reload} back={() => select('')} />
      </Dialog>
    );
  }
  return (
    <Dialog title="Package Manager" onClose={close} wide>
      <div className="pkg-manager">
        <div className="pkg-filter" role="group" aria-label="Show">
          <input
            type="search"
            aria-label="Search packages"
            placeholder="Search packages…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <label>
            <input type="radio" name="pkg-show" checked={show === 'all'} onChange={() => setShow('all')} />{' '}
            All
          </label>
          <label>
            <input
              type="radio"
              name="pkg-show"
              checked={show === 'client'}
              onChange={() => setShow('client')}
            />{' '}
            Client-wide
          </label>
          <label>
            <input
              type="radio"
              name="pkg-show"
              checked={show === 'world'}
              onChange={() => setShow('world')}
            />{' '}
            World
          </label>
          <select
            aria-label="World filter"
            value={world}
            onChange={(e) => {
              setWorld(e.target.value);
              setShow('world');
            }}
          >
            {!worlds.includes(world) && <option value={world}>{(world && wl(world)) || '(choose a world)'}</option>}
            {worlds.map((w) => (
              <option key={w} value={w}>
                {wl(w)}
              </option>
            ))}
          </select>
          <label>
            <input
              type="radio"
              name="pkg-show"
              checked={show === 'problems'}
              onChange={() => setShow('problems')}
            />{' '}
            Problems ({problems})
          </label>
        </div>
        <div className="pkg-table-wrap">
          <table className="pkg-table" aria-label="Packages">
            <thead>
              <tr>
                <th>Name</th>
                <th>Version</th>
                <th>Kind</th>
                <th>Scope</th>
                <th>Active in</th>
                <th>State</th>
                <th>Trust</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id} onClick={() => select(p.id)} data-testid={`pkg-row-${p.id}`}>
                  <td>
                    <button type="button" className="linkish" onClick={() => select(p.id)}>
                      {p.title !== p.id ? `${p.title} (${p.id})` : p.id}
                    </button>{' '}
                    <Badges p={p} />
                  </td>
                  <td>
                    {/* a world's list shows what that world runs */}
                    {(show === 'world' && p.worlds.find((w) => w.world === world)?.ver?.running) ||
                      (p.version ?? '')}
                    {p.pinned && (
                      <span className="pkg-badge" title={`Pinned at ${p.pinned}: updates leave it alone`}>
                        pinned
                      </span>
                    )}
                  </td>
                  <td>{kindText(p.kind, p.lang)}</td>
                  <td>{p.kind === 'lib' ? '-' : p.scope === 'global' ? 'CLIENT' : 'world'}</td>
                  <td>{p.where}</td>
                  <td>{p.stateText}</td>
                  <td>{TRUST[p.trust] ?? p.trust}</td>
                </tr>
              ))}
              {items && shown.length === 0 && (
                <tr>
                  <td colSpan={7} className="hint">
                    {show === 'world' && world
                      ? `No packages in ${wl(world)}. Install one below, or add one from your library in the world's Packages section.`
                      : 'No packages match.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!items && !loadErr && <p aria-busy="true">Reading the library…</p>}
        {loadErr && (
          <p role="alert" className="err">
            {loadErr}
          </p>
        )}
        {show === 'world' && world && (
          <UpdateAll
            key={world}
            world={world}
            disabled={!(items ?? []).some((p) => p.worlds.some((w) => w.world === world))}
          />
        )}
        <InstallBar worlds={worlds} initial={show === 'world' && world ? world : fg} after={reload} />
        <RelayPackages worlds={worlds} after={reload} />
      </div>
    </Dialog>
  );
}

/** Install from a file, a URL, Mudlet's repository or a linked folder, into a world chosen here: always on this computer. */
function InstallBar({ worlds, initial, after }: { worlds: string[]; initial: string; after(): void }) {
  const wl = useWorldLabel();
  const engine = useUi((s) => s.engine);
  const [world, setWorld] = useState(initial);
  const [url, setUrl] = useState('');
  useEffect(() => setWorld(initial), [initial]);
  const { busy, msg, err, run, setErr } = useRun(after);
  const where = useWhere(world);
  const fromFile = async (): Promise<void> => {
    if (!engine) return;
    const p = await engine.pickPackageFile().catch((e: unknown) => {
      setErr(errText(e));
      return '';
    });
    if (p) await run('install', () => engine.packageInstall(world, p, 'file'));
  };
  const link = async (): Promise<void> => {
    if (!engine) return;
    const p = await engine.pickFolder('Link a package folder: choose the folder that holds mudpackage.json (or a Mudlet package\'s config.lua)', '').catch((e: unknown) => {
      setErr(errText(e));
      return '';
    });
    if (p) await run('link', () => engine.packageLink(world, p));
  };
  const none = !world;
  return (
    <section className="pkg-install" aria-label="Install">
      <div className="pkg-install-where">
        <label>
          Install into{' '}
          <select aria-label="Install into world" value={world} onChange={(e) => setWorld(e.target.value)}>
            {!worlds.includes(world) && <option value={world}>{(world && wl(world)) || '(choose a world)'}</option>}
            {worlds.map((w) => (
              <option key={w} value={w}>
                {wl(w)}
              </option>
            ))}
          </select>
        </label>{' '}
        <span className="dim" data-testid="pkg-install-where">
          {where
            ? `${where.text.charAt(0).toUpperCase()}${where.text.slice(1)}.`
            : `Installs ${packagesWhere()}.`}
        </span>
      </div>
      <div className="actions">
        {!hostHidesPackageAction('install-file') && (
          <button type="button" disabled={!!busy || none} onClick={() => void fromFile()}>
            Install from file…
          </button>
        )}
        {SHOW_MUDLET && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => {
              if (world) useSessions.setState({ fg: world });
              useUi.getState().openDialog('mudletrepo');
            }}
          >
            Mudlet repository…
          </button>
        )}
        {!hostHidesPackageAction('link') && (
        <button
          type="button"
          disabled={!!busy || none}
          title="Run a package from a folder on this computer, unsigned, for development. Choose the folder that holds mudpackage.json (your build's dist folder) or a Mudlet package. Developer mode must be on."
          onClick={() => void link()}
        >
          Link a folder…
        </button>
        )}
      </div>
      <form
        className="pkg-url"
        onSubmit={(e) => {
          e.preventDefault();
          if (url.trim())
            void run('install', () => engine!.packageInstall(world, url.trim(), 'url')).then(() =>
              setUrl(''),
            );
        }}
      >
        <label htmlFor="pkg-url">Install from URL or name</label>
        <input
          id="pkg-url"
          type="text"
          placeholder="https://…/package.mudcpk, or namespace/name"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <button type="submit" disabled={!!busy || none || !url.trim()}>
          Install
        </button>
      </form>
      <Status busy={busy} msg={msg} err={err} />
    </section>
  );
}

function Status({ busy, msg, err }: { busy: string; msg: string; err: string }) {
  return (
    <>
      {busy && <p aria-busy="true">Working: {busy}…</p>}
      {msg && <p role="status">{msg}</p>}
      {err && (
        <p role="alert" className="err">
          {err}
        </p>
      )}
    </>
  );
}

/** Packages a relay itself runs for attached worlds (installed there earlier or by its owner): read only, with "Install on this computer". */
function RelayPackages({ worlds, after }: { worlds: string[]; after(): void }) {
  const engine = useUi((s) => s.engine);
  const attachedWorlds = useMemo(() => worlds.filter(isAttachedWorld), [worlds]);
  const [lists, setLists] = useState<
    { world: string; host: string; list: PackageInfo[]; old: PackageInfo[] }[]
  >([]);
  const { busy, msg, err, run } = useRun(after);
  useEffect(() => {
    if (!engine || attachedWorlds.length === 0) {
      setLists([]);
      return;
    }
    let dead = false;
    void Promise.all(
      attachedWorlds.map(async (w) => {
        const [list, where, old] = await Promise.all([
          engine.relayPackages(w).catch(() => [] as PackageInfo[]),
          engine.packageWhere(w).catch(() => null),
          engine.oldAttachedPackages(w).catch(() => [] as PackageInfo[]),
        ]);
        return { world: w, host: where?.host ?? 'the relay', list, old };
      }),
    ).then((l) => {
      if (!dead) setLists(l.filter((x) => x.list.length > 0 || x.old.length > 0));
    });
    return () => {
      dead = true;
    };
  }, [engine, attachedWorlds]);
  if (lists.length === 0) return null;
  return (
    <section className="pkg-relay" aria-label="Relay packages" data-testid="pkg-relay">
      <h3>Relay packages</h3>
      <p className="hint">
        These run on the relay itself, not {packagesWhere()}. Manage them there; removing one from a relay is
        done on the relay. To run one here instead, install it {packagesWhere()}.
      </p>
      {lists.map(({ world, host, list, old }) => (
        <div key={world}>
          {old.length > 0 && (
            <div data-testid="pkg-old-attached">
              <h4>
                Installed by an earlier version for world {world}{' '}
                <span className="dim">(under its old name, so it does not run)</span>
              </h4>
              <ul>
                {old.map((p) => (
                  <li key={p.name}>
                    <strong>{p.title !== p.name ? `${p.title} (${p.name})` : p.name}</strong>{' '}
                    {p.version ?? ''}{' '}
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => void run('install', () => engine!.installOldPackageHere(world, p.name))}
                    >
                      Install {packagesWhere()}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {list.length > 0 && (
            <h4>
              Runs on {host}: manage it there <span className="dim">(world {world})</span>
            </h4>
          )}
          <ul>
            {list.map((p) => (
              <li key={p.name}>
                <strong>{p.title !== p.name ? `${p.title} (${p.name})` : p.name}</strong> {p.version ?? ''}{' '}
                <span className="dim">
                  {KIND[p.kind] ?? p.kind}, from {ORIGIN[p.origin] ?? p.origin}, {p.enabled ? 'on' : 'off'}
                </span>{' '}
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => void run('install', () => engine!.installRelayPackageHere(world, p.name))}
                >
                  Install {packagesWhere()}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <Status busy={busy} msg={msg} err={err} />
    </section>
  );
}

// ---------------------------------------------------------------- a package's page

/** The client-level capabilities a package declares, one line each in the engine's words (25 7.2). */
function CapLines({ caps }: { caps?: LibraryItem['clientCaps'] }) {
  if (!caps || caps.length === 0) return null;
  return (
    <ul className="pkg-caps" aria-label="What it can do across your client" data-testid="client-caps">
      {caps.map((c) => (
        <li key={c.cap}>
          {c.wording} <span className="dim mono">({c.cap})</span>
        </li>
      ))}
    </ul>
  );
}

/** The client-level prompt (25 7.2): its own look, no default button, Run only after the acknowledgement is ticked. */
export function ClientLevelPrompt({
  p,
  onCancel,
  onApprove,
  onWorldInstead,
}: {
  p: Pick<
    LibraryItem,
    'id' | 'title' | 'version' | 'author' | 'signer' | 'kind' | 'lang' | 'linked' | 'canWorld' | 'clientCaps'
  >;
  onCancel(): void;
  onApprove(): void;
  onWorldInstead?(): void;
}) {
  const [ok, setOk] = useState(false);
  const tf = p.lang === 'tf';
  return (
    <Dialog
      title="Run a CLIENT EXTENSION"
      onClose={onCancel}
      footer={
        <>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="danger" disabled={!ok} onClick={onApprove}>
            Run client-wide
          </button>
        </>
      }
    >
      <div className="pkg-client-prompt" data-testid="client-prompt">
        <p>
          <strong>
            {p.title} {p.version ?? ''}
          </strong>{' '}
          {p.author ? `by ${p.author}` : ''}{' '}
          <span className="dim">{p.signer ? `signed by ${p.signer}` : 'unsigned'}</span>
        </p>
        <p className="pkg-warn">
          This is not a package for one game. It runs once for your whole client and can see and act in EVERY
          world you play, including what you type there
          {p.kind === 'mudlet'
            ? ' (Mudlet’s API gives it every world’s input and output, and sending to any world)'
            : ''}
          .
        </p>
        {tf && !isWebApp() && (
          <p className="pkg-warn" role="alert">
            It can run programs on this computer (TF has /sh).
          </p>
        )}
        {(p.linked || !p.signer) && <p className="pkg-warn">Nobody has checked this code.</p>}
        <CapLines caps={p.clientCaps} />
        <p>It cannot read your passwords or change security settings.</p>
        {p.canWorld && onWorldInstead && (
          <p>
            Run it in worlds instead? Its manifest allows that.{' '}
            <button type="button" onClick={onWorldInstead}>
              Run in worlds instead
            </button>
          </p>
        )}
        <label>
          <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> I understand this
          extension can read and act in all my worlds.
        </label>
      </div>
    </Dialog>
  );
}

const dataSize = (n: number): string =>
  n >= 1 << 20
    ? `${(n / (1 << 20)).toFixed(1)} MiB`
    : n >= 1024
      ? `${Math.round(n / 1024)} KB`
      : `${n} bytes`;

/**
 * A package's data in one world (waypointmu 25 1.3, 1.4): its size, Open data folder and Reset this
 * world's data (after a confirm: the package sees its own files again, other worlds keep theirs).
 */
export function WorldDataRow({ world, id, title }: { world: string; id: string; title: string }) {
  const engine = useUi((s) => s.engine);
  const [data, setData] = useState<PackageData | null>(null);
  const [ask, setAsk] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    if (!engine) return;
    void engine
      .packageData(world, id)
      .then(setData)
      .catch(() => setData(null));
  }, [engine, world, id]);
  useEffect(() => load(), [load]);
  const fail = (e: unknown): void =>
    setErr(String(e instanceof Error ? e.message : e).replace(/^Error: /, ''));
  return (
    <div className="pkg-data" data-testid={`pkg-data-${world}`}>
      <span>
        {world} data: {data ? (data.files ? dataSize(data.size) : 'none yet') : '-'}
      </span>{' '}
      {!hostHidesPackageAction('data-folder') && (
        <>
          <button
            type="button"
            title={data?.dir}
            onClick={() => void engine?.openPackageData(world, id).catch(fail)}
          >
            Open data folder
          </button>{' '}
        </>
      )}
      <button type="button" disabled={!data} onClick={() => setAsk(true)}>
        Reset this world&rsquo;s data…
      </button>
      {ask && (
        <Ask
          q={{
            text: `Reset ${title}'s data in ${world}? What it saved there (settings, downloads, caches) is deleted and it starts again with its own files. Other worlds keep theirs.`,
            yes: `Reset its data in ${world}`,
            run: () =>
              void engine
                ?.resetPackageData(world, id)
                .then((m) => {
                  setMsg(m.replace(/^%\s*/, ''));
                  load();
                })
                .catch(fail),
          }}
          onNo={() => setAsk(false)}
        />
      )}
      {msg && <span role="status"> {msg}</span>}
      {err && (
        <span role="alert" className="err">
          {' '}
          {err}
        </span>
      )}
    </div>
  );
}

const STATE_TEXT: Record<string, string> = {
  running: 'running',
  waiting: 'waiting',
  failed: 'failed',
  breached: 'switched off (limits)',
  stopped: 'stopped (scripts off)',
  excluded: 'excluded',
  inactive: 'not active',
};

export function stateLine(state: string, why?: string): string {
  const s = STATE_TEXT[state] ?? state;
  return why ? `${s}: ${why}` : s;
}

/** A package's page: overview, activation per world (order, auto-add rule, scope), suspend, uninstall here or everywhere. */
function PackageDetails({
  p,
  worlds,
  reload,
  back,
}: {
  p: LibraryItem;
  worlds: string[];
  reload(): void;
  back(): void;
}) {
  const engine = useUi((s) => s.engine)!;
  const { busy, msg, err, run } = useRun(reload);
  const [ask, setAsk] = useState<Question | null>(null);
  const [prompt, setPrompt] = useState(false);
  const [keep, setKeep] = useState(true);
  const op = (o: LibraryOp): Promise<boolean> => run(o.op, () => engine.libraryOp(o));
  const ext = p.kind === 'extension';
  const lib = p.kind === 'lib';
  const allWorlds = useMemo(
    () => [...new Set([...worlds, ...p.worlds.map((w) => w.world)])].sort((a, b) => a.localeCompare(b)),
    [worlds, p.worlds],
  );
  const activate = async (world: string): Promise<void> => {
    const notice = await engine.adoptionNotice(world, p.id).catch(() => '');
    if (notice)
      setAsk({
        text: notice,
        yes: `Add it to ${world}`,
        run: () => void op({ op: 'activate', id: p.id, world }),
      });
    else await op({ op: 'activate', id: p.id, world });
  };
  const goGlobal = (): void => setPrompt(true);
  const approveGlobal = async (): Promise<void> => {
    setPrompt(false);
    // a re-activation (25 2.1): it stops in its worlds and runs client-wide (Manager.Rescope)
    await op({ op: 'scope', id: p.id, arg: 'global', approved: true });
  };
  const rule = p.autoAdd && (p.autoAdd.all || p.autoAdd.gameTypes.length) ? p.autoAdd : undefined;
  const [ruleMode, setRuleMode] = useState<'off' | 'all' | 'types'>(
    rule ? (rule.all ? 'all' : 'types') : 'off',
  );
  const [types, setTypes] = useState(rule?.gameTypes.join(', ') ?? '');
  const uninstall = (): void => {
    const here = p.worlds.map((w) => w.world);
    setAsk({
      text:
        here.length > 0
          ? `Uninstall ${p.title} everywhere? It is in ${here.join(', ')}; it is deactivated there first${keep ? ' and each world’s data is kept' : ' and each world’s data is deleted'}. To take it out of one world only, use Remove from that world.`
          : `Uninstall ${p.title} from ${packagesWhere().replace(/^on /, '')}?`,
      yes: 'Uninstall everywhere',
      run: () => void op({ op: 'uninstall', id: p.id, keepData: keep }).then((ok) => ok && back()),
    });
  };
  return (
    <div className="pkg-details" data-testid="pkg-details">
      <div className="pkg-details-head">
        <button type="button" onClick={back}>
          ‹ Back
        </button>{' '}
        <strong>
          {p.title} {p.version ?? ''}
        </strong>{' '}
        <Badges p={p} />
        {p.description && <span className="dim"> “{p.description}”</span>}
        {p.author && <span className="dim"> by {p.author}</span>}
      </div>
      {ask && <Ask q={ask} onNo={() => setAsk(null)} />}
      {prompt && (
        <ClientLevelPrompt
          p={p}
          onCancel={() => setPrompt(false)}
          onApprove={() => void approveGlobal()}
          onWorldInstead={() => setPrompt(false)}
        />
      )}
      <section aria-label="Overview" className="pkg-sec">
        <h3>Overview</h3>
        <dl className="pkg-facts">
          <dt>Kind</dt>
          <dd>{kindText(p.kind, p.lang)}</dd>
          <dt>State</dt>
          <dd data-testid="pkg-state">{p.stateText}</dd>
          <dt>Active</dt>
          <dd data-testid="pkg-where-active">{p.where}</dd>
          <dt>Trust</dt>
          <dd>
            {TRUST[p.trust] ?? p.trust}
            {p.signer ? `, signed by ${p.signer}` : p.kind === 'mudlet' ? ', unsigned' : ''}
          </dd>
          {p.originWorlds && p.originWorlds.length > 0 && (
            <>
              <dt>Delivered by</dt>
              <dd>the game of world {p.originWorlds.join(', ')}</dd>
            </>
          )}
          <dt>From</dt>
          <dd className="pkg-break">
            {ORIGIN[p.origin ?? ''] ?? p.origin} {p.source && p.source !== p.origin ? p.source : ''}
          </dd>
          {p.path && (
            <>
              <dt>Files</dt>
              <dd className="pkg-break">{p.path}</dd>
            </>
          )}
          {p.sha256 && (
            <>
              <dt>SHA-256</dt>
              <dd className="pkg-break mono">{p.sha256}</dd>
            </>
          )}
          {p.installed ? (
            <>
              <dt>Installed</dt>
              <dd>{new Date(p.installed).toLocaleString()}</dd>
            </>
          ) : null}
          {p.versions.length > 1 && (
            <>
              <dt>Versions</dt>
              <dd>{p.versions.join(', ')}</dd>
            </>
          )}
        </dl>
        {p.note && <p className="hint">{p.note}</p>}
      </section>

      {!ext && !lib && <VersionSection p={p} run={run} busy={!!busy} />}

      {lib && (
        <section aria-label="Activation" className="pkg-sec">
          <h3>Activation</h3>
          <p>A library: the packages that need it load it. It is not activated by itself.</p>
        </section>
      )}

      {ext && p.global && (
        <section aria-label="Activation" className="pkg-sec">
          <h3>Activation</h3>
          <label>
            <input
              type="checkbox"
              checked={p.global.on}
              disabled={!!busy}
              onChange={() => void op({ op: p.global!.on ? 'global-off' : 'global-on', id: p.id })}
            />{' '}
            Run client-wide
          </label>
          <p className="hint">
            Except in these worlds (it may not act there):
          </p>
          <ul className="pkg-worlds">
            {allWorlds.map((w) => {
              const excluded = p.global!.excluded.includes(w);
              return (
                <li key={w}>
                  <label>
                    <input
                      type="checkbox"
                      checked={excluded}
                      disabled={!!busy}
                      aria-label={`Exclude ${w}`}
                      onChange={() =>
                        void op({ op: excluded ? 'global-include' : 'global-exclude', id: p.id, world: w })
                      }
                    />{' '}
                    {w}
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="hint">This extension can act on your whole client.</p>
          <CapLines caps={p.clientCaps} />
        </section>
      )}

      {!ext && !lib && (
        <section aria-label="Activation" className="pkg-sec">
          <h3>Activation</h3>
          <p>
            Scope: <strong>{p.scope === 'global' ? 'Client-wide' : 'World'}</strong>{' '}
            {p.scope === 'global' ? '(one context for the whole client)' : '(one jailed copy per world)'}{' '}
            {p.scope !== 'global' &&
              (p.canGlobal ? (
                <button type="button" disabled={!!busy} onClick={goGlobal}>
                  Run client-wide…
                </button>
              ) : (
                <span className="dim">
                  {p.trust === 'game'
                    ? '(a game’s package runs only in worlds)'
                    : '(not offered: its manifest lists world only)'}
                </span>
              ))}
            {p.scope === 'global' && p.canWorld && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void op({ op: 'scope', id: p.id, arg: 'world' })}
              >
                Run in worlds instead
              </button>
            )}
          </p>
          {p.scope === 'global' && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={!!p.global?.on}
                  disabled={!!busy}
                  onChange={() => (p.global?.on ? void op({ op: 'global-off', id: p.id }) : goGlobal())}
                />{' '}
                Run client-wide
              </label>
              {p.global?.on && (
                <ul className="pkg-worlds" aria-label="Except in these worlds">
                  {allWorlds.map((w) => {
                    const excluded = p.global!.excluded.includes(w);
                    return (
                      <li key={w}>
                        <label>
                          <input
                            type="checkbox"
                            checked={excluded}
                            aria-label={`Exclude ${w}`}
                            onChange={() =>
                              void op({
                                op: excluded ? 'global-include' : 'global-exclude',
                                id: p.id,
                                world: w,
                              })
                            }
                          />{' '}
                          except {w}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
          {p.scope !== 'global' && (
            <>
              <table className="pkg-table" aria-label={`Worlds of ${p.id}`}>
                <tbody>
                  {allWorlds.map((w) => {
                    const a = p.worlds.find((x) => x.world === w);
                    const on = !!a && a.state !== 'inactive';
                    const game = p.trust === 'game' && !(p.originWorlds ?? []).includes(w);
                    return (
                      <tr key={w} data-testid={`pkg-world-${w}`}>
                        <td>
                          <label>
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={!!busy || p.state === 'suspended'}
                              aria-label={`Active in ${w}`}
                              onChange={() =>
                                void (on ? op({ op: 'deactivate', id: p.id, world: w }) : activate(w))
                              }
                            />{' '}
                            {w}
                          </label>
                          {game && !a && (
                            <span className="dim small"> (delivered by another world’s game)</span>
                          )}
                        </td>
                        <td>{a ? stateLine(a.state, a.why) : '-'}</td>
                        <td>
                          {a?.position ? `position ${a.position} of ${a.of}` : ''}
                          {a?.rule ? ' · added by rule' : ''}
                          {a?.adoptedFrom?.length ? ` · adopted from ${a.adoptedFrom.join(', ')}` : ''}
                        </td>
                        <td className="pkg-row-acts">
                          {a && (
                            <>
                              <button
                                type="button"
                                aria-label={`Move up in ${w}`}
                                disabled={!!busy || (a.position ?? 1) <= 1}
                                onClick={() =>
                                  void op({ op: 'order', id: p.id, world: w, pos: (a.position ?? 1) - 1 })
                                }
                              >
                                ▲
                              </button>
                              <button
                                type="button"
                                aria-label={`Move down in ${w}`}
                                disabled={!!busy || (a.position ?? 1) >= (a.of ?? 1)}
                                onClick={() =>
                                  void op({ op: 'order', id: p.id, world: w, pos: (a.position ?? 1) + 1 })
                                }
                              >
                                ▼
                              </button>
                              {a.state === 'breached' && (
                                <button
                                  type="button"
                                  onClick={() => void op({ op: 'reenable', id: p.id, world: w })}
                                >
                                  Re-enable
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={!!busy}
                                onClick={() =>
                                  setAsk({
                                    text: `Remove ${p.title} from ${w} only? Its data there goes; other worlds keep it.`,
                                    yes: `Remove from ${w}`,
                                    run: () => void op({ op: 'remove', id: p.id, world: w }),
                                  })
                                }
                              >
                                Remove from {w}
                              </button>
                            </>
                          )}
                          {!a && p.autoAdd?.excluded.includes(w) && (
                            <button
                              type="button"
                              onClick={() => void op({ op: 'autoadd-include', id: p.id, world: w })}
                            >
                              Include again
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {p.trust !== 'game' && (
                <fieldset className="pkg-rule">
                  <legend>Add automatically</legend>
                  <label>
                    <input
                      type="radio"
                      name="pkg-rule"
                      checked={ruleMode === 'off'}
                      onChange={() => setRuleMode('off')}
                    />{' '}
                    Off (only where you add it)
                  </label>{' '}
                  <label>
                    <input
                      type="radio"
                      name="pkg-rule"
                      checked={ruleMode === 'all'}
                      onChange={() => setRuleMode('all')}
                    />{' '}
                    Every world, including new ones
                  </label>{' '}
                  <label>
                    <input
                      type="radio"
                      name="pkg-rule"
                      checked={ruleMode === 'types'}
                      onChange={() => setRuleMode('types')}
                    />{' '}
                    Worlds of these game types
                  </label>{' '}
                  <input
                    aria-label="Game types"
                    placeholder="pennmush, cobramush, mush"
                    value={types}
                    disabled={ruleMode !== 'types'}
                    onChange={(e) => setTypes(e.target.value)}
                  />{' '}
                  <button
                    type="button"
                    disabled={!!busy || (ruleMode === 'types' && !types.trim())}
                    onClick={() =>
                      void op({
                        op: 'autoadd',
                        id: p.id,
                        arg: ruleMode === 'types' ? types.replace(/\s+/g, '') : ruleMode,
                      })
                    }
                  >
                    Apply
                  </button>
                  <p className="hint">
                    Each world gets its own copy, confined to that world. Removing it from one world keeps the
                    rule from adding it there again.
                  </p>
                </fieldset>
              )}
            </>
          )}
          <div className="actions">
            {p.state === 'suspended' ? (
              <button type="button" disabled={!!busy} onClick={() => void op({ op: 'resume', id: p.id })}>
                Resume
              </button>
            ) : (
              <button type="button" disabled={!!busy} onClick={() => void op({ op: 'suspend', id: p.id })}>
                Suspend everywhere
              </button>
            )}
          </div>
        </section>
      )}

      {!lib && <PackageSettingsSection key={p.id} p={p} worlds={allWorlds} />}

      {!ext && !lib && p.worlds.some((w) => w.state !== 'inactive') && (
        <section aria-label="Data" className="pkg-sec">
          <h3>Data</h3>
          <p className="hint">Each world keeps its own data for this package.</p>
          {p.worlds
            .filter((w) => w.state !== 'inactive')
            .map((w) => (
              <WorldDataRow key={w.world} world={w.world} id={p.id} title={p.title} />
            ))}
        </section>
      )}

      {!ext && !lib && (
        <section aria-label="Uninstall" className="pkg-sec">
          <div className="actions">
            <button type="button" className="danger" disabled={!!busy} onClick={uninstall}>
              Uninstall…
            </button>
            <label>
              <input type="checkbox" checked={!keep} onChange={(e) => setKeep(!e.target.checked)} /> also
              delete its data in every world
            </label>
          </div>
        </section>
      )}
      <Status busy={busy} msg={msg} err={err} />
    </div>
  );
}

/** A package's page, Version: the pin, and Update, Reload, Pin and Roll back in each world that has it. */
function VersionSection({
  p,
  run,
  busy,
}: {
  p: LibraryItem;
  run(what: string, f: () => Promise<string>): Promise<boolean>;
  busy: boolean;
}) {
  const engine = useUi((s) => s.engine)!;
  const rows = p.worlds.filter((w) => w.ver);
  return (
    <section aria-label="Version" className="pkg-sec">
      <h3>Version</h3>
      <p>
        Newest in your library: <strong>{p.version || 'unnumbered'}</strong>.{' '}
        {p.pinned ? `Pinned at ${p.pinned}: updates leave it alone in every world.` : 'Not pinned.'}
      </p>
      {rows.map((w) => (
        <VersionControls key={w.world} id={p.id} title={p.title} world={w.world} ver={w.ver!} />
      ))}
      {rows.length === 0 && (
        <>
          <p className="hint">
            {p.scope === 'global'
              ? 'Update, Reload and Roll back act on a world’s copy, and this one runs client-wide.'
              : 'It is in no world. Update, Reload and Roll back act on a world’s copy: add it to one first.'}
          </p>
          <div className="actions">
            {p.pinned ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void run('unpin', () => engine.libraryOp({ op: 'pin', id: p.id, arg: 'off' }))}
              >
                Unpin
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || p.linked}
                title={p.linked ? 'A linked folder always runs the folder’s files.' : undefined}
                onClick={() => void run('pin', () => engine.libraryOp({ op: 'pin', id: p.id }))}
              >
                Pin at {p.version || 'this version'}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** Opens a Mudlet repository page in the browser after the player agrees. */
function openPage(url: string): void {
  if (!/^https:\/\/packages\.mudlet\.org\//.test(url)) return;
  if (window.confirm(`Open ${url} in your browser?`)) openExternal(url);
}

// ---------------------------------------------------------------- Mudlet's repository

const icons = new Map<string, string | null>();

function RepoIcon({ world, p }: { world: string; p: RepoPackage }) {
  const engine = useUi((s) => s.engine);
  const [src, setSrc] = useState<string | null | undefined>(icons.get(p.name));
  useEffect(() => {
    if (!p.icon || !engine || icons.has(p.name)) return;
    let dead = false;
    void engine
      .mudletRepoIcon(world, p.name)
      .then((u) => {
        icons.set(p.name, u);
        if (!dead) setSrc(u);
      })
      .catch(() => {
        icons.set(p.name, null);
        if (!dead) setSrc(null);
      });
    return () => {
      dead = true;
    };
  }, [engine, world, p.icon, p.name]);
  if (!p.icon || !src) return <span className="pkg-icon pkg-icon-none" aria-hidden="true" />;
  return <img className="pkg-icon" src={src} alt="" />;
}

/** Mudlet's package repository: searchable, with icons, and an Install button per package. */
export function MudletRepoBrowser() {
  const engine = useUi((s) => s.engine);
  const world = useWorld();
  const [repo, setRepo] = useState<RepoListing | null>(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const where = useWhere(world);
  const close = (): void => useUi.getState().openDialog(null);
  const load = useCallback(
    (refresh: boolean) => {
      if (!engine) return;
      setErr('');
      void engine
        .mudletRepo(world, refresh)
        .then(setRepo)
        .catch((e: unknown) => setErr(errText(e)));
    },
    [engine, world],
  );
  useEffect(() => load(false), [load]);
  useEffect(() => {
    if (!engine) return;
    return engine.on('packages', (p) => {
      if (p.world === world) load(false);
    });
  }, [engine, world, load]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (repo?.packages ?? []).filter((p) => {
      const hay = `${p.name} ${p.title} ${p.author} ${p.description}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [repo, q]);
  const install = async (p: RepoPackage): Promise<void> => {
    setBusy(p.name);
    try {
      await installPackage(world, p.name, 'mudlet-repo');
    } finally {
      setBusy('');
      load(false);
    }
  };
  return (
    <Dialog title="Mudlet package repository" onClose={close} wide>
      <div className="pkg-repo">
        <div className="pkg-repo-bar">
          <input
            type="search"
            aria-label="Search Mudlet's packages"
            placeholder="Search packages"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
          />
          <button type="button" onClick={() => load(true)}>
            Refresh
          </button>
        </div>
        {!world && <p className="hint">Open a world to install into it.</p>}
        {world && <WhereLine where={where} />}
        {!repo && !err && <p aria-busy="true">Loading Mudlet&rsquo;s repository…</p>}
        {err && (
          <p role="alert" className="err">
            {err}
          </p>
        )}
        <ul className="pkg-repo-list" aria-label="Packages">
          {shown.map((p) => (
            <li key={p.name} className="pkg-repo-item">
              <RepoIcon world={world} p={p} />
              <div className="pkg-repo-text">
                <div>
                  <strong>{p.title}</strong> <span className="dim">{p.version}</span>{' '}
                  <span className="dim">by {p.author || 'unknown'}</span>
                </div>
                <div className="pkg-desc">{p.description}</div>
                <button type="button" className="linkish small" onClick={() => openPage(p.page)}>
                  {p.page.replace(/^https:\/\//, '')}
                </button>
              </div>
              <div className="pkg-repo-act">
                {p.installed && <span className="dim small">installed {p.installed}</span>}
                <button
                  type="button"
                  className="primary"
                  disabled={!world || !!busy}
                  onClick={() => void install(p)}
                  aria-label={`Install ${p.title}`}
                >
                  {busy === p.name ? 'Installing…' : p.installed ? 'Reinstall' : 'Install'}
                </button>
              </div>
            </li>
          ))}
        </ul>
        {repo && (
          <p className="dim small">
            {shown.length} of {repo.packages.length} packages
            {repo.updated ? ` · index of ${repo.updated}` : ''}
          </p>
        )}
      </div>
    </Dialog>
  );
}
