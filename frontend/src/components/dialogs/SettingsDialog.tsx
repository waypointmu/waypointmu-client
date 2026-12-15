// The Preferences window (docs/design/06 "A Preferences window organised like a browser's
// settings"): a sidebar of 13 tabs in four groups, titled sections of rows (label, one-line
// explanation, control), a search box that filters rows across every tab, a scope switch (All
// worlds or This world), changes applied at once with Undo for ten seconds, and a deep-link id for
// every tab and row (prefs://<tab>/<row>; useUi.openPrefs, the `dialog` event "prefs://...").
import { useSpeech } from '../../state/speech';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import { useSessions, useSettings, useUi, setBufferCap } from '../../state/stores';
import { seedHistory } from '../../state/history';
import type { LayoutInfo, ScriptFolders, Settings, WorldConfig } from '../../api/types';
import { parseThemeJson, setThemes, useThemeVersion } from '../../themes';
import { LIMITS, parseLimit } from '../../lib/scriptLimits';
import type { LimitName } from '../../lib/scriptLimits';
import { Dialog } from './Dialog';
import { GROUPS, countMatches, filterTab, parseLink, rowDomId } from './prefs/model';
import type { RowDef, TabDef } from './prefs/model';
import { buildTabs, withLimit } from './prefs/tabs';
import type { PrefsCtx, Scope } from './prefs/tabs';
import { applyWebProfile } from './prefs/webProfile';
import { applyHiddenFeatures } from './prefs/features';

/** How long Undo stays offered after a change. */
const UNDO_MS = 10_000;

interface UndoRecord {
  /** what changed, to merge a burst of edits of one field into one undo */
  key: string;
  run(): void;
}

