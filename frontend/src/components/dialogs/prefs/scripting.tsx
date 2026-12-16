// Preferences > Scripting: the scripts folders, the languages (TF always on; Lua and JavaScript on
// or off, globally or per world; the world's Lua dialect), every script limit, where script errors
// show, and the installed libraries with a registry check for updates.
import { useEffect, useState } from 'react';
import type { LibEntry, ScriptErrorsWhere } from '../../../api/scripting';
import type { AddonCommandDecision } from '../../../api/types';
import { useSessions, useUi } from '../../../state/stores';
import { LIMITS, limitText } from '../../../lib/scriptLimits';
import type { LimitDef } from '../../../lib/scriptLimits';
import type { RowDef, SectionDef } from './model';
import type { PrefsCtx } from './tabs';
import { isWebApp } from '../../../lib/host';
import './scripting.css';

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error: /, '');

/** One script limit: text applied on Enter or when the field is left; the save's error under it. */
export function LimitField({
  id,
  def,
  value,
  placeholder,
  error,
  onCommit,
}: {
  id: string;
  def: LimitDef;
  value: string | number | undefined;
  placeholder: string;
  error?: string;
  onCommit(text: string): void;
}) {
  const [draft, setDraft] = useState(limitText(value));
  useEffect(() => setDraft(limitText(value)), [value]);
  const commit = (): void => {
    if (draft.trim() !== limitText(value)) onCommit(draft);
  };
  return (
    <span className="pref-stack">
      <input
        id={id}
        type="text"
        inputMode={def.kind === 'count' ? 'numeric' : 'text'}
        spellCheck={false}
        value={draft}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
      />
      {error && (
        <span id={`${id}-err`} role="alert" className="err">
          {error}
        </span>
      )}
    </span>
  );
}

/** A language's on/off: a checkbox in all worlds, follow/on/off in a world. */
function langRow(c: PrefsCtx, id: 'lua' | 'js', label: string, hint: string, keys: string[]): RowDef {
  const s = c.settings;
  const w = c.world;
  const inWorld = c.scope === 'world' && !!w;
  const globalOff = id === 'lua' ? !!s.luaOff : !!s.jsOff;
  const own = (id === 'lua' ? w?.lua : w?.js) ?? '';
  return {
    id,
    label,
    hint,
    keys,
    per: 'both',
    overridden: inWorld && own !== '',
    reset: () => c.updateWorld({ [id]: '' }),
    control: (cid) =>
      inWorld ? (
        <select
          id={cid}
          value={own}
          onChange={(e) => c.updateWorld({ [id]: e.target.value as '' | 'on' | 'off' })}
        >
          <option value="">As in all worlds ({globalOff ? 'off' : 'on'})</option>
          <option value="on">On</option>
          <option value="off">Off</option>
        </select>
      ) : (
        <input
          id={cid}
          type="checkbox"
          checked={!globalOff}
          onChange={(e) =>
            c.update(id === 'lua' ? { luaOff: !e.target.checked } : { jsOff: !e.target.checked })
          }
        />
      ),
  };
}

