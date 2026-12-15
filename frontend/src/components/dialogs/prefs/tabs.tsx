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
  SpeechStatus,
  WorldConfig,
} from '../../../api/types';
import { DEFAULT_FONT, DIAG_LEVELS } from '../../../api/types';
import type { DiagLevel } from '../../../api/types';
import { allThemes } from '../../../themes';
import { BUILTIN_LAYOUTS } from '../../../layout/builtin';
import { useSessions, useSettings, useUi } from '../../../state/stores';
import type { DialogId } from '../../../state/stores';
import { useSoundMute } from '../../../state/soundMute';
import { getAudioEngine, useAudioStats } from '../../../audio/engine';
import type { LimitName } from '../../../lib/scriptLimits';
import { scriptingSections } from './scripting';
import { extensionsSections } from './extensions';
import { describeCap } from '../PermissionPrompt';
import { SHOW_MUDLET } from '../../../lib/features';
import { isWebApp } from '../../../lib/host';
import type { RowDef, SectionDef, TabDef } from './model';
import type { MudletPush } from '../../../api/mudlet';
import type { UIPlace } from '../../../api/types';
import { keyName } from '../../../lib/keymap';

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
  /** go to another row: "security/game-code" */
  goTo(link: string): void;
  themesDir: string;
  changeThemesDir(dir: string): void;
  browseThemes(): void;
  importTheme(e: ChangeEvent<HTMLInputElement>): void;
  exportTheme(id: string): void;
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
  /** what the engine can do for speech to text (the Speech section shows only in a build with it) */
  speech?: SpeechStatus | null;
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

