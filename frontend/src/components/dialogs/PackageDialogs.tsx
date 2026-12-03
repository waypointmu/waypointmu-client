// Packages (waypointmu pkg/mpkg through app_mudlet.go): the install question every install puts
// to the player first, the Package Manager (a world's packages, as Mudlet's), and the browser of
// Mudlet's package repository. Packages are per world: the dialogs act on the foreground world.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from './Dialog';
import { useSessions, useUi } from '../../state/stores';
import { openExternal } from '../../api/wails';
import type { PackageAction, PackageConsent, PackageInfo, RepoListing, RepoPackage } from '../../api/mudlet';
import { PACKAGE_FILE } from '../../api/mudlet';
import './packages.css';

// ---------------------------------------------------------------- the install question

interface ConsentStore {
  queue: PackageConsent[];
  add(q: PackageConsent): void;
  remove(id: number): void;
  set(qs: PackageConsent[]): void;
}

export const usePackageConsents = create<ConsentStore>((set, get) => ({
  queue: [],
  add: (q) => {
    if (!get().queue.some((x) => x.id === q.id)) set({ queue: [...get().queue, q] });
  },
  remove: (id) => set({ queue: get().queue.filter((q) => q.id !== id) }),
  set: (qs) => set({ queue: [...qs] }),
}));

const bytes = (n: number): string =>
  n >= 1 << 20
    ? `${(n / (1 << 20)).toFixed(1)} MiB`
    : n >= 1024
      ? `${(n / 1024).toFixed(1)} KiB`
      : `${n} bytes`;

/** The install question: unsigned, where from, size and sha256 said plainly; nothing is installed without Yes. */
export function PackageConsentHost() {
  const engine = useUi((s) => s.engine);
  const q = usePackageConsents((s) => s.queue[0]);
  useEffect(() => {
    if (!engine) return;
    const off = engine.on('package.consent', (p) =>
      usePackageConsents.getState().add({ ...p, lines: p.lines ?? [] }),
    );
    void engine
      .pendingPackageConsents()
      .then((qs) => qs.forEach((x) => usePackageConsents.getState().add(x)))
      .catch(() => undefined);
    return off;
  }, [engine]);
  if (!q) return null;
  const answer = (yes: boolean): void => {
    usePackageConsents.getState().remove(q.id);
    void engine?.answerPackageConsent(q.id, yes).catch(() => undefined);
  };
  const unsigned = q.kind === 'mudlet' || !!q.warn;
  return (
    <Dialog
      title={q.offer ? 'The game offers a package' : 'Install a package'}
      onClose={() => answer(false)}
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
        {unsigned && (
          <p className="pkg-warn" role="alert">
            {q.warn || 'This package is not signed: nobody vouches for what it does.'} It runs in{' '}
            {q.world || 'this world'} with every right a Mudlet script has there.
          </p>
        )}
        <dl className="pkg-facts">
          <dt>World</dt>
          <dd>{q.world}</dd>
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
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- shared

const KIND: Record<string, string> = { mudlet: 'Mudlet', wpk: 'WaypointMU' };
const ORIGIN: Record<string, string> = {
  file: 'file',
  url: 'URL',
  'mudlet-repo': 'Mudlet repository',
  registry: 'WaypointMU registry',
  game: 'the game',
  script: 'a script',
  link: 'linked folder',
};

const errText = (e: unknown): string => String(e instanceof Error ? e.message : e).replace(/^Error: /, '');

/** The world the package dialogs act on: the foreground session. */
function useWorld(): string {
  return useSessions((s) => s.fg ?? '');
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
    if (msg) ui.toast('info', msg.replace(/^%\s*/, ''));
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
    if (msg) ui.toast('info', msg.replace(/^%\s*/, ''));
  } catch (e) {
    ui.toast('error', errText(e));
  }
}

// ---------------------------------------------------------------- the Package Manager

function running(p: PackageInfo): string {
  const parts = Object.entries(p.running)
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, n]) => `${n} ${k}`);
  return parts.length ? parts.join(', ') : 'nothing running';
}