/** Built-in libraries: what is installed, where from, and the registry's newer releases. */
export function LibrariesTable({ openFolder }: { openFolder(path: string): void }) {
  const engine = useUi((s) => s.engine);
  const [libs, setLibs] = useState<LibEntry[] | null>(null);
  const [busy, setBusy] = useState<'' | 'check' | 'update'>('');
  const [checked, setChecked] = useState(false);
  const [msg, setMsg] = useState<string[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    void engine
      ?.libraries()
      .then(setLibs)
      .catch((e: unknown) => setErr(errText(e)));
  }, [engine]);
  const check = (): void => {
    if (!engine) return;
    setBusy('check');
    setErr('');
    setMsg([]);
    void engine
      .checkLibraryUpdates()
      .then((l) => {
        setLibs(l);
        setChecked(true);
      })
      .catch((e: unknown) => setErr(errText(e)))
      .finally(() => setBusy(''));
  };
  const update = (): void => {
    if (!engine) return;
    setBusy('update');
    setErr('');
    void engine
      .updateLibraries()
      .then((done) => {
        setMsg(done.length ? done : ['Nothing to install.']);
        setChecked(false);
        return engine.libraries().then(setLibs);
      })
      .catch((e: unknown) => setErr(errText(e)))
      .finally(() => setBusy(''));
  };
  const updates = (libs ?? []).filter((l) => l.update);
  const missing = (libs ?? []).filter((l) => !l.installed);
  // the decisions both clients share (~/.wpmu/state.json): a change is written at once
  const decide = (id: string, field: 'decision' | 'autoUpdate', v: string): void => {
    if (!engine) return;
    setErr('');
    const write = field === 'decision' ? engine.setLibDecision(id, v) : engine.setLibAutoUpdate(id, v);
    void write
      .then(() => engine.libraries().then(setLibs))
      .catch((e: unknown) => setErr(errText(e)));
  };
  return (
    <div className="pref-stack">
      <table className="pref-table" aria-label="Built-in libraries">
        <thead>
          <tr>
            <th scope="col">Library</th>
            <th scope="col">Version</th>
            <th scope="col">Loaded from</th>
            <th scope="col">Signature</th>
            <th scope="col">Decision</th>
            <th scope="col">Updates</th>
            {checked && <th scope="col">Newest</th>}
          </tr>
        </thead>
        <tbody>
          {(libs ?? []).map((l) => (
            <tr key={l.id}>
              <td>{l.id}</td>
              <td>
                {l.installed ? l.version || 'unknown' : 'not installed'}{' '}
                <span className="hint">(needs {l.range})</span>
              </td>
              <td>
                {l.installed ? (
                  <>
                    {l.source}: <code className="pscr-path">{l.dir}</code>
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td>{l.signed ? 'registry-signed' : l.installed ? 'unsigned (local copy)' : '—'}</td>
              <td>
                <select
                  aria-label={`${l.id}: decision`}
                  value={l.decision || 'ask'}
                  onChange={(e) => decide(l.id, 'decision', e.target.value)}
                >
                  <option value="ask">Ask at start</option>
                  <option value="installed">Installed</option>
                  <option value="declined">Declined (do not ask)</option>
                </select>
              </td>
              <td>
                <select
                  aria-label={`${l.id}: updates`}
                  value={l.autoUpdate || 'ask'}
                  onChange={(e) => decide(l.id, 'autoUpdate', e.target.value)}
                >
                  <option value="ask">Ask</option>
                  <option value="on">Install automatically</option>
                  <option value="off">Never</option>
                </select>
              </td>
              {checked && (
                <td>
                  {l.latest ?? 'not in the registry'}
                  {l.update && <span className="pref-tag pscr-new">update</span>}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <span className="pref-buttons">
        <button type="button" disabled={!!busy} onClick={check}>
          {busy === 'check' ? 'Checking…' : 'Check for updates'}
        </button>
        {(updates.length > 0 || (checked && missing.length > 0)) && (
          <button type="button" disabled={!!busy} onClick={update}>
            {busy === 'update'
              ? 'Installing…'
              : `Install ${updates.length + (checked ? missing.length : 0)} update(s)`}
          </button>
        )}
        {missing.length > 0 && (
          <button type="button" onClick={() => useUi.getState().openDialog('libraries')}>
            Libraries...
          </button>
        )}
        {!isWebApp() && (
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
        )}
      </span>
      {!isWebApp() && (
        <span className="hint">
          Decisions are shared with wpmu (in <code>state.json</code> in the data folder); a <code>/set wpstate_…</code> line in a
          startup file overrides one for a session. See Help: How the clients start.
        </span>
      )}
      {checked && updates.length === 0 && !err && (
        <span className="hint">Every installed library is the newest release.</span>
      )}
      {msg.length > 0 && (
        <span className="hint" role="status">
          {msg.join('. ')}.
        </span>
      )}
      {err && (
        <span role="alert" className="err">
          {err}
        </span>
      )}
    </div>
  );
}

/** The Scripting tab's sections; on the web without the disk folders, JavaScript and the Mudlet limits. */
export function scriptingSections(c: PrefsCtx): SectionDef[] {
  const all = desktopScriptingSections(c);
  if (!isWebApp()) return all;
  return all
    .filter((sec) => sec.id !== 'files')
    .map((sec) => ({
      ...sec,
      rows: sec.rows.filter((r) => r.id !== 'js' && !r.id.startsWith('mudlet_')),
    }));
}

function desktopScriptingSections(c: PrefsCtx): SectionDef[] {
  const s = c.settings;
  const w = c.world;
  const inWorld = c.scope === 'world' && !!w;
  const f = c.folders;

  const limitRows: RowDef[] = LIMITS.map((def) => {
    const global = s.scriptLimits?.[def.name];
    const own = w?.scriptLimits?.[def.name];
    return {
      id: def.name,
      label: def.label,
      hint: `${def.hint} Default ${def.shown} (${def.name}).`,
      keys: [def.name, 'script limits', 'scriptLimits', 'worldset'],
      per: 'both',
      overridden: inWorld && own !== undefined,
      reset: () => c.saveLimit(def.name, ''),
      control: (cid) => (
        <span className="pref-buttons pscr-limit">
          {def.kind === 'switch' ? (
            <select
              id={cid}
              value={limitText(inWorld ? own : global)}
              onChange={(e) => c.saveLimit(def.name, e.target.value)}
            >
              <option value="">
                {inWorld ? `As all worlds (${limitText(global) || def.shown})` : `Default (${def.shown})`}
              </option>
              <option value="off">Off</option>
              <option value="on">On</option>
            </select>
          ) : (
            <LimitField
              id={cid}
              def={def}
              value={inWorld ? own : global}
              placeholder={inWorld ? (global !== undefined ? String(global) : def.shown) : def.shown}
              error={c.limitErr[def.name]}
              onCommit={(t) => c.saveLimit(def.name, t)}
            />
          )}
          {!inWorld && (
            <button
              type="button"
              disabled={global === undefined}
              aria-label={`Reset ${def.label} to the default`}
              title={`Back to the default, ${def.shown}`}
              onClick={() => c.saveLimit(def.name, '')}
            >
              Default
            </button>
          )}
        </span>
      ),
    };
  });

  const where = (s.scriptErrors ?? 'output') as ScriptErrorsWhere;

  // Addon commands: who may add toolbar buttons and menu items, by scope (waypointmu 06 "Addon commands").
  const CMD_SCOPES: { scope: 'user' | 'installed' | 'world'; label: string; hint: string; def: 'allow' | 'ask' }[] = [
    { scope: 'user', label: 'Your own scripts', hint: 'Lua, JavaScript and TF you wrote or typed (commands_user).', def: 'allow' },
    {
      scope: 'installed',
      label: 'Packages and extensions you installed',
      hint: 'Ask: once, at install or at their first command (commands_installed).',
      def: 'ask',
    },
    {
      scope: 'world',
      label: 'Packages a game delivered',
      hint: 'Packages a game offered; Ask: once per package (commands_world).',
      def: 'ask',
    },
  ];
  const cmdRows: RowDef[] = CMD_SCOPES.map((d) => {
    const global = s.addonCommands?.[d.scope] || '';
    const own = w?.addonCommands?.[d.scope] || '';
    const setGlobal = (v: AddonCommandDecision): void => c.update({ addonCommands: { ...s.addonCommands, [d.scope]: v } });
    const setOwn = (v: AddonCommandDecision): void => c.updateWorld({ addonCommands: { ...w?.addonCommands, [d.scope]: v } });
    return {
      id: `commands-${d.scope}`,
      label: d.label,
      hint: d.hint,
      keys: [`commands_${d.scope}`, 'addon commands', 'addCommand', 'toolbar', 'addonCommands'],
      per: 'both',
      overridden: inWorld && own !== '',
      reset: () => setOwn(''),
      control: (cid) => (
        <select
          id={cid}
          value={inWorld ? own : global || d.def}
          onChange={(e) => (inWorld ? setOwn : setGlobal)(e.target.value as AddonCommandDecision)}
        >
          {inWorld && <option value="">{`As in all worlds (${global || d.def})`}</option>}
          <option value="allow">Allow</option>
          <option value="ask">Ask</option>
          <option value="deny">Deny</option>
        </select>
      ),
    };
  });

  return [
    {
      id: 'files',
      title: 'Files',
      rows: [
        {
          id: 'scripts-dir',
          label: 'Scripts folder',
          hint: 'Where a relative /load, /require, /log and /save start. Empty = the app-data folder. Applies at the next start.',
          keys: ['scriptsDir'],
          control: (cid) => (
            <span className="pref-buttons">
              <input
                id={cid}
                type="text"
                value={s.scriptsDir ?? ''}
                placeholder={f?.appData ?? ''}
                spellCheck={false}
                onChange={(e) => c.update({ scriptsDir: e.target.value })}
              />
              <button type="button" onClick={c.browseScripts}>
                Browse...
              </button>
              <button type="button" onClick={() => c.openFolder(s.scriptsDir || f?.scripts || '')}>
                Open
              </button>
            </span>
          ),
        },
        {
          id: 'lib-dirs',
          label: 'Extra library folders (one per line)',
          hint: 'Searched by /load and /require before the built-in library, so a script of the same name here replaces it. Applies at the next start.',
          keys: ['libDirs'],
          wide: true,
          control: (cid) => (
            <textarea
              id={cid}
              rows={3}
              spellCheck={false}
              value={(s.libDirs ?? []).join('\n')}
              onChange={(e) => c.update({ libDirs: e.target.value.split('\n') })}
            />
          ),
        },
      ],
    },
    {
      id: 'languages',
      title: 'Languages',
      rows: [
        {
          id: 'tf',
          label: 'TinyFugue',
          hint: 'Always on: TF runs your macros, triggers, key bindings and /commands, and cannot be turned off.',
          keys: ['tf', 'tinyfugue'],
          per: 'both',
          control: (cid) => <input id={cid} type="checkbox" checked disabled readOnly />,
        },
        langRow(
          c,
          'lua',
          'Lua',
          'Off: no Lua state, so no Lua triggers, aliases or /lua. /scripts off stops Lua and JavaScript for this session only.',
          ['lua', 'luaOff', 'scripts'],
        ),
        {
          id: 'lua-mode',
          label: 'Lua dialect',
          hint: 'Native: the WaypointMU Lua API. Mudlet: Mudlet’s Lua API (the mudlet-lua library), for Mudlet scripts and packages. Automatic: Mudlet once a Mudlet package is installed in the world, else native. A change stops the world’s Lua state; /lua starts it again.',
          keys: ['lua_mode', 'luaMode', 'mudlet', 'native', 'automatic'],
          per: 'world',
          control: (cid) => (
            <select
              id={cid}
              value={w?.luaMode || ''}
              onChange={(e) => c.updateWorld({ luaMode: e.target.value as '' | 'native' | 'mudlet' })}
            >
              <option value="">Automatic (Mudlet with Mudlet packages)</option>
              <option value="native">Native (WaypointMU)</option>
              <option value="mudlet">Mudlet</option>
            </select>
          ),
        },
        langRow(
          c,
          'js',
          'JavaScript',
          'Off: no JavaScript, so no /js or /loadjs and no client extension where it is off.',
          ['javascript', 'js', 'jsOff'],
        ),
      ],
    },
    {
      id: 'limits',
      title: 'Script limits',
      rows: [
        {
          id: 'limits-about',
          label: 'What the limits stop',
          hint: 'A runaway Lua or JavaScript package, extension or script of your own. TinyFugue is exempt. A world may set its own values (This world), as /worldset does in wpmu.',
          keys: ['limits', 'tf', 'exempt'],
        },
        ...limitRows,
      ],
    },
    {
      id: 'addon-commands',
      title: 'Addon commands',
      rows: [
        {
          id: 'commands-about',
          label: 'Who may add commands',
          hint: 'Scripts and packages can add buttons to the toolbar above the status bar and items to the menu (a game’s addCommand). Each shows who added it; right-click a button to remove it. Deny always wins. In wpmu: /set commands_installed=ask, /worldset <world> commands_world=deny.',
          keys: ['addon commands', 'addCommand', 'toolbar', 'commands'],
        },
        ...cmdRows,
      ],
    },
    {
      id: 'errors',
      title: 'Errors',
      rows: [
        {
          id: 'errors-where',
          label: 'Where script errors show',
          hint: 'Lua and JavaScript errors and warnings. The Script log is a window of its own (View > Script Log, listed while errors go there).',
          keys: ['scriptErrors', 'errors', 'log'],
          control: (cid) => (
            <span className="pref-buttons">
              <select
                id={cid}
                value={where}
                onChange={(e) => c.update({ scriptErrors: e.target.value as ScriptErrorsWhere })}
              >
                <option value="output">In the output</option>
                <option value="log">In the Script log window</option>
                <option value="both">In both</option>
              </select>
              <button type="button" onClick={() => c.openDialog('scriptlog')}>
                Script log...
              </button>
            </span>
          ),
        },
        {
          id: 'stack-traces',
          label: 'Show stack traces',
          hint: isWebApp()
            ? 'Off: an error is one line, without the Lua traceback.'
            : 'Off: an error is one line, without the Lua traceback or the JavaScript call frames.',
          keys: ['scriptStackTraces', 'traceback', 'stack'],
          control: (cid) => (
            <input
              id={cid}
              type="checkbox"
              checked={s.scriptStackTraces ?? true}
              onChange={(e) => c.update({ scriptStackTraces: e.target.checked })}
            />
          ),
        },
      ],
    },
    {
      id: 'package-developer',
      title: 'Package development',
      rows: [
        {
          id: 'developer-mode',
          label: 'Developer mode',
          hint: isWebApp()
            ? 'Unsigned package files may run code, and plain-http games may connect. For people writing packages or running a local game.'
            : 'Unsigned package files and folders may run code. For people writing packages.',
          keys: ['developer', 'unsigned', 'mudcpk', 'gmcp', 'studio'],
          control: (cid) => <DeveloperSwitch id={cid} />,
        },
      ],
    },
    {
      id: 'libraries',
      title: 'Built-in libraries',
      rows: [
        {
          id: 'builtin-libs',
          label: 'Installed libraries',
          hint: isWebApp()
            ? 'The libraries built into this page.'
            : 'Downloaded from the WaypointMU registry and shared with wpmu (wpmu --libs shows the same).',
          keys: ['library', 'tf-lib', 'mudlet-lua', 'update'],
          group: true,
          wide: true,
          control: () => <LibrariesTable openFolder={c.openFolder} />,
        },
      ],
    },
  ];
}

/** Developer mode: the package manager asks before it goes on, so the box follows what it says. */
function DeveloperSwitch({ id }: { id: string }) {
  const engine = useUi((s) => s.engine);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!engine) return undefined;
    void engine
      .developerMode()
      .then((d) => setOn(d.on))
      .catch(() => undefined);
    return engine.on('gplus.developer', (d) => setOn(d.on));
  }, [engine]);
  return (
    <input
      id={id}
      type="checkbox"
      role="switch"
      checked={on}
      onChange={(e) => {
        const world = useSessions.getState().fg ?? '';
        void engine?.setDeveloperMode(world, e.target.checked).catch((x: unknown) => useUi.getState().toast('error', String(x)));
      }}
    />
  );
}
