// Runs what a GMCP+ screen declares (SPEC.3 3.2.17): effects as classes (gplus.css), transitions
// and states as element animations sampled with cairn's easings. Targets are found only inside the
// screen's own element, by node id or drawing part, and only a fixed list of properties is set.
import { easing, colour } from '../artsvg';
import { safeColor } from '../values';
import type { GpScreen, GpStateDecl, GpTransition } from './types';

export const EFFECTS = ['sweep', 'pulse', 'blink', 'scan', 'shimmer', 'flicker'];
const STEPS = 24;
const MAX_MS = 5000;

const quote = (s: string): string => s.replace(/["\\]/g, '\\$&');

/** The elements a ref names: a node (by the id the package gave) or a part of a drawing. */
export function targets(root: HTMLElement, prefix: string, ref: string): HTMLElement[] {
  if (!ref || ref === 'textport') return [];
  const r = quote(ref);
  return Array.from(
    root.querySelectorAll<HTMLElement>(`[data-node="${quote(prefix)}${r}"], [data-layer="${r}"], [data-hit="${r}"]`),
  ).filter((el) => el.closest('[data-gp-screen]') === root);
}

export interface Frame {
  [k: string]: string | number | undefined;
}

const n = (v: unknown): number | undefined => {
  const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(x) ? Math.max(-1e5, Math.min(1e5, x)) : undefined;
};

/** The CSS of a set of the animatable properties. px is the size of one drawing unit. */
export function styleOf(set: Record<string, unknown>, px = 1): Frame {
  const out: Frame = {};
  const t: string[] = [];
  const x = n(set.x);
  const y = n(set.y);
  if (x !== undefined || y !== undefined) t.push(`translate(${(x ?? 0) * px}px, ${(y ?? 0) * px}px)`);
  const s = n(set.scale);
  const sx = n(set.scaleX);
  const sy = n(set.scaleY);
  if (s !== undefined || sx !== undefined || sy !== undefined) t.push(`scale(${(s ?? 1) * (sx ?? 1)}, ${(s ?? 1) * (sy ?? 1)})`);
  const r = n(set.rotation);
  if (r !== undefined) t.push(`rotate(${r}deg)`);
  if (t.length) out.transform = t.join(' ');
  const o = n(set.opacity);
  if (o !== undefined) out.opacity = Math.max(0, Math.min(1, o));
  const w = n(set.w);
  const h = n(set.h);
  if (w !== undefined) out.width = `${Math.max(0, w * px)}px`;
  if (h !== undefined) out.height = `${Math.max(0, h * px)}px`;
  const fill = safeColor(set.fill);
  if (fill) out.backgroundColor = fill;
  const stroke = safeColor(set.stroke);
  if (stroke) out.outline = `1px solid ${stroke}`;
  const glow = safeColor(set.glow);
  if (glow && colour(glow)) out.filter = `drop-shadow(0 0 6px ${glow})`;
  return out;
}

const NEUTRAL: Record<string, number> = { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 };

/** Keyframes of a change from one set of values to another along an easing. */
export function keyframes(from: Record<string, unknown> = {}, to: Record<string, unknown> = {}, ease = 'outCubic', px = 1): Keyframe[] {
  const f = easing(ease || 'outCubic');
  const names = new Set([...Object.keys(from), ...Object.keys(to)]);
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const k = f(i / STEPS);
    const at: Record<string, unknown> = {};
    for (const name of names) {
      const a = n(from[name] ?? NEUTRAL[name]);
      const b = n(to[name] ?? NEUTRAL[name]);
      if (a !== undefined && b !== undefined) at[name] = a + (b - a) * k;
      else at[name] = k < 1 ? (from[name] ?? to[name]) : (to[name] ?? from[name]);
    }
    return { ...styleOf(at, px), offset: i / STEPS } as Keyframe;
  });
}

const duration = (ms: number | undefined): number => Math.max(0, Math.min(MAX_MS, ms ?? 200));

/** When a transition starts, after those it waits for. */
export function startOf(t: GpTransition, all: GpTransition[], seen = new Set<GpTransition>()): number {
  const own = Math.max(0, Math.min(MAX_MS, t.delay ?? 0));
  const before = t.after ? all.find((x) => x.id === t.after) : undefined;
  if (!before || seen.has(t)) return own;
  seen.add(t);
  return own + startOf(before, all, seen) + duration(before.ms);
}

const unitPx = (el: HTMLElement): number => {
  // a drawing part moves in drawing units: the canvas's width over its viewBox
  const canvas = el.closest<HTMLElement>('.mw-canvas');
  const w = canvas ? Number(canvas.style.aspectRatio.split('/')[0]) : 0;
  return canvas && w > 0 && canvas.clientWidth > 0 && (el.dataset.layer || el.dataset.hit) ? canvas.clientWidth / w : 1;
};

