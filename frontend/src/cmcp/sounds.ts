// CMCP sounds in the WaypointMU Client. squatClient's Go side resolved a sound to a local file (the era map), a pack sample or the
// pack's recipe (spec 9.8); the cmcp-0.2 extension forwards only the message (cmcp.sound: a Sound.* message from the game, or a pack
// action's {event, params} as "ui"), and the window manager names its theme sounds. Until packs' sound tables reach the window, each
// event is played as a built-in synthesised recipe chosen by its name, through squatClient's audio engine (audio.ts).
import type { Instr, ResolvedRecipe, ResolvedVoice, SoundMsg } from './audio';

const env = (peak: number, a: number, d: number, s: number, r: number): ResolvedVoice['amp'] => ({ Peak: peak, A: a, D: d, S: s, R: r });
const osc = (wave: string, start: number, end: number | undefined, amp: ResolvedVoice['amp'], extra: Partial<ResolvedVoice> = {}): ResolvedVoice => ({
  type: 'osc', wave, freq: { start, ...(end !== undefined ? { end, curve: 'exp' } : {}) }, amp, detuneCents: 0, delay: 0, pan: 0, gain: 1, ...extra,
});
const noise = (cutoff: number, end: number, amp: ResolvedVoice['amp']): ResolvedVoice => ({
  type: 'noise', color: 'white', filter: { type: 'lowpass', cutoff: { start: cutoff, end, curve: 'exp' }, q: 1 }, amp, detuneCents: 0, delay: 0, pan: 0, gain: 1,
});
const recipe = (duration: number, voices: ResolvedVoice[], loop = false): ResolvedRecipe => ({ duration, gain: 0.8, pan: 0, detuneCents: 0, voices, ...(loop ? { loop } : {}) });

/** The built-in recipes, by the first pattern the event name matches. */
const TABLE: { re: RegExp; category: string; priority: number; make: (loop: boolean) => ResolvedRecipe }[] = [
  { re: /klaxon|red_?alert|alert/, category: 'alert', priority: 80, make: (loop) => recipe(1.1, [osc('sawtooth', 520, 900, env(0.35, 0.02, 0.1, 0.9, 0.15), { filter: { type: 'lowpass', cutoff: { start: 2400 }, q: 0.7 } })], loop) },
  { re: /phaser|beam|disruptor|fire/, category: 'weapons', priority: 60, make: () => recipe(0.7, [osc('sawtooth', 1800, 500, env(0.3, 0.01, 0.1, 0.7, 0.2)), osc('sine', 1200, 400, env(0.2, 0.01, 0.1, 0.6, 0.2))]) },
  { re: /torpedo|launch|missile/, category: 'weapons', priority: 60, make: () => recipe(0.6, [osc('triangle', 300, 1400, env(0.35, 0.01, 0.1, 0.6, 0.2)), noise(3000, 400, env(0.15, 0.01, 0.2, 0.3, 0.2))]) },
  { re: /hit|explo|boom|impact|damage/, category: 'combat', priority: 70, make: () => recipe(0.9, [noise(1800, 120, env(0.6, 0.005, 0.25, 0.3, 0.4)), osc('sine', 90, 40, env(0.4, 0.005, 0.3, 0.2, 0.3))]) },
  { re: /warp|engage|impulse|engine/, category: 'ship', priority: 40, make: () => recipe(1.4, [osc('sine', 110, 660, env(0.3, 0.2, 0.3, 0.7, 0.5)), noise(800, 4000, env(0.1, 0.3, 0.3, 0.6, 0.5))]) },
  { re: /hail|comm|chirp|notify|message/, category: 'ui', priority: 30, make: () => recipe(0.5, [osc('sine', 1320, undefined, env(0.3, 0.01, 0.05, 0.8, 0.08)), osc('sine', 1760, undefined, env(0.3, 0.01, 0.05, 0.8, 0.08), { delay: 0.22 })]) },
  { re: /error|deny|refus|fail/, category: 'ui', priority: 30, make: () => recipe(0.35, [osc('square', 220, 180, env(0.2, 0.01, 0.05, 0.8, 0.08))]) },
];
const TICK = (): ResolvedRecipe => recipe(0.09, [osc('sine', 1400, 1000, env(0.25, 0.002, 0.03, 0.4, 0.04))]);

/** The recipe of an event name (a tick for anything unknown: buttons, toggles, the WM theme's ui sounds). */
export function recipeFor(event: string, loop = false): { recipe: ResolvedRecipe; category: string; priority: number } {
  const e = event.toLowerCase();
  for (const t of TABLE) if (t.re.test(e)) return { recipe: t.make(loop), category: t.category, priority: t.priority };
  return { recipe: TICK(), category: 'ui', priority: 10 };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/**
 * A cmcp.sound event (pkg, message) as an instruction for the audio engine, or null when it is not one. Sound.Stop / Sound.StopAll
 * stop; anything else plays the event's recipe. The game's volume (0..1 or 0..100) and loop flag are kept.
 */
export function soundMsg(session: string, pkg: string, m: unknown): SoundMsg | null {
  const o = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
  const event = str(o.event ?? o.id ?? o.name ?? o.sound);
  const key = str(o.key) || undefined;
  if (pkg === 'Sound.StopAll' || o.all === true) return { session, op: 'stopall', volume: 0, priority: 0, fadeMs: num(o.fade_ms, 150) };
  if (pkg === 'Sound.Stop') return { session, op: 'stop', key, event, volume: 0, priority: 0, fadeMs: num(o.fade_ms, 120) };
  if (!event) return null;
  const loop = o.loop === true;
  const r = recipeFor(event, loop);
  const vRaw = num(o.volume ?? o.vol, 1);
  const volume = vRaw > 1 ? vRaw / 100 : vRaw;
  const res: Instr = { kind: 'recipe', recipe: r.recipe, loop };
  return { session, op: 'play', event, key, category: str(o.category) || r.category, volume, priority: num(o.priority, r.priority), loop, res };
}
