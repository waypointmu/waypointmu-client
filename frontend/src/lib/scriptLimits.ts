// The script limits of docs/design/06 "Limits that stop a runaway package", as the Preferences
// window edits them. Mirrors Go core.ScriptLimits (waypointmu core/limits.go): the same names, the
// same text forms ("100ms", "5s", a plain number of ms; "64M"), the same checks in Validate. The Go
// side is the authority (App.SaveSettings validates); this copy checks the format before a save and
// lets the mock engine refuse what Go refuses.
import type { ScriptLimits } from '../api/types';

export type LimitName = keyof ScriptLimits;
export type LimitKind = 'duration' | 'size' | 'count' | 'switch';

export interface LimitDef {
  name: LimitName;
  kind: LimitKind;
  label: string;
  hint: string;
  /** the default as the window shows it (a placeholder) */
  shown: string;
}

/** Every limit, in core.ScriptLimitNames order. */
export const LIMITS: LimitDef[] = [
  {
    name: 'script_soft_deadline',
    kind: 'duration',
    label: 'Slow handler warning',
    hint: 'A Lua or JavaScript handler running longer is logged with its name.',
    shown: '100ms',
  },
  {
    name: 'script_deadline',
    kind: 'duration',
    label: 'Handler time limit',
    hint: 'A Lua or JavaScript handler running longer is stopped and an error shown.',
    shown: '1000ms',
  },
  {
    name: 'script_alias_deadline',
    kind: 'duration',
    label: 'Alias time limit',
    hint: 'The limit for a handler of something you typed (an alias or a console command).',
    shown: '5s',
  },
  {
    name: 'script_load_deadline',
    kind: 'duration',
    label: 'Package load time limit',
    hint: 'A package taking longer to load fails; the previous version is kept.',
    shown: '5s',
  },
  {
    name: 'script_memory',
    kind: 'size',
    label: 'Memory for world packages',
    hint: "JavaScript: the world's runtime limit. Lua: how much one call may grow the heap.",
    shown: '64M',
  },
  {
    name: 'script_memory_ext',
    kind: 'size',
    label: 'Memory for extensions',
    hint: 'The same, for a client extension.',
    shown: '128M',
  },
  {
    name: 'lua_max_instructions',
    kind: 'count',
    label: 'Lua instructions per call',
    hint: 'A Lua call executing more instructions is stopped.',
    shown: '50000000',
  },
  {
    name: 'script_send_rate',
    kind: 'count',
    label: 'Commands a package may send per second',
    hint: 'The excess is dropped with one notice.',
    shown: '50',
  },
  {
    name: 'script_breach_max',
    kind: 'count',
    label: 'Hard breaches before a package is disabled',
    hint: 'Counted within the breach window; the package (not the world) is switched off.',
    shown: '3',
  },
  {
    name: 'script_breach_window',
    kind: 'duration',
    label: 'Breach window',
    hint: 'How far back hard breaches are counted.',
    shown: '60s',
  },
  {
    name: 'mudlet_max_windows',
    kind: 'count',
    label: 'Mudlet windows per world',
    hint: 'Labels, miniconsoles, gauges, user windows and command lines a world’s Mudlet scripts may create.',
    shown: '1000',
  },
  {
    name: 'mudlet_max_nodes',
    kind: 'count',
    label: 'Mudlet UI elements per world',
    hint: 'All the elements a world’s Mudlet windows may hold, Geyser’s containers included.',
    shown: '5000',
  },
  {
    name: 'mudlet_ui_rate',
    kind: 'count',
    label: 'Mudlet window changes per second',
    hint: 'Changes to Mudlet windows over this rate fail (not counted while a package installs or loads).',
    shown: '20000',
  },
  {
    name: 'lua_debug_reflection',
    kind: 'switch',
    label: 'Allow Lua debug and reflection functions',
    hint: 'debug.getupvalue, setupvalue, setlocal, getfenv, setfenv and setmetatable for Mudlet Lua. Every Mudlet package of a world shares one Lua state, so with these one package can read and change another’s variables, a stored password included. Turn on only for a package you trust that needs them.',
    shown: 'off',
  },
  {
    name: 'script_max_waits',
    kind: 'count',
    label: 'Paused scripts per world',
    hint: 'Scripts waiting at once in a world (Mudlet’s wait, wpmu.sleep); a pause over it is a script error.',
    shown: '256',
  },
  {
    name: 'script_max_waits_package',
    kind: 'count',
    label: 'Paused scripts per package',
    hint: 'Scripts of one package (or your own) waiting at once in a world.',
    shown: '64',
  },
  {
    name: 'script_max_wait_time',
    kind: 'duration',
    label: 'Longest pause of one script',
    hint: 'How long one run of a script may wait in all, its pauses added up.',
    shown: '1h',
  },
];

const UNITS: Record<string, number> = {
  ns: 1e-6,
  us: 1e-3,
  µs: 1e-3,
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
};