export function run(el: HTMLElement, t: GpTransition, all: GpTransition[], reduced: boolean): void {
  if (typeof el.animate !== 'function') return;
  const to = t.to ?? {};
  const frames = keyframes(t.from, Object.keys(to).length ? to : {}, t.ease, unitPx(el));
  el.animate(frames, {
    duration: reduced ? 0 : duration(t.ms),
    delay: reduced ? 0 : startOf(t, all),
    iterations: reduced ? 1 : t.loop === -1 ? Infinity : 1 + Math.max(0, Math.min(1000, t.loop ?? 0)),
    direction: !reduced && t.yoyo ? 'alternate' : 'normal',
    // the end stays when the package said where to go; a "from" ends where the element is
    fill: Object.keys(to).length ? 'both' : 'backwards',
  });
}

export const triggers = (on: string | undefined): string[] => (on ?? '').split('|').map((s) => s.trim());

/** Whether an "on" waits for the GMCP message of this name: gmcp:<name>, or a prefix ending in ".*". */
export function hears(on: string | undefined, name: string): boolean {
  const msg = name.toLowerCase();
  return triggers(on).some((t) => {
    if (!t.startsWith('gmcp:')) return false;
    const want = t.slice(5).toLowerCase();
    return want.endsWith('.*') ? msg.startsWith(want.slice(0, -1)) : msg === want;
  });
}

/** Holds a state's properties while the pointer or the keyboard is on the element. */
export function holdState(el: HTMLElement, d: GpStateDecl, reduced: boolean): () => void {
  let anim: Animation | undefined;
  const on = (): void => {
    if (anim || typeof el.animate !== 'function') return;
    anim = el.animate(keyframes({}, d.set, d.ease, unitPx(el)), { duration: reduced ? 0 : duration(d.ms ?? 120), fill: 'forwards' });
  };
  const off = (): void => {
    anim?.cancel();
    anim = undefined;
  };
  const events: Record<string, [string, string]> = {
    hover: ['pointerenter', 'pointerleave'],
    down: ['pointerdown', 'pointerup'],
    focus: ['focusin', 'focusout'],
  };
  const pairs = triggers(d.on).flatMap((s) => (events[s] ? [events[s]] : []));
  if (triggers(d.on).includes('selected') && el.getAttribute('aria-selected') === 'true') on();
  // a drawing part is painted without the pointer: its click area stands for it
  const root = el.closest('[data-gp-screen]');
  const ref = el.dataset.layer;
  const heard = ref && root ? (root.querySelector<HTMLElement>(`[data-hit="${quote(ref)}"]`) ?? el) : el;
  for (const [a, b] of pairs) {
    heard.addEventListener(a, on);
    heard.addEventListener(b, off);
  }
  return () => {
    for (const [a, b] of pairs) {
      heard.removeEventListener(a, on);
      heard.removeEventListener(b, off);
    }
    off();
  };
}

/** Marks the elements whose effects hold now; one-shot effects are started by their trigger. */
export function applyEffects(root: HTMLElement, prefix: string, effects: GpScreen['effects']): void {
  const want = new Map<HTMLElement, Set<string>>();
  for (const e of effects ?? []) {
    if (!EFFECTS.includes(e.effect) || e.on) continue;
    for (const el of targets(root, prefix, e.ref)) {
      const set = want.get(el) ?? new Set<string>();
      set.add(`gp-fx-${e.effect}`);
      if (e.static) set.add('gp-fx-static');
      want.set(el, set);
      el.style.setProperty('--gp-period', `${Math.max(100, Math.min(60000, e.period ?? 1000))}ms`);
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>('[class*="gp-fx-"]')) {
    if (el.closest('[data-gp-screen]') !== root || el.dataset.gpShot) continue;
    for (const c of Array.from(el.classList)) if (c.startsWith('gp-fx-') && !want.get(el)?.has(c)) el.classList.remove(c);
  }
  for (const [el, set] of want) el.classList.add(...set);
}

export function oneShot(el: HTMLElement, effect: string, period: number, ms: number): void {
  if (!EFFECTS.includes(effect)) return;
  el.style.setProperty('--gp-period', `${Math.max(100, period || 1000)}ms`);
  el.dataset.gpShot = '1';
  el.classList.add(`gp-fx-${effect}`);
  setTimeout(() => {
    el.classList.remove(`gp-fx-${effect}`);
    delete el.dataset.gpShot;
  }, Math.max(100, Math.min(30000, ms || period || 1000)));
}