/** A world's packages, as Mudlet's Package Manager: enable, disable, reload, uninstall, update; install from a file, a URL or the repository; link a folder. */
export function PackageManager() {
  const engine = useUi((s) => s.engine);
  const world = useWorld();
  const [list, setList] = useState<PackageInfo[] | null>(null);
  const [sel, setSel] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [url, setUrl] = useState('');
  const close = (): void => useUi.getState().openDialog(null);
  const load = useCallback(() => {
    if (!engine || !world) return;
    void engine
      .packages(world)
      .then((l) => {
        setList(l);
        setSel((s) => (l.some((p) => p.name === s) ? s : (l[0]?.name ?? '')));
      })
      .catch((e: unknown) => setErr(errText(e)));
  }, [engine, world]);
  useEffect(() => {
    load();
    if (!engine) return;
    return engine.on('packages', (p) => {
      if (!p.world || p.world === world) load();
    });
  }, [engine, world, load]);
  const run = async (what: string, f: () => Promise<string>): Promise<void> => {
    setBusy(what);
    setErr('');
    setMsg('');
    try {
      const m = await f();
      setMsg(m.replace(/^%\s*/, ''));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
      load();
    }
  };
  const act = (a: PackageAction, name: string): Promise<void> =>
    run(a, () => engine!.packageAction(world, a, name));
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
    const p = await engine.pickFolder('Link a package folder', '').catch((e: unknown) => {
      setErr(errText(e));
      return '';
    });
    if (p) await run('link', () => engine.packageLink(world, p));
  };
  const cur = list?.find((p) => p.name === sel);
  if (!world) {
    return (
      <Dialog title="Package Manager" onClose={close}>
        <p>Open a world first: packages are installed into a world.</p>
      </Dialog>
    );
  }
  return (
    <Dialog title={`Package Manager · ${world}`} onClose={close} wide>
      <div className="pkg-manager">
        <div className="pkg-table-wrap">
          <table className="pkg-table" aria-label={`Packages in ${world}`}>
            <thead>
              <tr>
                <th>Name</th>
                <th>Version</th>
                <th>Kind</th>
                <th>From</th>
                <th>Enabled</th>
              </tr>
            </thead>
            <tbody>
              {(list ?? []).map((p) => (
                <tr
                  key={p.name}
                  className={p.name === sel ? 'sel' : undefined}
                  onClick={() => setSel(p.name)}
                  aria-selected={p.name === sel}
                >
                  <td>
                    <button type="button" className="linkish" onClick={() => setSel(p.name)}>
                      {p.title !== p.name ? `${p.title} (${p.name})` : p.name}
                    </button>
                  </td>
                  <td>{p.version ?? ''}</td>
                  <td>{KIND[p.kind] ?? p.kind}</td>
                  <td>{ORIGIN[p.origin] ?? p.origin}</td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${p.name} enabled`}
                      checked={p.enabled}
                      disabled={!!busy}
                      onChange={() => void act(p.enabled ? 'disable' : 'enable', p.name)}
                    />
                  </td>
                </tr>
              ))}
              {list && list.length === 0 && (
                <tr>
                  <td colSpan={5} className="hint">
                    No packages in {world}. Install one from a file, a URL or Mudlet&rsquo;s repository, or
                    drop a .mpackage, .zip or .xml on the window.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {cur && (
          <section className="pkg-info" aria-label={`About ${cur.name}`}>
            <h3>{cur.title}</h3>
            <dl className="pkg-facts">
              {cur.author && (
                <>
                  <dt>Author</dt>
                  <dd>{cur.author}</dd>
                </>
              )}
              <dt>From</dt>
              <dd className="pkg-break">
                {ORIGIN[cur.origin] ?? cur.origin} {cur.source}
              </dd>
              <dt>Folder</dt>
              <dd className="pkg-break">{cur.path}</dd>
              <dt>Trust</dt>
              <dd>{cur.signer ? `signed by ${cur.signer}` : 'unsigned'}</dd>
              {cur.sha256 && (
                <>
                  <dt>SHA-256</dt>
                  <dd className="pkg-break mono">{cur.sha256}</dd>
                </>
              )}
              <dt>Running</dt>
              <dd data-testid="pkg-running">{running(cur)}</dd>
              {cur.grants.length > 0 && (
                <>
                  <dt>Grants</dt>
                  <dd>{cur.grants.join(', ')}</dd>
                </>
              )}
            </dl>
            {cur.description && <p className="pkg-desc">{cur.description}</p>}
            {cur.page && (
              <p>
                <button type="button" className="linkish" onClick={() => openPage(cur.page ?? '')}>
                  Its page in Mudlet&rsquo;s repository
                </button>
              </p>
            )}
            <div className="actions">
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void act(cur.enabled ? 'disable' : 'enable', cur.name)}
              >
                {cur.enabled ? 'Disable' : 'Enable'}
              </button>
              <button
                type="button"
                disabled={!!busy || !cur.enabled}
                onClick={() => void act('reload', cur.name)}
              >
                Reload
              </button>
              <button
                type="button"
                disabled={!!busy || cur.linked}
                onClick={() => void act('update', cur.name)}
              >
                Update
              </button>
              <button
                type="button"
                className="danger"
                disabled={!!busy}
                onClick={() => void act('uninstall', cur.name)}
              >
                Uninstall
              </button>
            </div>
          </section>
        )}
        <section className="pkg-install" aria-label="Install">
          <div className="actions">
            <button type="button" disabled={!!busy} onClick={() => void fromFile()}>
              Install from file…
            </button>
            <button type="button" disabled={!!busy} onClick={() => useUi.getState().openDialog('mudletrepo')}>
              Mudlet repository…
            </button>
            <button type="button" disabled={!!busy} onClick={() => void link()}>
              Link a folder…
            </button>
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
            <label htmlFor="pkg-url">Install from URL</label>
            <input
              id="pkg-url"
              type="url"
              placeholder="https://…/package.mpackage"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <button type="submit" disabled={!!busy || !url.trim()}>
              Install
            </button>
          </form>
        </section>
        {busy && <p aria-busy="true">Working: {busy}…</p>}
        {msg && <p role="status">{msg}</p>}
        {err && (
          <p role="alert" className="err">
            {err}
          </p>
        )}
      </div>
    </Dialog>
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
