import { useSettings, useUi } from '../state/stores';

// The phone input's quick mode: Cmd sends a line as typed, Say and Pose put the game's prefix before it.
// The mode is per connection and starts on Cmd; the prefixes are per world. Only a phone shows the control,
// and only there is anything prefixed.

/** 'cmd', 'say', 'pose', or the label of a mode the player added. */
export type SpeechMode = string;
export type Prefixes = { say: string; pose: string; [label: string]: string };

/** What each family of games calls saying and posing. */
export const PRESETS: { name: string; prefixes: Prefixes }[] = [
  { name: 'MUSH / MUX / Rhost', prefixes: { say: '"', pose: ':' } },
  { name: 'MUCK / Fuzzball', prefixes: { say: '"', pose: ':' } },
  { name: 'MOO', prefixes: { say: '"', pose: ':' } },
  { name: 'Diku / ROM / Circle', prefixes: { say: 'say ', pose: 'emote ' } },
  { name: 'LPMud', prefixes: { say: 'say ', pose: 'emote ' } },
  { name: 'Evennia', prefixes: { say: 'say ', pose: 'pose ' } },
];
export const DEFAULT_PREFIXES: Prefixes = PRESETS[0].prefixes;

/** What is sent for `text` in `mode`. Commands and lines that already say how they are meant stay as typed. */
export function withMode(text: string, mode: SpeechMode, prefixes: Prefixes = DEFAULT_PREFIXES): string {
  if (mode === 'cmd' || !text.trim()) return text;
  const prefix = prefixes[mode];
  if (prefix === undefined) return text;
  if (/^[@+/":;]/.test(text) || (prefix && text.startsWith(prefix))) return text;
  // one say or pose: a second line sent by itself would run as a command
  return prefix + text.replace(/\s*\n\s*/g, ' ');
}

const modes = new Map<string, SpeechMode>();
const listeners = new Set<() => void>();

export const modeOf = (session: string): SpeechMode => modes.get(session) ?? 'cmd';
export function setMode(session: string, mode: SpeechMode): void {
  if (mode === 'cmd') modes.delete(session);
  else modes.set(session, mode);
  listeners.forEach((f) => f());
}
export function onModeChange(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

// Kept in the player's settings, which the engine saves with their data: per game, on every device of theirs.
export function prefixesOf(world: string): Prefixes {
  const p = useSettings.getState().settings.quickModes?.[world] ?? {};
  return { ...p, say: p.say || DEFAULT_PREFIXES.say, pose: p.pose || DEFAULT_PREFIXES.pose };
}
export function savePrefixes(world: string, p: Prefixes): void {
  const s = useSettings.getState().settings;
  const next = { ...s, quickModes: { ...s.quickModes, [world]: p } };
  useSettings.getState().set(next);
  const ui = useUi.getState();
  void ui.engine?.saveSettings(next).catch((e: unknown) => ui.toast('error', String(e)));
  listeners.forEach((f) => f());
}
