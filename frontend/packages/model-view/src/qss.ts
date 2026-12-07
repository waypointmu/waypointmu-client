// Mudlet's widget styles as the engine sends them (waypointmu ui/qss value.go): a label's `style`
// and `hover` props, a command line's `style`, the runs of rich text. `css` is a declaration map
// already reduced to the subset the engine honours; it is applied as given, after the structured
// fields (which carry what setBackgroundColor, setFgColor and the like set without a stylesheet).
import type { CSSProperties } from 'react';

export interface QssValue {
  bg?: string;
  bg_a?: number;
  fg?: string;
  border?: { w?: number; style?: string; color?: string; radius?: number };
  size?: number;
  font?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: string;
  valign?: string;
  image?: string;
  pad?: number[];
  gradient?: { at: number; color: string }[];
  css?: Record<string, string>;
}

export interface Run {
  t: string;
  fg?: string;
  bg?: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  size?: number;
  font?: string;
  link?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function asQss(v: unknown): QssValue | undefined {
  return isObj(v) ? (v as QssValue) : undefined;
}

/** "#rrggbb" with an alpha 0-255 as a CSS colour. */
export function withAlpha(hex: string, a: number | undefined): string {
  if (a === undefined || a >= 255 || !/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.max(0, a) / 255})`;
}

/** "background-color" -> "backgroundColor"; custom properties stay as they are. */
export function camel(prop: string): string {
  if (prop.startsWith('--')) return prop;
  return prop.toLowerCase().replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

/** The paths a CSS value names with url(...). */
export function cssUrls(value: string): string[] {
  const out: string[] = [];
  const re = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
  for (let m = re.exec(value); m; m = re.exec(value)) if (m[2]) out.push(m[2]);
  return out;
}

const SAFE_URL = /^(data:image\/|https?:)/i;

/**
 * A style value as React style. resolve maps a url() path (a file of the world's Mudlet home) to
 * what the window can load (a data URL); a path it cannot resolve yet is dropped from the value.
 */
export function qssStyle(
  v: QssValue | undefined,
  resolve: (path: string) => string | undefined = () => undefined,
): CSSProperties {
  const st: Record<string, string | number> = {};
  if (!v) return st as CSSProperties;
  if (v.bg) st.backgroundColor = withAlpha(v.bg, v.bg_a);
  if (v.fg) st.color = v.fg;
  if (v.gradient && v.gradient.length > 1) {
    st.backgroundImage = `linear-gradient(to bottom, ${v.gradient.map((g) => `${g.color} ${Math.round(g.at * 100)}%`).join(', ')})`;
  }
  if (v.border) {
    if (v.border.w)
      st.border = `${v.border.w}px ${v.border.style || 'solid'} ${v.border.color || 'currentColor'}`;
    if (v.border.radius) st.borderRadius = `${v.border.radius}px`;
  }
  if (v.size) st.fontSize = `${v.size}pt`;
  if (v.font) st.fontFamily = v.font;
  if (v.bold) st.fontWeight = 'bold';
  if (v.italic) st.fontStyle = 'italic';
  if (v.underline) st.textDecorationLine = 'underline';
  if (v.pad && v.pad.length === 4) st.padding = v.pad.map((p) => `${p}px`).join(' ');
  for (const [k, raw] of Object.entries(v.css ?? {})) {
    if (typeof raw !== 'string') continue;
    let val = raw;
    if (/url\(/i.test(val)) {
      let ok = true;
      val = val.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (_m, _q: string, p: string) => {
        const u = SAFE_URL.test(p) && !/^https?:/i.test(p) ? p : resolve(p);
        if (!u) {
          ok = false;
          return 'none';
        }
        return `url("${u}")`;
      });
      if (!ok && /^background/i.test(k)) continue;
    }
    if (/expression\(|javascript:/i.test(val)) continue;
    st[camel(k)] = val;
  }
  return st as CSSProperties;
}

/** A rich-text run as React style. */
export function runStyle(r: Run): CSSProperties {
  const st: CSSProperties = {};
  if (r.fg) st.color = r.fg;
  if (r.bg) st.backgroundColor = r.bg;
  if (r.b) st.fontWeight = 'bold';
  if (r.i) st.fontStyle = 'italic';
  if (r.u && r.s) st.textDecorationLine = 'underline line-through';
  else if (r.u) st.textDecorationLine = 'underline';
  else if (r.s) st.textDecorationLine = 'line-through';
  if (r.size) st.fontSize = `${r.size}pt`;
  if (r.font) st.fontFamily = r.font;
  return st;
}

/** A prop that is a list of lines of runs. */
export function runLines(v: unknown): Run[][] {
  if (!Array.isArray(v)) return [];
  return v.map((l) =>
    Array.isArray(l) ? (l.filter((r) => isObj(r) && typeof r.t === 'string') as Run[]) : [],
  );
}

/** Mudlet's px lengths ("12px"): the number, else undefined. */
export function px(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const m = /^(-?\d+(?:\.\d+)?)px$/.exec(v.trim());
  return m ? Number(m[1]) : undefined;
}

/** A layer child's place: Mudlet positions everything in px (other lengths pass through as CSS). */
export function placeStyle(l: { x?: string; y?: string; w?: string; h?: string } | undefined): CSSProperties {
  const len = (s: string | undefined): string | undefined =>
    s && s.trim() ? (/^-?\d+(\.\d+)?$/.test(s.trim()) ? `${s.trim()}px` : s.trim()) : undefined;
  return {
    position: 'absolute',
    left: len(l?.x) ?? 0,
    top: len(l?.y) ?? 0,
    width: len(l?.w),
    height: len(l?.h),
  };
}
