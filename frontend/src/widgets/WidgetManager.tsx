// Widget Manager: the player's widget definitions. A list on the left; New, Edit and Delete on the
// right, with what the widget loads (a script file, a package, or a new script written here), the
// region it opens in, the worlds it is on for and the GMCP messages that suggest it.
import { useEffect, useState } from 'react';
import { Dialog } from '../components/dialogs/Dialog';
import { LazyCodeEditor } from '../components/codeeditor';
import { useUi } from '../state/stores';
import type { UserWidget, UserWidgetDef } from '../api/types';
import { frontWorld, titleOf, useUserWidgets } from './userWidgets';
import { IconPicker } from './IconPicker';
import './userWidgets.css';

type Loads = 'script' | 'package' | 'new';
type Scope = 'off' | 'world' | 'all';

interface Draft {
  /** the id it has now; '' for a new one */
  was: string;
  builtIn: boolean;
  id: string;
  name: string;
  icon: string;
  loads: Loads;
  script: string;
  pkg: string;
  lang: 'js' | 'lua';
  region: string;
  suggest: string;
  scope: Scope;
}

const scopeOf = (w: UserWidget): Scope => (w.all ? 'all' : w.enabled ? 'world' : 'off');
const draftOf = (w?: UserWidget): Draft => ({
  was: w?.id ?? '',
  builtIn: !!w?.builtIn,
  id: w?.id ?? '',
  name: w?.name ?? '',
  icon: w?.icon ?? '',
  loads: w?.package ? 'package' : 'script',
  script: w?.script ?? '',
  pkg: w?.package ?? '',
  lang: 'js',
  region: w?.region || 'right',
  suggest: (w?.suggest ?? []).join(', '),
  scope: w ? scopeOf(w) : 'world',
});

const idFrom = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|-+$/g, '')
    .slice(0, 64);

