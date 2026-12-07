// A package's version controls (Update, Reload, Pin/Unpin, Roll back) and "Update all", used by the
// Package Manager and the World manager's Packages section. Each runs what /package runs; the engine
// says which apply and why not (internal/engine pkgversions.go). Updates ask what they always ask
// (PackageConsentHost).
import { useId, useState } from 'react';
import { useUi } from '../../state/stores';
import type { LibraryOp, PackageUpdate, PkgVersion } from '../../api/mudlet';

const errText = (e: unknown): string => String(e instanceof Error ? e.message : e).replace(/^Error: /, '');
const clean = (m: string): string => m.replace(/^%\s*/, '');

/** A yes/no question inside a page (adoption notice, uninstall here or everywhere, roll back). */
export interface Question {
  text: string;
  yes: string;
  run(): void;
}

export function Ask({ q, onNo }: { q: Question; onNo(): void }) {
  return (
    <div className="pkg-ask" role="alertdialog" aria-label={q.text} data-testid="pkg-ask">
      <p>{q.text}</p>
      <div className="actions">
        <button type="button" onClick={onNo} autoFocus>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            onNo();
            q.run();
          }}
        >
          {q.yes}
        </button>
      </div>
    </div>
  );
}

/** One world's version controls for a package. A control that does not apply is off, with the reason written below. */
export function VersionControls({
  id,
  title,
  world,
  ver,
}: {
  id: string;
  title: string;
  world: string;
  ver: PkgVersion;
}) {
  const engine = useUi((s) => s.engine);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState<Question | null>(null);
  const base = useId();
  const op = async (what: string, o: Pick<LibraryOp, 'op' | 'arg'>): Promise<void> => {
    if (!engine) return;
    setBusy(what);
    setMsg('');
    setErr('');
    try {
      setMsg(clean(await engine.libraryOp({ ...o, id, world })));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };
  // an unpin is always possible
  const pinNo = ver.pinned ? undefined : ver.pinNo;
  const reasons = (
    [
      ['update', 'Update', ver.updateNo],
      ['reload', 'Reload', ver.reloadNo],
      ['pin', 'Pin', pinNo],
      ['rollback', 'Roll back', ver.rollbackNo],
    ] as const
  ).filter(([, , why]) => !!why);
  const why = (key: string): string | undefined =>
    reasons.some(([k]) => k === key) ? `${base}-${key}` : undefined;
  const rollback = (): void =>
    setAsk({
      text: `Roll ${title} back in ${ver.everyWorld ? 'every world that has it,' : world} from ${ver.running || 'its version'} to ${ver.rollbackTo}? It is then pinned at ${ver.rollbackTo} for every world, so updates leave it alone.${
        ver.resetsData
          ? ` It starts with that version’s own files: what it saved in ${world} is set aside in a “.previous” folder beside its data folder.`
          : ver.everyWorld
            ? ' What it saved since the update goes back to what it was then.'
            : ''
      }`,
      yes: `Roll back to ${ver.rollbackTo}`,
      run: () => void op('rollback', { op: 'rollback' }),
    });
  return (
    <div
      className="pkg-version"
      role="group"
      aria-label={`Version of ${title} in ${world}`}
      data-testid={`pkg-version-${world}`}
    >
      <div className="pkg-version-line">
        <span>
          {world} runs <strong>{ver.running || 'an unnumbered version'}</strong>
          {ver.linked ? ' (linked folder)' : ''}
          {ver.pinned ? `, pinned at ${ver.pinned}` : ''}
        </span>
        <button
          type="button"
          aria-label={`Update ${title} in ${world}`}
          aria-describedby={why('update')}
          title={ver.updateNo ?? (ver.enabled ? undefined : 'An update also activates it here again')}
          disabled={!!busy || !!ver.updateNo}
          onClick={() => void op('update', { op: 'update' })}
        >
          Update
        </button>
        <button
          type="button"
          aria-label={`Reload ${title} in ${world}`}
          aria-describedby={why('reload')}
          title={ver.reloadNo ?? 'Unload it and run it again from its files'}
          disabled={!!busy || !!ver.reloadNo}
          onClick={() => void op('reload', { op: 'reload' })}
        >
          Reload
        </button>
        {ver.pinned ? (
          <button
            type="button"
            aria-label={`Unpin ${title}`}
            title="Updates may change it again, in every world"
            disabled={!!busy}
            onClick={() => void op('unpin', { op: 'pin', arg: 'off' })}
          >
            Unpin
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Pin ${title} at ${ver.running}`}
            aria-describedby={why('pin')}
            title={pinNo ?? 'Updates leave it at this version, in every world'}
            disabled={!!busy || !!pinNo}
            onClick={() => void op('pin', { op: 'pin' })}
          >
            Pin
          </button>
        )}
        <button
          type="button"
          aria-label={
            ver.rollbackTo
              ? `Roll back ${title} in ${world} to ${ver.rollbackTo}`
              : `Roll back ${title} in ${world}`
          }
          aria-describedby={why('rollback')}
          title={ver.rollbackNo}
          disabled={!!busy || !!ver.rollbackNo}
          onClick={rollback}
        >
          {ver.rollbackTo ? `Roll back to ${ver.rollbackTo}…` : 'Roll back…'}
        </button>
      </div>
      {reasons.length > 0 && (
        <ul className="pkg-version-why">
          {reasons.map(([k, label, text]) => (
            <li key={k} id={`${base}-${k}`}>
              {label}: {text}
            </li>
          ))}
        </ul>
      )}
      {ask && <Ask q={ask} onNo={() => setAsk(null)} />}
      {busy && <p aria-busy="true">Working: {busy}…</p>}
      {msg && <p role="status">{msg}</p>}
      {err && (
        <p role="alert" className="err">
          {err}
        </p>
      )}
    </div>
  );
}

/** "/package update" for a world: each package is updated in turn, and what each answered is listed. */
export function UpdateAll({ world, disabled }: { world: string; disabled?: boolean }) {
  const engine = useUi((s) => s.engine);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ world: string; list: PackageUpdate[] } | null>(null);
  const [err, setErr] = useState('');
  const run = async (): Promise<void> => {
    if (!engine) return;
    setBusy(true);
    setDone(null);
    setErr('');
    try {
      setDone({ world, list: await engine.updateAllPackages(world) });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pkg-update-all">
      <div className="actions">
        <button type="button" disabled={busy || disabled || !world} onClick={() => void run()}>
          Update all in {world || 'this world'}
        </button>
      </div>
      {busy && <p aria-busy="true">Updating the packages in {world}…</p>}
      {done && done.world === world && (
        <div role="status">
          <ul aria-label={`Updates in ${world}`}>
            {done.list.length === 0 && <li>No packages to update in {world}.</li>}
            {done.list.map((u) => (
              <li key={u.id} className={u.error ? 'err' : undefined}>
                {u.error ? `${u.id}: ${u.error}` : clean(u.message ?? `${u.id}: done.`)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {err && (
        <p role="alert" className="err">
          {err}
        </p>
      )}
    </div>
  );
}