/** The diagnostics log's level: recorded for this client (state.json), applied at once. */
function DiagLevelSelect({ id }: { id: string }) {
  const engine = useUi((s) => s.engine);
  const [level, setLevel] = useState<DiagLevel | ''>('');
  const [err, setErr] = useState('');
  useEffect(() => {
    void engine
      ?.diagInfo()
      .then((i) => setLevel(i.enabled ? (i.level ?? 'normal') : 'off'))
      .catch(() => undefined);
  }, [engine]);
  const change = (lv: DiagLevel): void => {
    setLevel(lv);
    setErr('');
    void engine?.diagSetLevel(lv).catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  };
  return (
    <span className="pref-stack">
      <select id={id} value={level} disabled={!engine || level === ''} onChange={(e) => change(e.target.value as DiagLevel)}>
        {DIAG_LEVELS.map((l) => (
          <option key={l} value={l}>
            {l === 'off' ? 'Off' : l === 'errors' ? 'Errors and warnings' : l === 'normal' ? 'Normal (and events)' : 'Verbose (and details)'}
          </option>
        ))}
      </select>
      {err && <span className="hint">{err}</span>}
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

/** What a package a game offers (Client.GUI) does (mudlet_push). */
const PLACE: [UIPlace, string][] = [
  ['allow', 'Place them as the game proposes'],
  ['ask', 'Ask before showing them'],
  ['deny', 'Keep them hidden'],
];
const PUSH: [MudletPush, string][] = [
  ['never', 'Never (the game is told no)'],
  ['ask', 'Ask me'],
  ['automatic', 'Install it'],
];

const PROTO: [ProtocolMode, string][] = [
  ['auto', 'Automatic (the game turns it on)'],
  ['on', 'On'],
  ['off', 'Off'],
];

/** A key field that takes the next key pressed (keyName notation: "F8", "C-F9"); Backspace or Delete clears it to F8. */
function KeyCapture({ id, value, onChange }: { id: string; value: string; onChange(k: string): void }) {
  return (
    <input
      id={id}
      type="text"
      readOnly
      value={value}
      aria-description="Press the key to use"
      title="Click here and press the key to use (Backspace puts F8 back)"
      onKeyDown={(e) => {
        if (e.key === 'Tab' || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Backspace' || e.key === 'Delete') onChange('F8');
        else if (e.key !== 'Escape') onChange(keyName(e));
      }}
    />
  );
}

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

  /** A checkbox of a global setting a world may override with '' (follow), 'on' or 'off'. */
  const worldSwitch = (
    k: 'emoji' | 'emojiType',
    id: string,
    label: string,
    hint: string,
    keys: string[],
  ): RowDef => {
    const global = k === 'emoji' ? s.emoji !== false : s.emojiType === true;
    const own = inWorld ? w?.[k] : '';
    return {
      id,
      label,
      hint,
      keys: [k, ...keys],
      per: 'both',
      overridden: inWorld && !!own,
      reset: () => c.updateWorld({ [k]: '' }),
      control: (cid) => (
        <input
          id={cid}
          type="checkbox"
          checked={own ? own === 'on' : global}
          onChange={(e) =>
            inWorld
              ? c.updateWorld({ [k]: e.target.checked ? 'on' : 'off' })
              : c.update({ [k]: e.target.checked })
          }
        />
      ),
    };
  };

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
          id: 'diaglog-level',
          label: 'Diagnostics log',
          hint: 'How much the diagnostics log keeps on this computer: errors and warnings; normal adds connections, library events and each start; verbose adds details. Files are kept 14 days. A /set diaglog in a startup file overrides it for that session.',
          keys: ['diaglog', 'diagnostics log', 'log level', 'wpstate_diaglog'],
          control: (cid) => <DiagLevelSelect id={cid} />,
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
          hint: 'The colours of the window, the game text and the panels of packages that follow the theme.',
          keys: ['theme', 'dark', 'light'],
          per: 'both',
          overridden: inWorld && !!w?.theme,
          reset: () => c.updateWorld({ theme: '' }),
          control: (cid) => (
            <Select
              id={cid}
              value={(inWorld && w?.theme) || s.theme}
              options={allThemes().map((t): [string, string] => [t.id, t.name])}
              onChange={(v) => (inWorld ? c.updateWorld({ theme: v }) : c.update({ theme: v }))}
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
                Open themes folder
              </button>
            </span>
          ),
        },
        {
          id: 'theme-export',
          label: 'Export this theme',
          hint: 'Saves the chosen theme as a .json file, to share or to edit into one of your own.',
          keys: ['export theme'],
          control: (cid) => (
            <button id={cid} type="button" onClick={() => c.exportTheme((inWorld && w?.theme) || s.theme)}>
              Export...
            </button>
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
        worldSwitch(
          'emoji',
          'emoji',
          'Emoji shortcodes and picker',
          inWorld
            ? 'Type :tada: for an emoji in this world, with a list while you type and a picker button. Only in UTF-8 worlds.'
            : 'Type :tada: for an emoji, with a list while you type and a picker button. Only in worlds whose text is UTF-8.',
          ['emoji', 'shortcode', 'picker', 'smiley'],
        ),
        worldSwitch(
          'emojiType',
          'emoji-type',
          'Turn typed emoticons into emoji',
          'A face such as :) becomes an emoji when you type the space after it; Backspace gives it back.',
          ['emojitype', 'emoticon', 'smiley', 'face'],
        ),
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
          isWebApp()
            ? 'Stored in this browser for each world and shared by its sessions; the oldest go first.'
            : 'Stored on disk for each world and shared by its sessions; the oldest go first.',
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
    ...(c.speech?.compiled
      ? [
          {
            id: 'speech',
            title: 'Speech',
            rows: [
              pick(
                'speechRoute',
                'speech-route',
                'Where spoken words go',
                'Into the input bar lets you check them and press Enter; Send as a command sends each phrase at once.',
                s.speechRoute === 'send' ? 'send' : 'input',
                [
                  ['input', 'Into the input bar'],
                  ['send', 'Send as a command'],
                ],
                { keys: ['speechRoute', 'speech', 'voice', 'microphone', 'dictation'] },
              ),
              {
                id: 'speech-key',
                label: 'Talk key',
                hint: 'Hold it to talk, tap it to start or stop listening. A key your TinyFugue bindings use keeps working for them.',
                keys: ['speechKey', 'speech', 'hotkey', 'push to talk', 'F8'],
                control: (cid: string) => (
                  <KeyCapture id={cid} value={s.speechKey || 'F8'} onChange={(k) => c.update({ speechKey: k })} />
                ),
              },
              {
                id: 'speech-language',
                label: 'Language',
                hint: 'A language code such as en-US or de-DE; empty uses the system’s. On a Mac its on-device model must be downloaded (System Settings, Keyboard, Dictation).',
                keys: ['speechLanguage', 'speech', 'language', 'locale'],
                control: (cid: string) => (
                  <input
                    id={cid}
                    type="text"
                    placeholder="System"
                    spellCheck={false}
                    value={s.speechLanguage ?? ''}
                    onChange={(e) => c.update({ speechLanguage: e.target.value.trim() })}
                  />
                ),
              },
              {
                id: 'speech-consent',
                label: 'Allow the microphone',
                hint: 'WaypointMU listens only while you hold the talk key or after you click the microphone button, and the words are recognised on this computer.',
                keys: ['speechConsent', 'speech', 'microphone', 'privacy', 'consent'],
                control: (cid: string) => (
                  <input
                    id={cid}
                    type="checkbox"
                    checked={!!s.speechConsent}
                    onChange={(e) => {
                      c.update({ speechConsent: e.target.checked });
                      void c.engine?.speechConsent(e.target.checked).catch(() => undefined);
                    }}
                  />
                ),
              },
            ],
          } as SectionDef,
        ]
      : []),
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
          label: isWebApp() ? 'Worlds (host, port, TLS and login)' : 'Host, port, TLS and login',
          hint: isWebApp()
            ? 'Connection details are set in the world editor; the relay connects to the game.'
            : 'Connection details stay in the world editor.',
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

  const scripting = scriptingSections(c);

  const packages: SectionDef[] = [
    {
      id: 'installed',
      title: 'Installed',
      rows: [
        {
          ...notYet(
            'installed',
            'Installed packages',
            'Not available yet: the list of Mudlet and JavaScript packages per world.',
            ['mudlet', 'mpackage', 'wpk'],
          ),
          // the Package Manager and Mudlet's repository, per world (the foreground one)
          notYet: false,
          label: 'Installed packages',
          hint: isWebApp()
            ? 'Lua and TF packages: install, enable, disable, reload, update and uninstall them per world.'
            : 'Packages (.mpackage, .zip, .xml, .wpk), per world: install, enable, disable, reload, update and uninstall them. Dropping a package file on the window installs it in the world in front.',
          group: true,
          wide: true,
          control: () => (
            <span className="pref-buttons">
              <button type="button" onClick={() => useUi.getState().openDialog('packages')}>
                Package Manager...
              </button>
              {SHOW_MUDLET && (
                <button type="button" onClick={() => useUi.getState().openDialog('mudletrepo')}>
                  Mudlet repository...
                </button>
              )}
            </span>
          ),
        },
      ],
    },
    {
      id: 'registry',
      title: 'Available, updates and sources',
      rows: [notYet('registry', 'Package registry', 'Not available yet.', ['install', 'update', 'search'])],
    },
  ];

  const extensions = extensionsSections(c);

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
        {
          id: 'mudlet-push',
          label: 'Mudlet packages a game offers',
          hint: 'A game may offer its players a Mudlet interface package (Client.GUI). Such packages are unsigned; Ask shows where it comes from, its size and sha256 before anything is installed.',
          keys: ['mudletPush', 'mudlet_push', 'mudlet', 'push', 'Client.GUI'],
          per: 'both',
          overridden: inWorld && !!w?.mudletPush,
          reset: () => c.updateWorld({ mudletPush: '' }),
          control: (cid) =>
            inWorld ? (
              <Select
                id={cid}
                value={(w?.mudletPush ?? '') as MudletPush | ''}
                options={[['', `As in all worlds (${s.mudletPush || 'never'})`], ...PUSH]}
                onChange={(v) => c.updateWorld({ mudletPush: v })}
              />
            ) : (
              <Select id={cid} value={(s.mudletPush || 'never') as MudletPush} options={PUSH} onChange={(v) => c.update({ mudletPush: v })} />
            ),
        },
        {
          id: 'ui-place',
          label: 'Game panels',
          hint: 'Panels a game’s package opens (maps, chat, gauges). Allow places them within the game’s share of the window; Ask keeps each new one pending (◆ in the hint strip: Show, Always for this package, Not now); Deny creates them hidden. Panels you have moved stay where you put them. In wpmu: /worldset <world> ui_place=ask.',
          keys: ['uiPlace', 'ui_place', 'panels', 'placement', 'pending'],
          per: 'both',
          overridden: inWorld && !!w?.uiPlace,
          reset: () => c.updateWorld({ uiPlace: '' }),
          control: (cid) =>
            inWorld ? (
              <Select
                id={cid}
                value={(w?.uiPlace ?? '') as UIPlace | ''}
                options={[['', `As in all worlds (${s.uiPlace || 'allow'})`], ...PLACE]}
                onChange={(v) => c.updateWorld({ uiPlace: v })}
              />
            ) : (
              <Select id={cid} value={(s.uiPlace || 'allow') as UIPlace} options={PLACE} onChange={(v) => c.update({ uiPlace: v })} />
            ),
        },
        notYet(
          'game-code',
          'JavaScript packages, game media and plain http',
          'Not available yet.',
          ['http', 'media'],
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
          'Not available yet. The limits are under Scripting, Script limits.',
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
          hint: 'Warning: lets this world’s packages download over plain http from its own loopback address. Only for a game on this computer.',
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
  ];

  return [
    { id: 'general', label: 'General', group: 'Basics', sections: general },
    { id: 'appearance', label: 'Appearance', group: 'Basics', sections: appearance },
    { id: 'display', label: 'Display', group: 'Basics', sections: display },
    { id: 'input', label: 'Input & editor', group: 'Basics', sections: input },
    { id: 'connection', label: 'Connection', group: 'Play', sections: connection },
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
