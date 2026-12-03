// Preferences > Extensions: every client extension the engine loads (cmcp-0.2, wpmu-ui and any other
// in the library folders), with its version, where it comes from, its signature, the permissions it
// declares and holds, whether it runs in the current world, an on/off switch in every world or in
// this one, Reload, Check for updates, Show folder, and developer mode (a local folder in place of
// the installed copy). The switches are shared with wpmu (/extensions, <data>/extensions.json).
import { useCallback, useEffect, useState } from 'react';
import type { ExtView, LibEntry } from '../../../api/scripting';
import type { WorldConfig } from '../../../api/types';
import { useSessions, useUi } from '../../../state/stores';
import type { SectionDef } from './model';
import type { PrefsCtx } from './tabs';
import './scripting.css';

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error: /, '');

/** The world the page reports running state for: the scope's world, else the foreground saved world. */
function useInfoWorld(scopeWorld: WorldConfig | null): WorldConfig | null {
  const worlds = useUi((s) => s.worlds);
  const fgId = useSessions((s) => (s.fg ? s.sessions[s.fg]?.worldId : undefined));
  return scopeWorld ?? worlds.find((w) => w.id === fgId) ?? null;
}

function SignBadge({ x }: { x: ExtView }) {
  if (x.dev)
    return (
      <span
        className="pext-badge pext-dev"
        title="Loaded from a development folder: not signed and not checked"
      >
        unsigned / development
      </span>
    );
  if (x.signed)
    return (
      <span
        className="pext-badge pext-signed"
        title={`Signed release recorded in libs.lock (${x.signer ?? 'registry'})`}
      >
        signed
      </span>
    );
  return <span className="pext-badge pext-unsigned">unsigned</span>;
}

function ExtCard({
  x,
  scopeWorld,
  infoWorld,
  onChanged,
  openFolder,
  setErr,
}: {
  x: ExtView;
  scopeWorld: WorldConfig | null;
  infoWorld: WorldConfig | null;
  onChanged(): void;
  openFolder(path: string): void;
  setErr(msg: string): void;
}) {
  const engine = useUi((s) => s.engine);
  const [devAsk, setDevAsk] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const run = (p: Promise<void> | undefined, done?: string): void => {
    setErr('');
    void p
      ?.then(() => {
        if (done) setNote(done);
        onChanged();
      })
      .catch((e: unknown) => setErr(errText(e)));
  };
  const sw = (state: 'on' | 'off' | 'default'): void =>
    run(engine?.setExtension(scopeWorld?.id ?? '', x.id, state));
  const pickDev = (): void => {
    void engine
      ?.pickFolder(`Choose the folder to load ${x.id} from`, x.dev ? x.dir : '')
      .then((p) => p && setDevAsk(p))
      .catch((e: unknown) => setErr(errText(e)));
  };
  const swId = `pext-sw-${x.id}`;
  const own = x.override === undefined || x.override === null ? '' : x.override ? 'on' : 'off';
  return (
    <li className="pext-card" aria-label={x.id}>
      <div className="pext-head">
        <strong>{x.id}</strong> <span className="hint">{x.version || 'version unknown'}</span>{' '}
        <SignBadge x={x} />
        {infoWorld && (
          <span className={`pext-badge ${x.running ? 'pext-on' : ''}`}>
            {x.running ? `running in ${infoWorld.name}` : `not running in ${infoWorld.name}`}
          </span>
        )}
      </div>
      {x.description && <div>{x.description}</div>}
      <dl className="pext-facts">
        <dt>Loaded from</dt>
        <dd>
          {x.source}
          {x.dir && (
            <>
              : <code className="pscr-path">{x.dir}</code>
            </>
          )}
        </dd>
        <dt>Permissions it asks for</dt>
        <dd>{x.permissions.length ? x.permissions.join(', ') : 'none declared'}</dd>
        {infoWorld && (
          <>
            <dt>Holds in {infoWorld.name}</dt>
            <dd>
              {x.grants.length ? x.grants.join(', ') : 'nothing'}
              {x.id === 'cmcp-0.2' && (
                <span className="hint">
                  {' '}
                  (cmcp-0.2 gets the GMCP packages its game declares automatically, for that world only and
                  only while CMCP runs there)
                </span>
              )}
            </dd>
          </>
        )}
      </dl>
      <div className="pref-buttons">
        <label htmlFor={swId}>{scopeWorld ? `In ${scopeWorld.name}:` : 'In every world:'}</label>
        {scopeWorld ? (
          <select
            id={swId}
            value={own}
            onChange={(e) => sw((e.target.value || 'default') as 'on' | 'off' | 'default')}
          >
            <option value="">As in all worlds ({x.global ? 'on' : 'off'})</option>
            <option value="on">On</option>
            <option value="off">Off</option>
          </select>
        ) : (
          <input
            id={swId}
            type="checkbox"
            checked={x.global}
            disabled={!x.starts}
            onChange={(e) => sw(e.target.checked ? 'on' : 'off')}
          />
        )}
        {scopeWorld && own !== '' && <span className="pref-tag">Overridden</span>}
        <button
          type="button"
          disabled={!x.starts || !x.dir}
          onClick={() => run(engine?.reloadExtension(scopeWorld?.id ?? '', x.id), `${x.id} reloaded.`)}
        >
          Reload
        </button>
        <button type="button" disabled={!x.dir} onClick={() => openFolder(x.dir)}>
          Show folder
        </button>
        {x.dev ? (
          <button
            type="button"
            onClick={() =>
              run(engine?.setExtensionDev(x.id, ''), `${x.id} loads from its installed copy again.`)
            }
          >
            Use the installed copy
          </button>
        ) : (
          <button type="button" disabled={!x.starts} onClick={pickDev}>
            Load from a folder...
          </button>
        )}
      </div>
      {x.note && <div className="hint pext-note">{x.note}</div>}
      {x.id === 'cmcp-0.2' && !x.enabled && !x.note && (
        <div className="hint pext-note">With cmcp-0.2 off there is no CMCP screen in that world.</div>
      )}
      {devAsk && (
        <div
          className="pext-confirm"
          role="alertdialog"
          aria-label={`Load ${x.id} from a development folder`}
        >
          <p>
            Load {x.id} from <code className="pscr-path">{devAsk}</code>? This copy is{' '}
            <strong>unsigned and unchecked</strong>: its code runs with the extension’s permissions in every
            world where the extension is on. Reload picks up your edits.
          </p>
          <span className="pref-buttons">
            <button
              type="button"
              onClick={() => {
                const d = devAsk;
                setDevAsk(null);
                run(engine?.setExtensionDev(x.id, d), `${x.id} now loads from ${d}.`);
              }}
            >
              Load the development copy
            </button>
            <button type="button" onClick={() => setDevAsk(null)}>
              Cancel
            </button>
          </span>
        </div>
      )}
      {note && (
        <div className="hint" role="status">
          {note}
        </div>
      )}
    </li>
  );
}