/** A duration in milliseconds, or null when it is not one (a plain number is milliseconds). */
export function parseDuration(text: string): number | null {
  const t = text.trim();
  if (/^\d+$/.test(t)) return Number(t);
  if (!/^(\d+(\.\d+)?(ns|us|µs|ms|s|m|h))+$/.test(t)) return null;
  let ms = 0;
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h)/g)) ms += Number(m[1]) * UNITS[m[2]];
  return ms;
}

/** A size in bytes ("64M", "1G", "512K", a plain number of bytes), or null. */
export function parseSize(text: string): number | null {
  let t = text.trim().toUpperCase();
  t = t.replace(/IB$/, '').replace(/B$/, '');
  const m = /^(\d+)([KMG]?)$/.exec(t);
  if (!m) return null;
  return Number(m[1]) * ({ '': 1, K: 1024, M: 1 << 20, G: 1 << 30 } as Record<string, number>)[m[2]];
}

/** Checks one field's text; returns the value to store, or an error message. '' = not set. */
export function parseLimit(def: LimitDef, text: string): { value?: string | number; error?: string } {
  const t = text.trim();
  if (t === '') return {};
  switch (def.kind) {
    case 'duration':
      return parseDuration(t) === null
        ? { error: `"${t}" is not a duration (examples: 1000, 500ms, 5s)` }
        : { value: t };
    case 'size':
      return parseSize(t) === null
        ? { error: `"${t}" is not a size (examples: 64M, 128M, 1G)` }
        : { value: t };
    case 'count':
      return /^\d+$/.test(t) ? { value: Number(t) } : { error: `"${t}" is not a whole number` };
    case 'switch':
      return t === 'on' || t === 'off' ? { value: t } : { error: `"${t}" is not on or off` };
  }
}

/** The text of a stored value for its input field. */
export function limitText(v: string | number | undefined): string {
  return v === undefined ? '' : String(v);
}

/** The defaults, as stored values. */
export const DEFAULT_LIMITS: Required<ScriptLimits> = {
  script_soft_deadline: '100ms',
  script_deadline: '1s',
  script_alias_deadline: '5s',
  script_load_deadline: '5s',
  script_memory: '64M',
  script_memory_ext: '128M',
  lua_max_instructions: 50_000_000,
  script_send_rate: 50,
  script_breach_max: 3,
  script_breach_window: '60s',
  mudlet_max_windows: 1000,
  mudlet_max_nodes: 5000,
  mudlet_ui_rate: 20000,
  lua_debug_reflection: 'off',
  script_max_waits: 256,
  script_max_waits_package: 64,
  script_max_wait_time: '1h',
};

/** l with every set field of o applied (core.ScriptLimits.Merge). */
export function mergeLimits(l: ScriptLimits, o: ScriptLimits | undefined): ScriptLimits {
  const out: ScriptLimits = { ...l };
  for (const [k, v] of Object.entries(o ?? {}) as [LimitName, string | number | undefined][]) {
    if (v !== undefined && v !== '' && v !== 0) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** The first problem with merged limits, as Go's Validate words it; '' when they are fine. */
export function validateLimits(l: ScriptLimits): string {
  const m = mergeLimits(DEFAULT_LIMITS, l) as Required<ScriptLimits>;
  for (const n of [
    'script_soft_deadline',
    'script_deadline',
    'script_alias_deadline',
    'script_load_deadline',
  ] as const) {
    const d = parseDuration(String(m[n]));
    if (d === null) return `${n}: "${m[n]}" is not a duration`;
    if (d < 10) return `${n} must be at least 10ms`;
  }
  if ((parseDuration(m.script_soft_deadline) ?? 0) > (parseDuration(m.script_deadline) ?? 0))
    return 'script_soft_deadline must not exceed script_deadline';
  if ((parseSize(m.script_memory) ?? 0) < 1 << 20 || (parseSize(m.script_memory_ext) ?? 0) < 1 << 20)
    return 'script_memory and script_memory_ext must be at least 1M';
  if (m.lua_max_instructions < 100_000) return 'lua_max_instructions must be at least 100000';
  if (m.script_send_rate < 1) return 'script_send_rate must be at least 1';
  if (m.script_breach_max < 1) return 'script_breach_max must be at least 1';
  if ((parseDuration(m.script_breach_window) ?? 0) < 1000) return 'script_breach_window must be at least 1s';
  if (m.mudlet_max_windows < 1 || m.mudlet_max_nodes < 1 || m.mudlet_ui_rate < 1)
    return 'mudlet_max_windows, mudlet_max_nodes and mudlet_ui_rate must be at least 1';
  if (m.script_max_waits < 1 || m.script_max_waits_package < 1)
    return 'script_max_waits and script_max_waits_package must be at least 1';
  if ((parseDuration(m.script_max_wait_time) ?? 0) < 10) return 'script_max_wait_time must be at least 10ms';
  return '';
}

/** The limit fields a save error names (Go's messages start with the setting name). */
export function limitsNamedIn(message: string): LimitName[] {
  return LIMITS.map((d) => d.name).filter((n) => new RegExp(`\\b${n}\\b`).test(message));
}
