// Theme roles (waypointmu ui/wm/theme.go), theme tokens (ui/theme.go), tones and a node's style,
// as CSS custom properties that model.css reads.
import type { CSSProperties } from 'react';
import type { Node, WMTheme } from './types';
import { asQss, qssStyle } from './qss';
import { isObj, num, safeColor } from './values';

export const ROLES = [
  'primary',
  'secondary',
  'tertiary',
  'quaternary',
  'accent',
  'alert',
  'info',
  'text',
  'background',
];

/** The attributes and variables of a themed area. The "plain" theme is the application's own
 * colours, so only what its current state changes is set. */
export function themeProps(theme: WMTheme | undefined, state = 'normal') {
  const style: Record<string, string> = {};
  if (!theme) return { style: style as CSSProperties };
  const own = theme.name !== 'plain' && theme.name !== '';
  const roles = { ...(own ? theme.roles : {}), ...theme.states?.[state] };
  for (const [k, v] of Object.entries(roles)) {
    const c = safeColor(v);
    if (c && ROLES.includes(k)) style[`--mw-${k}`] = c;
  }
  if (own) {
    for (const [k, v] of Object.entries(theme.fonts ?? {})) {
      if (!/^[\w -]+$/.test(v)) continue;
      const generic = k === 'mono' ? 'monospace' : 'sans-serif';
      style[`--mw-font-${k}`] = /^(monospace|serif|sans-serif|system-ui)$/.test(v) ? v : `"${v}", ${generic}`;
    }
  }
  return {
    style: style as CSSProperties,
    'data-theme-name': theme.name || undefined,
    'data-theme-state': state,
    'data-button': theme.shapes?.button,
    'data-bar': theme.shapes?.bar,
    'data-panel': theme.shapes?.panel,
  };
}

/** A role, a "@color.x" token or a colour as CSS. */
export function paint(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  if (ROLES.includes(v)) return `var(--mw-${v}, var(--mwd-${v}))`;
  // a layout may fill with a tone's name (style="warn")
  if (Object.hasOwn(TONES, v)) return TONES[v];
  if (v.startsWith('@')) {
    const role = TOKEN_VARS[v.slice(1)];
    return role ? `var(${role})` : undefined;
  }
  return safeColor(v);
}

export const TONES: Record<string, string> = {
  ok: 'var(--mw-ok, var(--ui-ok, currentcolor))',
  warn: 'var(--mw-warn, var(--mw-accent, var(--ui-warn, currentcolor)))',
  alert: 'var(--mw-alert, var(--ui-danger, currentcolor))',
  accent: 'var(--mw-accent, var(--ui-accent, currentcolor))',
  dim: 'var(--ui-text-dim, currentcolor)',
};

const TOKEN_VARS: Record<string, string> = {
  'color.bg': '--mw-background',
  'color.panel': '--mw-panel',
  'color.text': '--mw-text',
  'color.dim': '--mw-dim',
  'color.accent': '--mw-accent',
  'color.accent2': '--mw-secondary',
  'color.ok': '--mw-ok',
  'color.warn': '--mw-warn',
  'color.alert': '--mw-alert',
  'color.border': '--mw-border',
  'color.focus': '--mw-focus',
  'color.link': '--mw-link',
  'color.selection': '--mw-selection',
};

function gradient(v: unknown): string | undefined {
  if (!isObj(v)) return undefined;
  const from = paint(v.from);
  const to = paint(v.to);
  return from && to ? `linear-gradient(${num(v.angle, 180)}deg, ${from}, ${to})` : undefined;
}

/** A node's style prop: token overrides for the subtree, fill and colour, and the ui/qss value. */
export function nodeStyle(node: Node, resolve?: (path: string) => string | undefined): CSSProperties {
  const p = node.props ?? {};
  const out: Record<string, string | number> = {};
  const s = isObj(p.style) ? p.style : undefined;
  if (s) {
    const qss = qssStyle(asQss(s), resolve) as Record<string, string | number>;
    // a package's stylesheet stays inside its own box
    delete qss.position;
    delete qss.zIndex;
    if (typeof qss.backgroundColor === 'string' && !safeColor(qss.backgroundColor))
      delete qss.backgroundColor;
    Object.assign(out, qss);
    for (const [k, v] of Object.entries(s)) {
      if (TOKEN_VARS[k]) {
        const g = gradient(v);
        const c = g ?? paint(v);
        if (c) out[TOKEN_VARS[k]] = c;
        if (c && k === 'color.bg') out.background = c;
        if (c && !g && k === 'color.text') out.color = c;
      }
    }
    if (typeof s['font.body'] === 'string' && /^[\w -]+$/.test(s['font.body']))
      out.fontFamily = s['font.body'];
    if (typeof s['font.mono'] === 'string' && /^[\w -]+$/.test(s['font.mono']))
      out['--mw-font-mono'] = s['font.mono'];
    if (s.radius !== undefined) out.borderRadius = num(s.radius, 0);
  }
  const fillOf = s?.fill ?? p.fill;
  const f = gradient(fillOf) ?? paint(fillOf);
  if (f) out['--mw-fill'] = f;
  const colour = paint(s?.color ?? (node.widget === 'elbow' || node.widget === 'band' ? undefined : p.color));
  if (colour) out.color = colour;
  const tone = TONES[String(p.tone)];
  if (tone) {
    out['--mw-tone'] = tone;
    // a toned button is filled with it (model.css): its text must not be the same colour
    if (node.widget !== 'button' || p.tone === 'dim') out.color = tone;
  }
  return out as CSSProperties;
}

/** The engine's running animations of an element (the drawn prop, ui/wm/anim.go). */
export function drawnStyle(v: unknown): CSSProperties {
  if (!isObj(v)) return {};
  const st: CSSProperties = {};
  if (v.opacity !== undefined) st.opacity = num(v.opacity, 1);
  const t: string[] = [];
  if (v.scale !== undefined) t.push(`scale(${num(v.scale, 1)})`);
  if (v.scaleX !== undefined) t.push(`scaleX(${num(v.scaleX, 1)})`);
  if (v.scaleY !== undefined) t.push(`scaleY(${num(v.scaleY, 1)})`);
  if (v.rotation !== undefined) t.push(`rotate(${num(v.rotation, 0)}deg)`);
  if (t.length) st.transform = t.join(' ');
  const bg = paint(v.fill);
  if (bg) st.background = bg;
  const stroke = paint(v.stroke);
  if (stroke) st.outline = `1px solid ${stroke}`;
  const glow = paint(v.glow);
  if (glow) st.boxShadow = `0 0 8px ${glow}`;
  const e = isObj(v.effect) ? v.effect : undefined;
  if (e && !e.static) {
    const level = num(e.level, 0);
    if (e.name === 'blink' || e.name === 'flicker') st.opacity = 0.25 + 0.75 * level;
    else st.filter = `brightness(${1 + 0.6 * level})`;
  }
  return st;
}