/** The extension list with its actions. */
export function ExtensionsPanel({
  scopeWorld,
  openFolder,
}: {
  scopeWorld: WorldConfig | null;
  openFolder(path: string): void;
}) {
  const engine = useUi((s) => s.engine);
  const infoWorld = useInfoWorld(scopeWorld);
  const [exts, setExts] = useState<ExtView[] | null>(null);
  const [err, setErr] = useState('');
  const [upd, setUpd] = useState<LibEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const infoId = infoWorld?.id ?? '';
  const load = useCallback((): void => {
    void engine
      ?.extensions(infoId)
      .then(setExts)
      .catch((e: unknown) => setErr(errText(e)));
  }, [engine, infoId]);
  useEffect(load, [load]);
  useEffect(() => engine?.on('extensions', load), [engine, load]);

  const check = (): void => {
    if (!engine) return;
    setBusy(true);
    setErr('');
    setMsg('');
    void engine
      .checkLibraryUpdates()
      .then((l) => setUpd(l.filter((x) => (exts ?? []).some((e) => e.id === x.id))))
      .catch((e: unknown) => setErr(errText(e)))
      .finally(() => setBusy(false));
  };
  const install = (): void => {
    if (!engine) return;
    setBusy(true);
    void engine
      .updateLibraries()
      .then((done) => {
        setMsg(done.length ? `${done.join('. ')}.` : 'Nothing to install.');
        setUpd(null);
        load();
      })
      .catch((e: unknown) => setErr(errText(e)))
      .finally(() => setBusy(false));
  };
  const updates = (upd ?? []).filter((u) => u.update);
  return (
    <div className="pref-stack">
      <span className="pref-buttons">
        <button type="button" disabled={busy} onClick={check}>
          {busy && !upd ? 'Checking…' : 'Check for updates'}
        </button>
        {updates.length > 0 && (
          <button type="button" disabled={busy} onClick={install}>
            Install {updates.map((u) => `${u.id} ${u.latest}`).join(', ')}
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            void engine
              ?.libFolder()
              .then(openFolder)
              .catch((e: unknown) => setErr(errText(e)))
          }
        >
          Show folder
        </button>
      </span>
      {upd && updates.length === 0 && <span className="hint">Every extension is the newest release.</span>}
      {msg && (
        <span className="hint" role="status">
          {msg}
        </span>
      )}
      {err && (
        <span role="alert" className="err">
          {err}
        </span>
      )}
      {exts && exts.length === 0 && <span className="hint">No extension is installed.</span>}
      <ul className="pext-list" aria-label="Extensions">
        {(exts ?? []).map((x) => (
          <ExtCard
            key={x.id}
            x={x}
            scopeWorld={scopeWorld}
            infoWorld={infoWorld}
            onChanged={load}
            openFolder={openFolder}
            setErr={setErr}
          />
        ))}
      </ul>
    </div>
  );
}

/** The Extensions tab's sections. */
export function extensionsSections(c: PrefsCtx): SectionDef[] {
  const inWorld = c.scope === 'world' && !!c.world;
  return [
    {
      id: 'installed',
      title: 'Installed',
      rows: [
        {
          id: 'installed',
          label: inWorld && c.world ? `Extensions in ${c.world.name}` : 'Extensions',
          hint: 'Client extensions run beside every world: cmcp-0.2 draws CMCP screens, wpmu-ui is the toolkit they draw with. The switches are shared with wpmu (/extensions).',
          keys: [
            'cmcp-0.2',
            'wpmu-ui',
            'extension',
            'enable',
            'disable',
            'developer',
            'dev',
            'reload',
            'update',
          ],
          per: 'both',
          group: true,
          wide: true,
          control: () => <ExtensionsPanel scopeWorld={inWorld ? c.world : null} openFolder={c.openFolder} />,
        },
      ],
    },
  ];
}
