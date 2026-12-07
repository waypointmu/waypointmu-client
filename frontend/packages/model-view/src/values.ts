// Reading prop values, which are whatever JSON a script sent.

export const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export const text = (v: unknown): string => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(text).join('');
  if (isObj(v)) {
    for (const k of ['text', 't', 'label', 'name', 'title']) if (k in v) return text(v[k]);
  }
  return JSON.stringify(v);
};

export const num = (v: unknown, def: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : def;
};

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** "{name}" filled from vars (a frame's bands, a gauge's text); unknown names stay. */
export const fill = (s: string, vars: Record<string, unknown>): string =>
  s.replace(/\{([A-Za-z_][\w.]*)\}/g, (m, k: string) => (k in vars ? text(vars[k]) : m));

/** A colour a script may name: nothing that can load a resource or leave the declaration. */
export const safeColor = (v: unknown): string | undefined =>
  typeof v === 'string' && /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/-]+\)|[a-z]+)$/i.test(v.trim())
    ? v.trim()
    : undefined;
