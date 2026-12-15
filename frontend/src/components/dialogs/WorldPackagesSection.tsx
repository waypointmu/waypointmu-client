// The World manager's Packages section (waypointmu docs/design/25 5.2): a world's packages in
// order (move up and down, activate, deactivate, remove from this world, Details... on the app-wide
// Package Manager), packages added to every world and client-wide extensions acting here (Exclude
// this world), and Add a package from the library: any library package, including one another
// world's game delivered, after the adoption notice (2.3, D3). Everything acts on this computer's
// library (an attached world's packages too, 5.3).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useUi } from '../../state/stores';
import type { LibraryItem, LibraryOp, WorldPackages, WorldPkg } from '../../api/mudlet';
import { stateLine, usePkgNav, WorldDataRow } from './PackageDialogs';
import { UpdateAll, VersionControls } from './PackageVersion';
import { packagesWhere } from '../../lib/host';

const KIND: Record<string, string> = {
  mudlet: 'Mudlet',
  wpk: 'WaypointMU',
  extension: 'Extension',
  lib: 'Library',
};
const errText = (e: unknown): string => String(e instanceof Error ? e.message : e).replace(/^Error: /, '');

export function WorldPackagesSection({ worldId }: { worldId: string }) {
  const engine = useUi((s) => s.engine);
  const [wp, setWp] = useState<WorldPackages | null>(null);
  const [lib, setLib] = useState<LibraryItem[]>([]);
  const [adding, setAdding] = useState(false);
  const [dataOf, setDataOf] = useState('');
  const [versionOf, setVersionOf] = useState('');
  const [notice, setNotice] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    if (!engine || !worldId) return;
    void engine
      .worldPackages(worldId)
      .then(setWp)
      .catch((e: unknown) => setErr(errText(e)));
  }, [engine, worldId]);
  useEffect(() => {
    load();
    if (!engine) return;
    const off1 = engine.on('packages', () => load());
    const off2 = engine.on('extensions', () => load());
    return () => {
      off1();
      off2();
    };
  }, [engine, load]);
  useEffect(() => {
    if (!adding || !engine) return;
    void engine
      .library()
      .then(setLib)
      .catch(() => setLib([]));
  }, [adding, engine]);
  const world = wp?.world ?? '';
  const op = async (o: Omit<LibraryOp, 'world'>): Promise<void> => {
    if (!engine || !world) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      setMsg((await engine.libraryOp({ ...o, world })).replace(/^%\s*/, ''));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
      load();
    }
  };
  const here = useMemo(() => new Set((wp?.packages ?? []).map((p) => p.id.toLowerCase())), [wp]);
  const offered = lib.filter(
    (p) =>
      p.canWorld &&
      p.kind !== 'extension' &&
      p.kind !== 'lib' &&
      p.scope !== 'global' &&
      !here.has(p.id.toLowerCase()),
  );
  const add = async (p: LibraryItem): Promise<void> => {
    if (!engine) return;
    const text = await engine.adoptionNotice(world, p.id).catch(() => '');
    if (text) setNotice({ id: p.id, text });
    else {
      setAdding(false);
      await op({ op: 'activate', id: p.id });
    }
  };
  if (!worldId) return null;
  const list = wp?.packages ?? [];
  const pinBadge = (p: WorldPkg) =>
    p.ver?.pinned ? (
      <span className="pkg-badge" title={`Pinned at ${p.ver.pinned}: updates leave it alone`}>
        pinned
      </span>
    ) : null;
  const versionButton = (p: WorldPkg) => (
    <button
      type="button"
      aria-label={`Version of ${p.title}`}
      aria-expanded={versionOf === p.id}
      onClick={() => setVersionOf(versionOf === p.id ? '' : p.id)}
    >
      Version…
    </button>
  );
  const row = (p: WorldPkg, i: number) => {
    const active = p.state !== 'inactive';
    return [
      <tr key={p.id} data-testid={`wm-pkg-${p.id}`}>
        <td>{i + 1}</td>
        <td>
          {p.title}
          {p.rule && <span className="dim small"> (added by rule)</span>}
          {p.adoptedFrom?.length ? (
            <span className="dim small"> (from {p.adoptedFrom.join(', ')}’s game)</span>
          ) : null}
        </td>
        <td>
          {p.version ?? ''}
          {pinBadge(p)}
        </td>
        <td>{KIND[p.kind] ?? p.kind}</td>
        <td>{stateLine(p.state, p.why)}</td>
        <td className="pkg-row-acts">
          <button
            type="button"
            aria-label={`Move ${p.id} up`}
            disabled={busy || i === 0}
            onClick={() => void op({ op: 'order', id: p.id, pos: i })}
          >
            ▲
          </button>
          <button
            type="button"
            aria-label={`Move ${p.id} down`}
            disabled={busy || i === list.length - 1}
            onClick={() => void op({ op: 'order', id: p.id, pos: i + 2 })}
          >
            ▼
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void op({ op: active ? 'deactivate' : 'activate', id: p.id })}
          >
            {active ? 'Deactivate' : 'Activate'}
          </button>
          <button type="button" disabled={busy} onClick={() => void op({ op: 'remove', id: p.id })}>
            {p.rule ? 'Remove from this world' : 'Remove'}
          </button>
          {p.ver && versionButton(p)}
          <button
            type="button"
            aria-expanded={dataOf === p.id}
            onClick={() => setDataOf(dataOf === p.id ? '' : p.id)}
          >
            Data…
          </button>
          <button type="button" onClick={() => usePkgNav.getState().open(world, p.id)}>
            Details…
          </button>
        </td>
      </tr>,
      versionOf === p.id && p.ver && (
        <tr key={`${p.id}-version`}>
          <td />
          <td colSpan={5}>
            <VersionControls id={p.id} title={p.title} world={world} ver={p.ver} />
          </td>
        </tr>
      ),
      dataOf === p.id && (
        <tr key={`${p.id}-data`}>
          <td />
          <td colSpan={5}>
            <WorldDataRow world={world} id={p.id} title={p.title} />
          </td>
        </tr>
      ),
    ];
  };
  const shared = (p: WorldPkg) => (
    <li key={p.id} data-testid={`wm-shared-${p.id}`}>
      <strong>{p.title}</strong> {p.version ?? ''}
      {pinBadge(p)} <span className="dim">{stateLine(p.state, p.why)}</span>{' '}
      <button
        type="button"
        disabled={busy}
        onClick={() => void op({ op: p.excluded ? 'global-include' : 'global-exclude', id: p.id })}
      >
        {p.excluded ? 'Include this world again' : 'Exclude this world'}
      </button>
      {p.ver && <> {versionButton(p)}</>}
      {versionOf === p.id && p.ver && <VersionControls id={p.id} title={p.title} world={world} ver={p.ver} />}
    </li>
  );
  return (
    <div className="wm-packages" data-testid="wm-packages">
      {wp?.attached && (
        <p className="hint">These run {packagesWhere()} for this relayed world, not on the relay.</p>
      )}
      <table className="pkg-table" aria-label="Packages in this world">
        <thead>
          <tr>
            <th>#</th>
            <th>Package</th>
            <th>Version</th>
            <th>Kind</th>
            <th>State</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map(row)}
          {wp && list.length === 0 && (
            <tr>
              <td colSpan={6} className="hint">
                No packages in this world.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {(wp?.every.length ?? 0) > 0 && (
        <>
          <p className="wm-pkg-head">Every world:</p>
          <ul className="wm-pkg-shared">{wp!.every.map(shared)}</ul>
        </>
      )}
      {(wp?.extensions.length ?? 0) > 0 && (
        <>
          <p className="wm-pkg-head">Client-wide extensions acting here:</p>
          <ul className="wm-pkg-shared">{wp!.extensions.map(shared)}</ul>
        </>
      )}
      {wp && list.length + wp.every.filter((p) => p.ver).length > 0 && (
        <UpdateAll key={world} world={world} disabled={busy} />
      )}
      <div className="actions">
        <button type="button" disabled={busy || !world} onClick={() => setAdding((a) => !a)}>
          Add a package…
        </button>
        <button type="button" disabled={!world} onClick={() => usePkgNav.getState().open(world)}>
          Install a new one…
        </button>
      </div>
      {adding && (
        <div className="wm-pkg-add" role="group" aria-label="Add a package from your library">
          {notice ? (
            <div className="pkg-ask" role="alertdialog" data-testid="adoption-notice">
              <p className="pkg-warn">{notice.text}</p>
              <div className="actions">
                <button type="button" onClick={() => setNotice(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    const id = notice.id;
                    setNotice(null);
                    setAdding(false);
                    void op({ op: 'activate', id });
                  }}
                >
                  Add it anyway
                </button>
              </div>
            </div>
          ) : (
            <ul>
              {offered.map((p) => (
                <li key={p.id}>
                  <button type="button" className="linkish" onClick={() => void add(p)}>
                    {p.title}
                  </button>{' '}
                  {p.version ?? ''} <span className="dim">{KIND[p.kind] ?? p.kind}</span>
                  {p.trust === 'game' && (p.originWorlds?.length ?? 0) > 0 && (
                    <span className="dim small">
                      {' '}
                      delivered by the game of world {p.originWorlds!.join(', ')}
                    </span>
                  )}
                </li>
              ))}
              {offered.length === 0 && (
                <li className="hint">Every package in your library is already here.</li>
              )}
            </ul>
          )}
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
      {err && (
        <p role="alert" className="err">
          {err}
        </p>
      )}
    </div>
  );
}
