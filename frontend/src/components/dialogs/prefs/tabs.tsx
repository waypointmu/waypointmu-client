// Every row of the Preferences window, by tab and section (docs/design/06 "Every setting has
// exactly one place"). Each setting squatClient's six-tab Settings dialog had keeps a row here.
import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import type {
  EngineAPI,
  GrantInfo,
  LayoutInfo,
  ProtocolMode,
  ScriptFolders,
  ScriptLimits,
  Settings,
  WorldConfig,
} from '../../../api/types';
import { DEFAULT_FONT } from '../../../api/types';
import { allThemes } from '../../../themes';
import { BUILTIN_LAYOUTS } from '../../../layout/builtin';
import { useSessions, useSettings, useUi } from '../../../state/stores';
import type { DialogId } from '../../../state/stores';
import { useThemeInUse } from '../../../cmcp/pane';
import { useSoundMute } from '../../../state/soundMute';
import { getAudioEngine, useAudioStats } from '../../../cmcp/audio';
import { LIMITS, limitText } from '../../../lib/scriptLimits';
import type { LimitDef, LimitName } from '../../../lib/scriptLimits';
import { describeCap } from '../PermissionPrompt';
import type { RowDef, SectionDef, TabDef } from './model';
import { EmptyArt } from '../../brand/Brand';

export type Scope = 'global' | 'world';

/** What the rows need from the window. */
export interface PrefsCtx {
  engine: EngineAPI | null;
  settings: Settings;
  scope: Scope;
  /** the world "This world" is about (null when the foreground tab is not a saved world) */
  world: WorldConfig | null;
  update(patch: Partial<Settings>): void;
  updateWorld(patch: Partial<WorldConfig>): void;
  setErr(msg: string): void;
  openFolder(path: string): void;
  openDialog(d: DialogId): void;
  /** go to another row: "interfaces/pack-consent" */
  goTo(link: string): void;
  themesDir: string;
  changeThemesDir(dir: string): void;
  browseThemes(): void;
  importTheme(e: ChangeEvent<HTMLInputElement>): void;
  folders: ScriptFolders | null;
  browseScripts(): void;
  history: {
    fg: string | null;
    stored: number | null;
    confirm: boolean;
    setConfirm(v: boolean): void;
    clear(): void;
  };
  layouts: LayoutInfo[];
  limitErr: Partial<Record<LimitName, string>>;
  saveLimit(name: LimitName, text: string): void;
}

// ---------------------------------------------------------------- small parts

/** Which build is running (git commit and build time). */
function BuildStamp() {
  const engine = useUi((s) => s.engine);
  const [b, setB] = useState<{ commit: string; time: string } | null>(null);
  useEffect(() => {
    void engine
      ?.buildInfo()
      .then(setB)
      .catch(() => undefined);
  }, [engine]);
  return (
    <span className="hint" aria-label="Build">
      {b ? `build ${b.commit}, built ${b.time}` : 'unknown'}
    </span>
  );
}

/** Which console theme is drawn now and where it came from. */
function ThemeInUse() {
  const t = useThemeInUse();
  if (!t.theme) return <span className="hint">No console is showing.</span>;
  const from =
    t.source === 'pack'
      ? `downloaded from the game${t.version ? `, version ${t.version}` : ''}`
      : t.source === 'builtin'
        ? 'built in'
        : 'plain (no theme available)';
  return (
    <span className="hint">
      {t.theme} ({from})
    </span>
  );
}

/** "Sound: N played, last: ..." with a Test sound button. */
function SoundDiagnostics() {
  const st = useAudioStats();
  const fg = useSessions((x) => x.fg);
  const mute = useSoundMute((x) => (fg ? (x.by[fg] ?? '') : ''));
  const globalMuted = useSettings((x) => x.settings.soundMuted);
  const why = globalMuted ? 'global' : mute;
  const [res, setRes] = useState('');
  const diagAvailable = useUi((x) => x.diagAvailable);
  return (
    <span className="pref-stack" aria-label="Sound diagnostics">
      <span className="pref-buttons">
        <button
          type="button"
          onClick={() => setRes(getAudioEngine()?.test() ?? 'no sound engine (open a console first)')}
        >
          Test sound
        </button>
        {diagAvailable && (
          <button type="button" onClick={() => useUi.getState().openDialog('diaglog')}>
            Diagnostics log...
          </button>
        )}
      </span>
      {res && (
        <span className="hint">
          {res === 'running' ? 'audio is running: you should hear a two-tone chirp' : `audio: ${res}`}
        </span>
      )}
      <span className="hint">
        Sound: {why ? `muted (${why}), ` : ''}
        {st.played} played{st.last ? `, last: ${st.last}` : ''} (audio {st.ctx})
        {st.failed ? `; ${st.failed} failed, last: ${st.lastError}` : ''}
        {st.dropped ? `; ${st.dropped} not played, last: ${st.lastDrop}` : ''}
      </span>
    </span>
  );
}