const REGIONS = ['left', 'right', 'top', 'bottom'] as const;
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function WidgetManager() {
  const engine = useUi((s) => s.engine);
  const world = frontWorld();
  const data = useUserWidgets((s) => s.by[world.id]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [code, setCode] = useState<{ path: string; text: string; saved: string } | null>(null);
  const [error, setError] = useState('');
  const [sure, setSure] = useState(false);
  useEffect(() => {
    const load = (): void => void useUserWidgets.getState().load(world.id);
    load();
    return engine?.on?.('widgets-changed', load);
  }, [engine, world.id]);
  const list = data?.widgets ?? [];
  const close = (): void => useUi.getState().openDialog(null);
  const open = (w?: UserWidget): void => {
    setDraft({ ...draftOf(w), ...(!w && !world.id ? { scope: 'off' as Scope } : {}) });
    setCode(null);
    setError('');
    setSure(false);
  };
  const set = (patch: Partial<Draft>): void => setDraft((d) => (d ? { ...d, ...patch } : d));
  const fail = (e: unknown): void => setError(String(e instanceof Error ? e.message : e));

  const edit = async (path: string): Promise<void> => {
    if (!engine?.userWidgetScriptRead) return;
    try {
      const text = await engine.userWidgetScriptRead(path);
      setCode({ path, text, saved: text });
      setError('');
    } catch (e) {
      fail(e);
    }
  };
  const newScript = async (): Promise<void> => {
    if (!draft || !engine?.userWidgetNewScript) return;
    const id = draft.id || idFrom(draft.name);
    if (!id) return setError('Give the widget a name first: the file is named after it.');
    try {
      const path = await engine.userWidgetNewScript(id, draft.lang);
      set({ script: path, loads: 'script' });
      await edit(path);
    } catch (e) {
      fail(e);
    }
  };
  const browse = async (): Promise<void> => {
    try {
      const path = await engine?.pickWidgetScript?.();
      if (path) set({ script: path });
    } catch (e) {
      fail(e);
    }
  };
  const save = async (): Promise<void> => {
    if (!draft || !engine?.userWidgetSave || !engine.userWidgetSwitch) return;
    const id = draft.was || draft.id || idFrom(draft.name);
    if (!id) return setError('Give the widget a name.');
    const def: UserWidgetDef = {
      id,
      name: draft.name.trim() || undefined,
      icon: draft.icon.trim() || undefined,
      region: draft.region,
      suggest: draft.suggest
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      ...(draft.loads === 'package' ? { package: draft.pkg } : { script: draft.script }),
    };
    try {
      if (code && code.text !== code.saved && engine.userWidgetScriptSave) await engine.userWidgetScriptSave(code.path, code.text);
      if (!draft.builtIn) await engine.userWidgetSave(def, draft.was);
      const before = list.find((w) => w.id === draft.was);
      const was = before ? scopeOf(before) : 'off';
      if (draft.scope !== was) {
        if (was === 'all') await engine.userWidgetSwitch(world.id, id, false, true);
        if (draft.scope === 'all') await engine.userWidgetSwitch(world.id, id, true, true);
        else if (draft.scope === 'world') await engine.userWidgetSwitch(world.id, id, true, false);
        else if (was === 'world') await engine.userWidgetSwitch(world.id, id, false, false);
      }
      await useUserWidgets.getState().load(world.id);
      setDraft(null);
      setCode(null);
      setError('');
    } catch (e) {
      fail(e);
    }
  };
  const remove = async (): Promise<void> => {
    if (!draft?.was || !engine?.userWidgetDelete) return;
    if (!sure) return setSure(true);
    try {
      await engine.userWidgetDelete(draft.was);
      await useUserWidgets.getState().load(world.id);
      setDraft(null);
      setCode(null);
    } catch (e) {
      fail(e);
    }
  };

  const seg = <T extends string>(value: T, options: readonly (readonly [T, string])[], pick: (v: T) => void, locked = false) => (
    <div className="uw-seg" role="group">
      {options.map(([v, label]) => (
        <button key={v} type="button" aria-pressed={v === value} disabled={locked} onClick={() => pick(v)}>
          {label}
        </button>
      ))}
    </div>
  );
  const fixed = !!draft?.builtIn;
  return (
    <Dialog title="Widget Manager" onClose={close} wide>
      <div className="uw-manager">
        <div className="uw-list">
          <button type="button" className="uw-new" onClick={() => open()}>
            New widget
          </button>
          {list.map((w) => (
            <button key={w.id} type="button" className="uw-item" aria-current={draft?.was === w.id} onClick={() => open(w)}>
              <span className="uw-icon" aria-hidden="true">
                {w.icon || titleOf(w).slice(0, 1).toUpperCase()}
              </span>
              <span className="uw-name">
                {titleOf(w)}
                <small>{w.missing || (w.all && w.enabled ? 'On in all worlds' : w.enabled ? `On in ${world.name}` : w.suggested ? 'Off. This game suggests it' : 'Off')}</small>
              </span>
            </button>
          ))}
        </div>
        {!draft ? (
          <div className="uw-empty">
            <p>A widget is something of yours that you can put on the screen: a script, or an installed package.</p>
            <p>Nothing of it is loaded until you switch it on.</p>
          </div>
        ) : (
          <div className="uw-form">
            <div className="uw-field">
              <label htmlFor="uw-name">Name</label>
              <input id="uw-name" type="text" value={draft.name} placeholder={draft.was || 'Party health'} disabled={fixed} onChange={(e) => set({ name: e.target.value })} />
            </div>
            <div className="uw-field">
              <label htmlFor="uw-icon">Icon</label>
              <IconPicker id="uw-icon" value={draft.icon} fallback={(draft.name || draft.id || '?').slice(0, 1).toUpperCase()} disabled={fixed} onChange={(icon) => set({ icon })} />
            </div>
            <div className="uw-field">
              <span className="uw-label">Loads</span>
              {seg<Loads>(
                draft.loads,
                [
                  ['script', 'Script file'],
                  ['package', 'Package'],
                  ['new', 'New script'],
                ],
                (loads) => {
                  set({ loads });
                  setCode(null);
                },
                fixed,
              )}
              {draft.loads === 'script' && (
                <>
                  <div className="uw-row">
                    <input type="text" aria-label="Script file" value={draft.script} placeholder="A .js or .lua file" onChange={(e) => set({ script: e.target.value })} />
                    <button type="button" onClick={() => void browse()}>
                      Choose...
                    </button>
                    <button type="button" disabled={!draft.script} onClick={() => void edit(draft.script)}>
                      Edit script
                    </button>
                  </div>
                  <p className="uw-note">It runs as your scripts do with /loadjs or /loadlua.</p>
                </>
              )}
              {draft.loads === 'package' && (
                <>
                  <select aria-label="Package" value={draft.pkg} disabled={fixed} onChange={(e) => set({ pkg: e.target.value })}>
                    <option value="">Choose an installed package</option>
                    {[...new Set([...(data?.packages ?? []), ...(draft.pkg ? [draft.pkg] : [])])].map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  <p className="uw-note">The package keeps the permissions you gave it in the Package Manager.</p>
                </>
              )}
              {draft.loads === 'new' && (
                <div className="uw-row">
                  {seg<'js' | 'lua'>(
                    draft.lang,
                    [
                      ['js', 'JavaScript'],
                      ['lua', 'Lua'],
                    ],
                    (lang) => set({ lang }),
                  )}
                  <button type="button" onClick={() => void newScript()}>
                    Create and open in the editor
                  </button>
                </div>
              )}
              {code && draft.loads === 'script' && (
                <div className="uw-editor">
                  <LazyCodeEditor key={code.path} value={code.text} height={180} ariaLabel="Widget script" balanceMode="lenient" onChange={(text: string) => setCode((c) => (c ? { ...c, text } : c))} />
                </div>
              )}
            </div>
            <div className="uw-field">
              <span className="uw-label">Show in</span>
              {seg<string>(
                draft.region,
                REGIONS.map((r) => [r, cap(r)] as const),
                (region) => set({ region }),
                fixed,
              )}
            </div>
            <div className="uw-field">
              <span className="uw-label">On for</span>
              {seg<Scope>(
                draft.scope,
                [['off', 'Off'], ...(world.id ? ([['world', `This world (${world.name})`]] as const) : []), ['all', 'All worlds']],
                (scope) => set({ scope }),
              )}
            </div>
            <div className="uw-field">
              <label htmlFor="uw-suggest">Suggest when the game sends</label>
              <input id="uw-suggest" type="text" value={draft.suggest} placeholder="Room.Info, Char.Vitals" disabled={fixed} onChange={(e) => set({ suggest: e.target.value })} />
              <p className="uw-note">A game can only suggest the widget. It is never switched on for you.</p>
            </div>
            {error && (
              <p className="uw-note" role="alert">
                {error}
              </p>
            )}
            <div className="uw-row">
              <button type="button" className="primary" onClick={() => void save()}>
                {draft.was ? 'Save' : 'Create widget'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft(null);
                  setCode(null);
                  setError('');
                }}
              >
                Cancel
              </button>
              {draft.was && !fixed && (
                <button type="button" onClick={() => void remove()}>
                  {sure ? 'Click again to delete' : 'Delete'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