function PrefRow({ tab, row, scope }: { tab: string; row: RowDef; scope: Scope }) {
  const domId = rowDomId(tab, row.id);
  const ctlId = `${domId}-ctl`;
  const per = row.per ?? 'global';
  const inWorld = scope === 'world';
  const dim = inWorld ? per === 'global' : per === 'world';
  const why = dim ? (inWorld ? 'The same in every world.' : 'Set per world: choose This world above.') : '';
  const showControl = !row.notYet && row.control && !(dim && per === 'world');
  const cls = ['pref-row', dim ? 'dim' : '', row.wide ? 'wide' : '', row.notYet ? 'not-yet' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cls} id={domId} data-link={`prefs://${tab}/${row.id}`}>
      <div className="pref-text">
        <span className="pref-head">
          {showControl && !row.group ? (
            <label htmlFor={ctlId} className="pref-label">
              {row.label}
            </label>
          ) : (
            <span className="pref-label" id={`${domId}-label`}>
              {row.label}
            </span>
          )}
          {inWorld && per === 'both' && row.overridden && <span className="pref-tag">Overridden</span>}
        </span>
        {row.hint && <span className="hint">{row.hint}</span>}
        {why && <span className="hint pref-why">{why}</span>}
      </div>
      {showControl && (
        <div className="pref-ctl">
          {row.group ? (
            <div role="group" aria-labelledby={`${domId}-label`} className="pref-fs">
              {dim ? <fieldset disabled>{row.control?.(ctlId)}</fieldset> : row.control?.(ctlId)}
            </div>
          ) : (
            <fieldset className="pref-fs" disabled={dim}>
              {row.control?.(ctlId)}
            </fieldset>
          )}
          {inWorld && per === 'both' && row.overridden && row.reset && (
            <button type="button" className="pref-reset" onClick={row.reset}>
              Reset to global
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function SettingsDialog() {
  const engine = useUi((s) => s.engine);
  const settings = useSettings((s) => s.settings);
  const worlds = useUi((s) => s.worlds);
  const fg = useSessions((s) => s.fg);
  const fgWorldId = useSessions((s) => (s.fg ? s.sessions[s.fg]?.worldId : undefined));
  const fgWorld = worlds.find((w) => w.id === fgWorldId) ?? null;
  const target = useUi((s) => s.prefsTarget);

  const initial = parseLink(target ?? '');
  const [tab, setTab] = useState<string>(initial.tab ?? 'general');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('global');
  const [err, setErr] = useState('');
  const [limitErr, setLimitErr] = useState<Partial<Record<LimitName, string>>>({});
  const [undo, setUndo] = useState<UndoRecord | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useThemeVersion((s) => s.version); // re-render when the themes folder changes
  const [themesDir, setThemesDir] = useState('');
  const [stored, setStored] = useState<number | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [folders, setFolders] = useState<ScriptFolders | null>(null);
  const [layouts, setLayouts] = useState<LayoutInfo[]>([]);
  const speech = useSpeech((x) => x.info);
  const world = scope === 'world' ? fgWorld : null;
  const effScope: Scope = world ? 'world' : 'global';

  useEffect(() => {
    if (!engine) return;
    void engine
      .scriptFolders()
      .then(setFolders)
      .catch(() => undefined);
    void engine
      .themesDir()
      .then(setThemesDir)
      .catch(() => undefined);
    // a file may have been dropped in since the last look
    void engine
      .listThemes()
      .then(setThemes)
      .catch(() => undefined);
    void engine
      .listLayouts()
      .then(setLayouts)
      .catch(() => undefined);
  }, [engine]);

  // how many commands the foreground world has stored (refreshed when the size setting changes)
  useEffect(() => {
    if (!engine || !fg) {
      setStored(null);
      return;
    }
    let live = true;
    void engine
      .history(fg, '', { limit: 1 })
      .then((p) => live && setStored(p.total))
      .catch(() => live && setStored(null));
    return () => {
      live = false;
    };
  }, [engine, fg, settings.historyMax]);

  useEffect(() => () => void (undoTimer.current && clearTimeout(undoTimer.current)), []);

  const remember = (key: string, run: () => void): void => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    // a burst of edits of one field (typing a font name) undoes as one change
    setUndo((cur) => (cur && cur.key === key ? cur : { key, run }));
    undoTimer.current = setTimeout(() => setUndo(null), UNDO_MS);
  };
  const runUndo = (): void => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    const u = undo;
    setUndo(null);
    u?.run();
  };

  // ---- saving: settings apply at once and persist through the engine
  const apply = (next: Settings): void => {
    useSettings.getState().set(next);
    if (next.scrollbackLines) setBufferCap(next.scrollbackLines);
    void engine?.saveSettings(next).catch((e: unknown) => setErr(String(e)));
  };
  const update = (patch: Partial<Settings>): void => {
    const prev = useSettings.getState().settings;
    apply({ ...prev, ...patch });
    setErr('');
    remember(`s:${Object.keys(patch).sort().join(',')}`, () => apply(prev));
  };

  const storeWorld = (next: WorldConfig): Promise<WorldConfig | void> =>
    engine
      ? engine.saveWorld(next).then((saved) => {
          const ui = useUi.getState();
          ui.setWorlds(ui.worlds.map((x) => (x.id === saved.id ? saved : x)));
          return saved;
        })
      : Promise.resolve();
  const updateWorld = (patch: Partial<WorldConfig>): void => {
    const prev = useUi.getState().worlds.find((x) => x.id === world?.id);
    if (!prev) return;
    setErr('');
    void storeWorld({ ...prev, ...patch })
      .then(() =>
        remember(`w:${prev.id}:${Object.keys(patch).sort().join(',')}`, () => void storeWorld(prev)),
      )
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  };

  /** One script limit: checked here for its form, then saved (globally or on the world); Go validates the rest. */
  const saveLimit = (name: LimitName, text: string): void => {
    const def = LIMITS.find((d) => d.name === name);
    if (!def) return;
    const r = parseLimit(def, text);
    const fail = (msg: string): void => setLimitErr((cur) => ({ ...cur, [name]: msg }));
    const ok = (): void =>
      setLimitErr((cur) => {
        const { [name]: _gone, ...rest } = cur;
        return rest;
      });
    if (r.error) return fail(r.error);
    const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));
    if (world) {
      const prev = useUi.getState().worlds.find((x) => x.id === world.id) ?? world;
      const lim = withLimit(prev.scriptLimits, name, r.value);
      void storeWorld({ ...prev, scriptLimits: Object.keys(lim).length ? lim : undefined })
        .then(() => {
          ok();
          remember(`w:${prev.id}:limit:${name}`, () => void storeWorld(prev));
        })
        .catch((e: unknown) => fail(why(e)));
      return;
    }
    const prev = useSettings.getState().settings;
    const next = { ...prev, scriptLimits: withLimit(prev.scriptLimits, name, r.value) };
    if (!engine) return;
    void engine
      .saveSettings(next)
      .then(() => {
        useSettings.getState().set(next);
        ok();
        remember(`s:limit:${name}`, () => apply(prev));
      })
      .catch((e: unknown) => fail(why(e)));
  };

  // ---- folders and files
  const openFolder = (path: string): void => {
    void engine?.openFolder(path).catch((e: unknown) => setErr(String(e)));
  };
  const changeThemesDir = (dir: string): void => {
    const next = { ...useSettings.getState().settings, themesDir: dir };
    useSettings.getState().set(next);
    void engine
      ?.saveSettings(next)
      .then(() => engine.themesDir())
      .then(setThemesDir)
      .catch((e: unknown) => setErr(String(e)));
  };
  const browseThemes = (): void => {
    void engine
      ?.pickFolder('Choose the themes folder', settings.themesDir || themesDir)
      .then((p) => p && changeThemesDir(p))
      .catch((e: unknown) => setErr(String(e)));
  };
  const browseScripts = (): void => {
    void engine
      ?.pickFolder('Choose the scripts folder', settings.scriptsDir ?? '')
      .then((p) => p && update({ scriptsDir: p }))
      .catch((e: unknown) => setErr(String(e)));
  };
  const importTheme = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const t = parseThemeJson(await f.text());
      if (!engine) throw new Error('not connected to the engine');
      await engine.saveTheme(t.id, JSON.stringify(JSON.parse(await f.text()), null, 2));
      setThemes(await engine.listThemes());
      update({ theme: t.id });
      setErr('');
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    }
    e.target.value = '';
  };
  const clearHistory = (): void => {
    if (!engine || !fg) return;
    void engine
      .clearHistory(fg)
      .then(() => {
        setStored(0);
        setConfirmClear(false);
        void seedHistory(engine, fg);
      })
      .catch((e: unknown) => setErr(String(e)));
  };

  // ---- deep links
  const [focusRow, setFocusRow] = useState(
    initial.row ? rowDomId(initial.tab ?? 'general', initial.row) : '',
  );
  const goTo = (link: string): void => {
    const l = parseLink(link);
    if (!l.tab) return;
    setQuery('');
    setTab(l.tab);
    setFocusRow(l.row ? rowDomId(l.tab, l.row) : '');
  };
  // a deep link asked for while the window is open (or the one it opened with)
  useEffect(() => {
    if (!target) return;
    goTo(target);
    useUi.setState({ prefsTarget: null });
  }, [target]);
  useEffect(() => {
    if (!focusRow) return;
    const el = document.getElementById(focusRow);
    el?.scrollIntoView?.({ block: 'center' });
    el?.querySelector<HTMLElement>('input,select,textarea,button')?.focus();
    setFocusRow('');
  }, [focusRow, tab]);

  const ctx: PrefsCtx = {
    engine,
    settings,
    scope: effScope,
    world,
    update,
    updateWorld,
    setErr,
    openFolder,
    openDialog: (d) => useUi.getState().openDialog(d),
    goTo,
    themesDir,
    changeThemesDir,
    browseThemes,
    importTheme: (e) => void importTheme(e),
    exportTheme: (id) => {
      void engine?.exportTheme?.(id).catch((e: unknown) => setErr(String(e)));
    },
    folders,
    browseScripts,
    history: { fg, stored, confirm: confirmClear, setConfirm: setConfirmClear, clear: clearHistory },
    layouts,
    speech,
    limitErr,
    saveLimit,
  };
  const tabs: TabDef[] = applyWebProfile(applyHiddenFeatures(buildTabs(ctx)));
  const q = query.trim();
  const counts = new Map(tabs.map((t) => [t.id, countMatches(t, q)]));
  const visible = tabs.filter((t) => !q || (counts.get(t.id) ?? 0) > 0);
  // while searching, stay on the chosen tab if it has matches, else show the first tab that does
  const shownTab = visible.find((t) => t.id === tab) ?? visible[0] ?? null;
  const sections = shownTab ? filterTab(shownTab, q) : [];

  const tabKeys = (e: KeyboardEvent<HTMLButtonElement>, id: string): void => {
    const i = visible.findIndex((t) => t.id === id);
    let j = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') j = (i + 1) % visible.length;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') j = (i - 1 + visible.length) % visible.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = visible.length - 1;
    if (j < 0) return;
    e.preventDefault();
    setTab(visible[j].id);
    document.getElementById(`prefs-tab-${visible[j].id}`)?.focus();
  };

  return (
    <Dialog title="Preferences" onClose={() => useUi.getState().openDialog(null)} wide size="prefs">
      <div className="prefs-top">
        <input
          type="search"
          className="prefs-search"
          aria-label="Search settings"
          placeholder="Search settings"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-autofocus
        />
        <div className="prefs-scope" role="group" aria-label="Which worlds the settings apply to">
          <button type="button" aria-pressed={effScope === 'global'} onClick={() => setScope('global')}>
            All worlds
          </button>
          <button
            type="button"
            aria-pressed={effScope === 'world'}
            disabled={!fgWorld}
            title={fgWorld ? undefined : 'Open a saved world to change its own settings'}
            onClick={() => setScope('world')}
          >
            {fgWorld ? `This world: ${fgWorld.name}` : 'This world'}
          </button>
        </div>
        <span className="prefs-undo" role="status">
          {undo && (
            <>
              Changed.{' '}
              <button type="button" onClick={runUndo}>
                Undo
              </button>
            </>
          )}
        </span>
      </div>
      <div className="prefs">
        <div
          className="prefs-side"
          role="tablist"
          aria-orientation="vertical"
          aria-label="Preferences sections"
        >
          {GROUPS.map((g) => {
            const ts = visible.filter((t) => t.group === g);
            if (ts.length === 0) return null;
            return (
              <div key={g} className="prefs-group" role="presentation">
                <div className="prefs-group-name" role="presentation">
                  {g}
                </div>
                {ts.map((t) => {
                  const sel = shownTab?.id === t.id;
                  return (
                    <button
                      key={t.id}
                      id={`prefs-tab-${t.id}`}
                      type="button"
                      role="tab"
                      aria-selected={sel}
                      aria-controls="prefs-panel"
                      tabIndex={sel ? 0 : -1}
                      className={sel ? 'sel' : ''}
                      data-link={`prefs://${t.id}`}
                      onClick={() => setTab(t.id)}
                      onKeyDown={(e) => tabKeys(e, t.id)}
                    >
                      {t.label}
                      {q && <span className="prefs-count"> ({counts.get(t.id)})</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
        <div
          className="prefs-panel"
          id="prefs-panel"
          role="tabpanel"
          aria-labelledby={shownTab ? `prefs-tab-${shownTab.id}` : undefined}
        >
          {!shownTab && <p className="hint">No setting matches “{q}”.</p>}
          {effScope === 'world' && world && shownTab && (
            <p className="hint prefs-scope-note">
              Showing {world.name}: rows marked Overridden differ from all worlds; dimmed rows are the same
              everywhere.
            </p>
          )}
          {shownTab &&
            sections.map((sec) => (
              <section
                key={sec.id}
                className="prefs-section"
                aria-labelledby={`prefs-sec-${shownTab.id}-${sec.id}`}
              >
                <h3 id={`prefs-sec-${shownTab.id}-${sec.id}`}>{sec.title}</h3>
                {sec.rows.map((r) => (
                  <PrefRow key={r.id} tab={shownTab.id} row={r} scope={effScope} />
                ))}
              </section>
            ))}
        </div>
      </div>
      {err && (
        <p role="alert" className="err">
          {err}
        </p>
      )}
    </Dialog>
  );
}