/** Security > Granted permissions: the remembered grants, each with Revoke. */
function GrantsTable({ world }: { world: WorldConfig | null }) {
  const engine = useUi((s) => s.engine);
  const worlds = useUi((s) => s.worlds);
  const [grants, setGrants] = useState<GrantInfo[] | null>(null);
  const [err, setErr] = useState('');
  const load = (): void => {
    void engine
      ?.grants()
      .then((g) => {
        setGrants(g);
        setErr('');
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  };
  useEffect(load, [engine]);
  const name = (w: string): string => worlds.find((x) => x.id === w || x.name === w)?.name ?? w;
  const shown = (grants ?? []).filter((g) => !world || g.world === world.id || g.world === world.name);
  const revoke = (g: GrantInfo): void => {
    void engine
      ?.revokeGrant(g)
      .then(load)
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  };
  return (
    <div className="pref-stack">
      {err && (
        <p role="alert" className="err">
          {err}
        </p>
      )}
      {grants && shown.length === 0 ? (
        <span className="hint">
          {world
            ? `No package in ${world.name} has a remembered permission.`
            : 'No package has a remembered permission.'}
        </span>
      ) : (
        <table className="pref-table" aria-label="Granted permissions">
          <thead>
            <tr>
              <th scope="col">World</th>
              <th scope="col">Package or extension</th>
              <th scope="col">Permission</th>
              <th scope="col">Signer</th>
              <th scope="col">Since</th>
              <th scope="col">
                <span className="sr-only">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => (
              <tr key={`${g.world}|${g.subject}|${g.signer}|${g.cap}`}>
                <td>{name(g.world)}</td>
                <td>{g.subject}</td>
                <td title={describeCap(g.cap)}>
                  <code>{g.cap}</code>
                </td>
                <td>{g.signer ? <code className="pref-key">{g.signer}</code> : 'unsigned'}</td>
                <td>{g.since}</td>
                <td>
                  <button
                    type="button"
                    aria-label={`Revoke ${g.cap} for ${g.subject} in ${name(g.world)}`}
                    onClick={() => revoke(g)}
                  >
                    Revoke
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** One script limit: text applied on Enter or when the field is left; the save's error under it. */
function LimitField({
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

// ---------------------------------------------------------------- helpers

const notYet = (id: string, label: string, hint: string, keys?: string[]): RowDef => ({
  id,
  label,
  hint,
  keys,
  notYet: true,
});

function Select<T extends string>({
  id,
  value,
  options,
  onChange,
  label,
}: {
  id: string;
  value: T;
  options: [T, string][];
  onChange(v: T): void;
  label?: string;
}) {
  return (
    <select id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

const PROTO: [ProtocolMode, string][] = [
  ['auto', 'Automatic (the game turns it on)'],
  ['on', 'On'],
  ['off', 'Off'],
];

// ---------------------------------------------------------------- the tabs

export function buildTabs(c: PrefsCtx): TabDef[] {
  const s = c.settings;
  const w = c.world;
  const inWorld = c.scope === 'world' && !!w;

  /** A plain checkbox of a global setting. */
  const check = (
    k: keyof Settings,
    id: string,
    label: string,
    hint?: string,
    extra: Partial<RowDef> = {},
  ): RowDef => ({
    id,
    label,
    hint,
    keys: [k],
    control: (cid) => (
      <input
        id={cid}
        type="checkbox"
        checked={Boolean(s[k])}
        onChange={(e) => c.update({ [k]: e.target.checked } as Partial<Settings>)}
      />
    ),
    ...extra,
  });

  /** A number field of a global setting, clamped. */
  const num = (
    k: 'fontSize' | 'scrollbackLines' | 'sendLineDelayMs' | 'historyMax' | 'inputHeight' | 'editorHeight',
    id: string,
    label: string,
    hint: string,
    min: number,
    max: number,
    step = 1,
  ): RowDef => ({
    id,
    label,
    hint,
    keys: [k],
    control: (cid) => (
      <input
        id={cid}
        type="number"
        min={min}
        max={max}
        step={step}
        value={s[k]}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) c.update({ [k]: Math.min(max, Math.max(min, v)) });
        }}
      />
    ),
  });

  /** A select of a global setting. */
  const pick = <T extends string>(
    k: keyof Settings,
    id: string,
    label: string,
    hint: string,
    value: T,
    options: [T, string][],
    extra: Partial<RowDef> = {},
  ): RowDef => ({
    id,
    label,
    hint,
    keys: [k],
    control: (cid) => (
      <Select
        id={cid}
        value={value}
        options={options}
        onChange={(v) => c.update({ [k]: v } as Partial<Settings>)}
      />
    ),
    ...extra,
  });

  /** MXP or Pueblo: global, or the world's choice ('' follows the global one). */
  const proto = (k: 'mxp' | 'pueblo', label: string, hint: string): RowDef => {
    const global = (s[k] || 'auto') as ProtocolMode;
    return {
      id: k,
      label,
      hint,
      keys: [k, 'protocol'],
      per: 'both',
      overridden: inWorld && !!w?.[k],
      reset: () => c.updateWorld({ [k]: '' }),
      control: (cid) =>
        inWorld ? (
          <Select
            id={cid}
            value={(w?.[k] ?? '') as ProtocolMode | ''}
            options={[['', `As in all worlds (${global})`], ...PROTO]}
            onChange={(v) => c.updateWorld({ [k]: v })}
          />
        ) : (
          <Select id={cid} value={global} options={PROTO} onChange={(v) => c.update({ [k]: v })} />
        ),
    };
  };

  const layoutOptions: [string, string][] = [
    ...BUILTIN_LAYOUTS.map((l): [string, string] => [l.id, l.name]),
    ...c.layouts.map((l): [string, string] => [l.id, l.name]),
  ];
  const globalLayout = s.layout || 'classic';
  const globalLayoutName = layoutOptions.find(([id]) => id === globalLayout)?.[1] ?? globalLayout;

  const limitRows: RowDef[] = LIMITS.map((def) => {
    const global = s.scriptLimits?.[def.name];
    const own = w?.scriptLimits?.[def.name];
    return {
      id: def.name,
      label: def.label,
      hint: `${def.hint} (${def.name}, default ${def.shown})`,
      keys: [def.name, 'script limits', 'scriptLimits'],
      per: 'both',
      overridden: inWorld && own !== undefined,
      reset: () => c.saveLimit(def.name, ''),
      control: (cid) => (
        <LimitField
          id={cid}
          def={def}
          value={inWorld ? own : global}
          placeholder={inWorld ? (global !== undefined ? String(global) : def.shown) : def.shown}
          error={c.limitErr[def.name]}
          onCommit={(t) => c.saveLimit(def.name, t)}
        />
      ),
    };
  });

  const general: SectionDef[] = [
    {
      id: 'notifications',
      title: 'Notifications',
      rows: [
        check(
          'notifications',
          'notifications',
          'Desktop notifications',
          'A native notification for a bell or new text in a world you are not looking at.',
        ),
        check('iconBadge', 'icon-badge', 'Unread count on the taskbar button or Dock icon'),
        check(
          'taskbarFlash',
          'taskbar-flash',
          'Light up the taskbar button on new activity',
          'Windows: the button flashes; Mac: the Dock icon bounces; only while the window is in the background.',
        ),
      ],
    },
    {
      id: 'startup',
      title: 'Start-up',
      rows: [
        notYet('reopen', 'Reopen the last worlds', 'Not available yet.'),
        notYet('updates', 'Check for updates', 'Not available yet.'),
      ],
    },
    {
      id: 'diagnostics',
      title: 'Diagnostics',
      rows: [
        {
          id: 'diagnostics',
          label: 'Diagnostics',
          hint: 'Platform facts for a bug report, and the diagnostics log when this build has it.',
          keys: ['diagnostics', 'log'],
          group: true,
          control: () => (
            <span className="pref-buttons">
              <button type="button" onClick={() => c.openDialog('diagnostics')}>
                Diagnostics...
              </button>
              {useUi.getState().diagAvailable && (
                <button type="button" onClick={() => c.openDialog('diaglog')}>
                  Diagnostics log...
                </button>
              )}
            </span>
          ),
        },
        {
          id: 'build',
          label: 'About this build',
          keys: ['version', 'commit'],
          group: true,
          control: () => <BuildStamp />,
        },
      ],
    },
  ];

  const appearance: SectionDef[] = [
    {
      id: 'text',
      title: 'Theme and text',
      rows: [
        {
          id: 'theme',
          label: 'Theme',
          hint: 'The colours of the window and the game text.',
          keys: ['theme', 'dark', 'light'],
          control: (cid) => (
            <Select
              id={cid}
              value={s.theme}
              options={allThemes().map((t): [string, string] => [t.id, t.name])}
              onChange={(v) => c.update({ theme: v })}
            />
          ),
        },
        {
          id: 'title-bar',
          label: 'Title bar',
          hint: 'Integrated puts the tabs in the title bar, over the theme: on macOS beside the window buttons; on Windows and Linux the window is frameless and WaypointMU draws minimise, maximise and close (Aero Snap, Win+Arrow, the edges and the right-click window menu still work; Windows 11 shows its snap layouts only on a native maximise button, so not here). Themed keeps the system frame and colours it from the theme (Windows 11; earlier Windows gets the light or dark frame). System leaves the frame alone. The default is Integrated on macOS and Windows (Themed on Windows 10 before 1809) and System on Linux. Applies when WaypointMU next starts; the colours follow the theme at once.',
          keys: ['titleBar', 'title bar', 'frame', 'frameless', 'window buttons', 'traffic lights'],
          control: (cid) => (
            <Select
              id={cid}
              value={s.titleBar ?? 'default'}
              options={[
                ['default', 'Default for this system'],
                ['integrated', 'Integrated'],
                ['themed', 'Themed'],
                ['system', 'System'],
              ]}
              onChange={(v) =>
                c.update({
                  titleBar: v === 'default' ? undefined : (v as 'system' | 'themed' | 'integrated'),
                })
              }
            />
          ),
        },
        {
          id: 'themes-dir',
          label: 'Themes folder',
          hint: 'Put a theme here as name.json (or name/theme.json); it appears in the list at once. Empty = the default folder.',
          keys: ['themesDir'],
          control: (cid) => (
            <span className="pref-buttons">
              <input
                id={cid}
                type="text"
                aria-label="Themes folder"
                value={s.themesDir ?? ''}
                placeholder={c.themesDir}
                spellCheck={false}
                onChange={(e) => c.changeThemesDir(e.target.value)}
              />
              <button type="button" onClick={c.browseThemes}>
                Browse...
              </button>
              <button type="button" onClick={() => c.openFolder(c.themesDir)}>
                Open
              </button>
            </span>
          ),
        },
        {
          id: 'theme-file',
          label: 'Add a theme file',
          hint: 'A theme .json file: it is copied to the themes folder and chosen.',
          keys: ['import theme'],
          control: (cid) => (
            <input id={cid} type="file" accept="application/json,.json" onChange={(e) => c.importTheme(e)} />
          ),
        },
        {
          id: 'font-family',
          label: 'Font family',
          hint: 'A monospaced font keeps the game’s columns aligned.',
          keys: ['fontFamily'],
          control: (cid) => (
            <input
              id={cid}
              value={s.fontFamily}
              onChange={(e) => c.update({ fontFamily: e.target.value || DEFAULT_FONT })}
            />
          ),
        },
        num(
          'fontSize',
          'font-size',
          'Font size (px)',
          'The text size of the output and the input line.',
          8,
          40,
        ),
        check(
          'boldAsBright',
          'bold-bright',
          'Bold text uses bright colours',
          'As classic terminals draw it.',
        ),
        check('timestamps', 'timestamps', 'Show timestamps', 'The time each line arrived, before it.'),
        check('linkify', 'linkify', 'Make bare URLs clickable'),
      ],
    },
    {
      id: 'layout',
      title: 'Layout',
      rows: [
        {
          id: 'layout',
          label: inWorld ? 'Layout of this world' : 'Default layout',
          hint: 'How the window is arranged (Layouts in the View menu).',
          keys: ['layout'],
          per: 'both',
          overridden: inWorld && !!w?.layout,
          reset: () => c.updateWorld({ layout: '' }),
          control: (cid) => (
            <span className="pref-buttons">
              {inWorld ? (
                <Select
                  id={cid}
                  value={w?.layout ?? ''}
                  options={[['', `As in all worlds (${globalLayoutName})`], ...layoutOptions]}
                  onChange={(v) => c.updateWorld({ layout: v })}
                />
              ) : (
                <Select
                  id={cid}
                  value={globalLayout}
                  options={layoutOptions}
                  onChange={(v) => c.update({ layout: v === 'classic' ? '' : v })}
                />
              )}
              <button type="button" onClick={() => c.openDialog('layouts')}>
                Layouts...
              </button>
            </span>
          ),
        },
      ],
    },
  ];

  const display: SectionDef[] = [
    {
      id: 'output',
      title: 'Output',
      rows: [
        num(
          'scrollbackLines',
          'scrollback',
          'Scrollback lines in memory',
          'Older history is fetched on demand.',
          1000,
          1_000_000,
          1000,
        ),
        check('pauseOnScroll', 'pause-on-scroll', 'Pause output when scrolled up'),
      ],
    },
    {
      id: 'colour',
      title: 'Colour',
      rows: [
        notYet(
          'color-depth',
          'Colour depth',
          'Not available yet: 24-bit colour is always used. Minimum contrast is under Accessibility.',
          ['colorDepth', 'truecolor', 'contrast'],
        ),
      ],
    },
  ];

  const input: SectionDef[] = [
    {
      id: 'command-line',
      title: 'Command line',
      rows: [
        {
          id: 'local-echo',
          label: 'Show what I type',
          hint: inWorld
            ? 'Echo your commands in this world’s output.'
            : 'Echo your commands in the output (TinyFugue’s %kecho; /kecho changes it everywhere).',
          keys: ['localEcho', 'kecho', 'local echo'],
          per: 'both',
          overridden: inWorld && !!w?.localEcho,
          reset: () => c.updateWorld({ localEcho: '' }),
          control: (cid) => (
            <input
              id={cid}
              type="checkbox"
              checked={inWorld && w?.localEcho ? w.localEcho === 'on' : s.localEcho}
              onChange={(e) =>
                inWorld
                  ? c.updateWorld({ localEcho: e.target.checked ? 'on' : 'off' })
                  : c.update({ localEcho: e.target.checked })
              }
            />
          ),
        },
        num(
          'inputHeight',
          'input-height',
          'Input line height (px, 0 = automatic)',
          'Automatic: one line that grows to eight. Dragging the edge above the input line sets it too.',
          0,
          2000,
        ),
        num(
          'historyMax',
          'history-size',
          'Command history size (entries per world)',
          'Stored on disk for each world and shared by its sessions; the oldest go first.',
          100,
          1_000_000,
          1000,
        ),
        {
          id: 'history',
          label: 'History of the current world',
          keys: ['clear history'],
          group: true,
          control: () => {
            const h = c.history;
            if (h.fg === null || h.stored === null)
              return <span className="hint">Open a session to see its stored entries.</span>;
            return h.confirm ? (
              <span role="alert" className="pref-buttons">
                Delete all {h.stored} stored commands?
                <button type="button" onClick={() => h.setConfirm(false)}>
                  Cancel
                </button>
                <button type="button" className="danger" onClick={h.clear}>
                  Clear history
                </button>
              </span>
            ) : (
              <span className="pref-buttons">
                {h.stored} stored
                <button type="button" onClick={() => h.setConfirm(true)} disabled={h.stored === 0}>
                  Clear history
                </button>
              </span>
            );
          },
        },
      ],
    },
    {
      id: 'editor',
      title: 'Editor mode',
      rows: [
        num(
          'editorHeight',
          'editor-height',
          'Editor height (px)',
          'The multi-line editor’s height.',
          80,
          4000,
        ),
        check(
          'softcodeJoin',
          'softcode-join',
          'Join indented lines to the previous line',
          'Softcode continuation, in multi-line mode.',
        ),
        check('stripBlankLines', 'strip-blank', 'Drop blank and @@ comment lines', 'In multi-line mode.'),
        num(
          'sendLineDelayMs',
          'line-delay',
          'Delay between block lines (ms, 0 = none)',
          'Paces big blocks so they do not flood the game.',
          0,
          10000,
          10,
        ),
        check(
          'warnUnbalanced',
          'warn-unbalanced',
          'Ask before sending unbalanced brackets',
          'In multi-line mode.',
        ),
      ],
    },
    {
      id: 'keys',
      title: 'Keys',
      rows: [
        notYet('bindings', 'Key bindings', 'Not available yet: /bind in a script binds keys.', ['bind']),
      ],
    },
  ];

  const connection: SectionDef[] = [
    {
      id: 'defaults',
      title: 'Defaults for new worlds',
      rows: [
        pick(
          'defaultEncoding',
          'encoding',
          'Default encoding',
          'For a world that does not choose its own.',
          s.defaultEncoding,
          [
            ['utf-8', 'UTF-8'],
            ['latin1', 'Latin-1'],
          ],
        ),
        {
          id: 'world-editor',
          label: 'Host, port, TLS and login',
          hint: 'Connection details stay in the world editor.',
          keys: ['host', 'port', 'tls', 'login', 'password'],
          group: true,
          control: () => (
            <button
              type="button"
              onClick={() => {
                if (inWorld && w) useUi.getState().setEditWorld(w.id);
                c.openDialog('worlds');
              }}
            >
              {inWorld && w ? `Edit ${w.name}...` : 'Worlds...'}
            </button>
          ),
        },
      ],
    },
    {
      id: 'protocols',
      title: 'Protocols',
      rows: [
        proto('mxp', 'MXP', 'MUD eXtension Protocol: links, menus, colours and images the game marks up.'),
        proto('pueblo', 'Pueblo', 'Pueblo’s HTML markup, for games that send it.'),
      ],
    },
    {
      id: 'squatters',
      title: 'Squatters',
      rows: [
        check(
          'autoReconnectSquatters',
          'squatter-reconnect',
          'Reconnect to squatters automatically',
          'After sleep or a network drop.',
        ),
        check(
          'showGagged',
          'show-gagged',
          'Show lines TinyFugue gagged',
          'TinyFugue squatters; the lines are marked, not removed.',
        ),
        check(
          'tfHideQueries',
          'tf-hide-queries',
          "Keep the client's own queries off TinyFugue's screen",
          'Sends TinyFugue a small script when an admin device connects (needs squat_scripts). Goes when tf-squatterd retires.',
        ),
      ],
    },
  ];

  const tri: [string, string][] = [
    ['theme', 'Theme decides (default)'],
    ['on', 'On'],
    ['off', 'Off'],
  ];
  const interfaces: SectionDef[] = [
    {
      id: 'cmcp',
      title: 'CMCP',
      rows: [
        check(
          'cmcp',
          'cmcp',
          'Let games draw their consoles from protocol data',
          'Advertised when you connect; off = text only. Takes effect on the next connection.',
        ),
        {
          id: 'cmcp-version',
          label: 'CMCP version',
          hint: 'The one CMCP version this world declares (an older game may need 1).',
          keys: ['cmcp'],
          per: 'world',
          control: (cid) => (
            <Select
              id={cid}
              value={(w?.cmcp ?? '') as '' | '1' | '2'}
              options={[
                ['', 'Default (2)'],
                ['2', '2'],
                ['1', '1'],
              ]}
              onChange={(v) => c.updateWorld({ cmcp: v })}
            />
          ),
        },
        pick(
          'cmcpPackConsent',
          'pack-consent',
          'Accept interface packs from games',
          'Always: packs load after every check (hash, size, origin, schema). Ask: a dialog the first time. Never: only the built-in screens.',
          s.cmcpPackConsent || 'always',
          [
            ['always', 'Always (default)'],
            ['ask', 'Ask'],
            ['never', 'Never'],
          ],
        ),
        check(
          'cmcpRoomScreens',
          'room-screens',
          'Also draw screens for ship rooms, the turbolift and away teams',
          'Off: only a console you man gets a screen.',
        ),
        check(
          'cmcpStartCollapsed',
          'start-collapsed',
          'Console screens start switched off',
          'The text has the whole area; Alt+S or the pane’s button brings them back.',
        ),
        pick(
          'cmcpPortDefault',
          'text-size',
          'Text view size',
          'How much of a console the game text takes.',
          s.cmcpPortDefault || 'balanced',
          [
            ['compact', 'Compact (the theme’s own)'],
            ['balanced', 'Balanced (default)'],
            ['large', 'Large'],
          ],
        ),
        pick(
          'cmcpTextLayout',
          'text-position',
          'Console text position',
          'Automatic: beside the widgets in a wide window (1100 px and up), under them in a narrow one.',
          s.cmcpTextLayout || 'auto',
          [
            ['auto', 'Automatic (default)'],
            ['left', 'Beside the widgets'],
            ['stacked', 'Under the widgets'],
          ],
        ),
      ],
    },
    {
      id: 'look',
      title: 'Console look',
      rows: [
        {
          id: 'console-theme',
          label: 'Console theme',
          hint: 'Follow the ship: a Klingon ship looks Klingon. Fixed: always the theme chosen here.',
          keys: ['consoleTheme', 'consoleThemeMode'],
          control: (cid) => (
            <Select
              id={cid}
              value={s.consoleThemeMode === 'fixed' ? s.consoleTheme : 'ship'}
              options={[
                ['ship', 'follow the ship (default)'],
                ...['tng', 'soft', 'klingon', 'romulan', 'tos', 'ferengi', 'ops'].map(
                  (t): [string, string] => [t, `fixed: ${t}`],
                ),
              ]}
              onChange={(v) =>
                v === 'ship'
                  ? c.update({ consoleThemeMode: 'ship' })
                  : c.update({ consoleThemeMode: 'fixed', consoleTheme: v })
              }
            />
          ),
        },
        {
          id: 'theme-in-use',
          label: 'Theme in use',
          keys: ['console theme'],
          group: true,
          control: () => <ThemeInUse />,
        },
      ],
    },
    {
      id: 'alerts',
      title: 'Alerts',
      rows: [
        pick(
          'cmcpAlertRecolour',
          'alert-recolour',
          'Alert recolour',
          'What turns red on a red alert: the whole console, the edge and pill only, or nothing.',
          s.cmcpAlertRecolour || 'theme',
          [
            ['theme', 'Theme decides (default)'],
            ['full', 'Full'],
            ['edge', 'Edge only'],
            ['off', 'Off'],
          ],
        ),
        pick(
          'cmcpAlertPulse',
          'alert-pulse',
          'Red alert pulse',
          'Whether a red alert pulses. Calm motion slows it; reduced motion keeps it steady.',
          s.cmcpAlertPulse || 'theme',
          tri,
        ),
        pick(
          'cmcpAlertAmbient',
          'alert-ambient',
          'Alert on every screen',
          'A red or yellow alert shows on every screen aboard.',
          s.cmcpAlertAmbient || 'theme',
          tri,
        ),
        pick(
          'cmcpHitShake',
          'hit-shake',
          'Shake when hit',
          'The console frame shakes when your ship is hit (never the text or input). Reduced motion keeps it still.',
          s.cmcpHitShake || 'theme',
          tri,
        ),
      ],
    },
  ];

  const cats = ['alert', 'weapon', 'impact', 'system', 'ambient', 'ui'];
  const sound: SectionDef[] = [
    {
      id: 'volume',
      title: 'Volume',
      rows: [
        {
          id: 'muted',
          label: inWorld ? 'Sounds off in this world' : 'Sounds off',
          hint: inWorld ? 'Sounds off in all worlds still mutes this one.' : 'Mutes every world.',
          keys: ['soundMuted', 'mute'],
          per: 'both',
          overridden: inWorld && !!w?.soundMuted,
          reset: () => c.updateWorld({ soundMuted: false }),
          control: (cid) => (
            <input
              id={cid}
              type="checkbox"
              checked={inWorld ? !!w?.soundMuted : s.soundMuted}
              onChange={(e) =>
                inWorld
                  ? c.updateWorld({ soundMuted: e.target.checked })
                  : c.update({ soundMuted: e.target.checked })
              }
            />
          ),
        },
        {
          id: 'master',
          label: 'Master volume',
          hint: `${s.soundVolume}%`,
          keys: ['soundVolume'],
          control: (cid) => (
            <input
              id={cid}
              type="range"
              min={0}
              max={100}
              aria-label="Master volume"
              value={s.soundVolume}
              onChange={(e) => c.update({ soundVolume: Number(e.target.value) })}
            />
          ),
        },
        ...cats.map((k): RowDef => ({
          id: `volume-${k}`,
          label: `${k[0].toUpperCase()}${k.slice(1)} sounds`,
          hint: `${s.soundCategoryVolumes?.[k] ?? 100}%`,
          keys: ['soundCategoryVolumes', 'volume'],
          control: (cid) => (
            <input
              id={cid}
              type="range"
              min={0}
              max={100}
              aria-label={`${k} volume`}
              value={s.soundCategoryVolumes?.[k] ?? 100}
              onChange={(e) =>
                c.update({
                  soundCategoryVolumes: { ...(s.soundCategoryVolumes ?? {}), [k]: Number(e.target.value) },
                })
              }
            />
          ),
        })),
        {
          id: 'test',
          label: 'Test and diagnostics',
          keys: ['audio'],
          group: true,
          control: () => <SoundDiagnostics />,
        },
      ],
    },
    {
      id: 'sources',
      title: 'Sources',
      rows: [
        {
          id: 'era',
          label: 'Sound era',
          hint: 'Which set of your own recordings to use. Automatic: what the game or the ship’s theme suggests.',
          keys: ['soundEra'],
          control: (cid) => (
            <Select
              id={cid}
              label="Sound era"
              value={s.soundEra}
              options={['', 'tos', 'tng', 'ds9', 'voy', 'klingon', 'romulan', 'ferengi', 'any'].map(
                (t): [string, string] => [t, t || '(automatic)'],
              )}
              onChange={(v) => c.update({ soundEra: v })}
            />
          ),
        },
        {
          id: 'folder',
          label: 'Local sound folder',
          hint: 'Your own sounds, never uploaded. <folder>/era-maps/<era>.json names the files.',
          keys: ['soundFolder'],
          control: (cid) => (
            <span className="pref-buttons">
              <input
                id={cid}
                type="text"
                aria-label="Local sound folder"
                value={s.soundFolder}
                spellCheck={false}
                onChange={(e) => c.update({ soundFolder: e.target.value })}
              />
              <button
                type="button"
                onClick={() =>
                  void c.engine
                    ?.pickFolder('Choose your sound folder', s.soundFolder)
                    .then((p) => p && c.update({ soundFolder: p }))
                    .catch((e: unknown) => c.setErr(String(e)))
                }
              >
                Browse...
              </button>
              <button type="button" disabled={!s.soundFolder} onClick={() => c.openFolder(s.soundFolder)}>
                Open
              </button>
            </span>
          ),
        },
        {
          id: 'game-media',
          label: 'Game media',
          hint: 'Whether a game may send sounds and pictures is a Security choice.',
          keys: ['media'],
          group: true,
          control: () => (
            <button type="button" onClick={() => c.goTo('security/game-code')}>
              Security...
            </button>
          ),
        },
      ],
    },
  ];

  const f = c.folders;
  const scripting: SectionDef[] = [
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
        {
          id: 'builtin-libs',
          label: 'Built-in libraries',
          hint: f ? `${f.lib} and ${f.tfLib}` : 'Part of the install.',
          keys: ['library', 'tf-lib'],
          group: true,
          control: () =>
            f ? (
              <button type="button" onClick={() => c.openFolder(f.lib)}>
                Open
              </button>
            ) : null,
        },
      ],
    },
    {
      id: 'languages',
      title: 'Languages',
      rows: [
        notYet('languages', 'TF, Lua and JavaScript', 'Not available yet: every language is on.', [
          'lua',
          'javascript',
          'tf',
        ]),
      ],
    },
    {
      id: 'errors',
      title: 'Errors',
      rows: [notYet('errors', 'Where script errors show', 'Not available yet: errors show in the output.')],
    },
  ];

  const packages: SectionDef[] = [
    {
      id: 'installed',
      title: 'Installed',
      rows: [
        {
          ...notYet(
            'installed',
            'Installed packages',
            'Not available yet: the list of Mudlet, JavaScript and CMCP packages per world.',
            ['mudlet', 'mpackage', 'wpk'],
          ),
          // the note, with the empty state's picture
          notYet: false,
          group: true,
          wide: true,
          control: () => <EmptyArt art="packages">No packages installed.</EmptyArt>,
        },
      ],
    },
    {
      id: 'registry',
      title: 'Available, updates and sources',
      rows: [notYet('registry', 'Package registry', 'Not available yet.', ['install', 'update', 'search'])],
    },
  ];

  const extensions: SectionDef[] = [
    {
      id: 'installed',
      title: 'Installed',
      rows: [
        notYet(
          'installed',
          'Extensions',
          'Not available yet: enabling, disabling and developer mode for extensions.',
          ['cmcp-0.2', 'object-editor', 'wpk'],
        ),
      ],
    },
  ];

  const security: SectionDef[] = [
    {
      id: 'granted',
      title: 'Granted permissions',
      rows: [
        {
          id: 'granted',
          label: inWorld && w ? `Permissions packages have in ${w.name}` : 'Permissions packages have',
          hint: 'Granted with Always allow. Revoke one and the package’s next use of it fails or asks again.',
          keys: ['grant', 'revoke', 'permission', 'net', 'notify'],
          per: 'both',
          group: true,
          wide: true,
          control: () => <GrantsTable world={inWorld ? w : null} />,
        },
      ],
    },
    {
      id: 'game-code',
      title: 'Code the game sends',
      rows: [
        notYet(
          'game-code',
          'Mudlet packages, JavaScript packages, game media and plain http',
          'Not available yet. Interface packs: Game interfaces, Accept interface packs.',
          ['mudlet', 'push', 'Client.GUI', 'http', 'media'],
        ),
      ],
    },
    {
      id: 'signatures',
      title: 'Signatures and keys',
      rows: [
        notYet('signatures', 'Pinned hashes and publisher keys', 'Not available yet.', [
          'signature',
          'key',
          'hash',
        ]),
      ],
    },
    {
      id: 'disabled',
      title: 'Disabled packages',
      rows: [
        notYet(
          'disabled',
          'Packages switched off after repeated limit breaches',
          'Not available yet. The limits are under Advanced, Script limits.',
          ['breach'],
        ),
      ],
    },
  ];

  const contrast = [0, 3, 4.5, 7];
  const accessibility: SectionDef[] = [
    {
      id: 'screen-reader',
      title: 'Screen reader',
      rows: [
        check(
          'screenReader',
          'screen-reader',
          'Screen-reader mode',
          'New lines are announced as they arrive; decoration and motion are skipped.',
        ),
      ],
    },
    {
      id: 'motion',
      title: 'Motion and contrast',
      rows: [
        {
          id: 'min-contrast',
          label: 'Minimum contrast',
          hint: 'Game colours are lightened or darkened to reach it against the background.',
          keys: ['minContrast', 'wcag'],
          control: (cid) => (
            <Select
              id={cid}
              value={String(s.minContrast)}
              options={[
                ...(contrast.includes(s.minContrast)
                  ? []
                  : [[String(s.minContrast), `${s.minContrast}:1`] as [string, string]]),
                ['0', 'Off'],
                ['3', '3:1'],
                ['4.5', '4.5:1 (WCAG AA)'],
                ['7', '7:1 (WCAG AAA)'],
              ]}
              onChange={(v) => c.update({ minContrast: Number(v) })}
            />
          ),
        },
        check(
          'cmcpCalm',
          'calm',
          'Calm motion',
          'Console animations are eased and 2.5 times slower. The system’s reduced-motion setting is always followed.',
          { keys: ['cmcpCalm', 'motion', 'animation'] },
        ),
      ],
    },
  ];

  const advanced: SectionDef[] = [
    {
      id: 'development',
      title: 'Development',
      rows: [
        {
          id: 'dev-http',
          label: 'Local development game',
          hint: 'Warning: lets this world’s definition, packs and sounds come over plain http from its own loopback address. Only for a game on this computer.',
          keys: ['devHttp', 'http'],
          per: 'world',
          control: (cid) => (
            <input
              id={cid}
              type="checkbox"
              checked={!!w?.devHttp}
              onChange={(e) => c.updateWorld({ devHttp: e.target.checked })}
            />
          ),
        },
      ],
    },
    { id: 'limits', title: 'Script limits', rows: limitRows },
  ];

  return [
    { id: 'general', label: 'General', group: 'Basics', sections: general },
    { id: 'appearance', label: 'Appearance', group: 'Basics', sections: appearance },
    { id: 'display', label: 'Display', group: 'Basics', sections: display },
    { id: 'input', label: 'Input & editor', group: 'Basics', sections: input },
    { id: 'connection', label: 'Connection', group: 'Play', sections: connection },
    { id: 'interfaces', label: 'Game interfaces', group: 'Play', sections: interfaces },
    { id: 'sound', label: 'Sound & media', group: 'Play', sections: sound },
    { id: 'scripting', label: 'Scripting', group: 'Code', sections: scripting },
    { id: 'packages', label: 'Packages', group: 'Code', sections: packages },
    { id: 'extensions', label: 'Extensions', group: 'Code', sections: extensions },
    { id: 'security', label: 'Security', group: 'Safety', sections: security },
    { id: 'accessibility', label: 'Accessibility', group: 'Safety', sections: accessibility },
    { id: 'advanced', label: 'Advanced', group: 'Safety', sections: advanced },
  ];
}

/** The script limits with one field set or (text '') removed. */
export function withLimit(
  l: ScriptLimits | undefined,
  name: LimitName,
  value: string | number | undefined,
): ScriptLimits {
  const next: ScriptLimits = { ...(l ?? {}) };
  if (value === undefined) delete next[name];
  else (next as Record<string, string | number>)[name] = value;
  return next;
}
