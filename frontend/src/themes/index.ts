import { create } from 'zustand';
import type { ThemeSet } from '../api/types';
import { fallbackTheme } from './fallback';
import type { Theme } from './schema';
import type { ClientTheme } from '../api/types';

export * from './schema';
export { fallbackTheme } from './fallback';

// The themes are JSON files, read by the engine: the standard ones it ships with and the player's themes folder.
let themes: Theme[] = [fallbackTheme];

/** Bumped when the set of themes changes, so views showing the current theme re-read it. */
export const useThemeVersion = create<{ version: number }>(() => ({ version: 0 }));

export interface ThemeProblem {
  file: string;
  error: string;
}

/** Replace the themes with what the engine has now. Returns the files it could not use. */
export function setThemes(set: ThemeSet): ThemeProblem[] {
  themes = set.themes?.length ? set.themes : [fallbackTheme];
  useThemeVersion.setState((s) => ({ version: s.version + 1 }));
  return set.problems ?? [];
}

export const allThemes = (): Theme[] => themes;

/** The theme the player picked, or the default (WaypointMU) when it names nothing we have.
 *
 * The window deliberately does NOT follow the operating system's colour scheme or contrast preference: a machine set to
 * light (or to a high-contrast scheme) gave people a blinding white window they never asked for. The high-contrast theme
 * is still in the list for anyone who wants it. A settings file that still says "system" (or nothing) is migrated to
 * "waypointmu" by the engine, and the fallback here covers it too. */
export const findTheme = (id: string): Theme =>
  themes.find((t) => t.id === id) ?? themes.find((t) => t.id === 'waypointmu') ?? fallbackTheme;

const hex6 = (c: string): string => (c.length === 4 ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : c);

/** Black or white, whichever reads on `c`. */
function on(c: string): string {
  const h = hex6(c);
  const ch = (i: number): number => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5) > 0.179 ? '#000000' : '#ffffff';
}

/** A theme as CSS custom properties: its own colours, and the ones derived from them where it does not say. */
export function themeTokens(theme: Theme): Record<string, string> {
  const c = theme.chrome;
  const light = theme.kind === 'light';
  const shadow = c.shadow ?? (light ? c.text : '#000000');
  const edit = c.edit ?? c.warn;
  const out: Record<string, string> = {
    '--fg': theme.fg,
    '--bg': theme.bg,
    '--cursor': theme.cursor,
    '--selection': theme.selection,
    '--link': theme.link,
    '--ui-panel': c.panel,
    '--ui-panel-alt': c.panelAlt,
    '--ui-border': c.border,
    '--ui-text': c.text,
    '--ui-text-dim': c.textDim,
    '--ui-accent': c.accent,
    '--ui-accent-text': c.accentText,
    '--ui-danger': c.danger,
    '--ui-warn': c.warn,
    '--ui-ok': c.ok,
    '--ui-shadow': shadow,
    '--ui-scrim': c.scrim ?? shadow,
    '--ui-danger-text': c.dangerText ?? on(c.danger),
    '--ui-warn-text': on(c.warn),
    '--ui-edit': edit,
    '--ui-edit-text': c.editText ?? on(edit),
    '--ui-tertiary': c.tertiary ?? theme.ansi[light ? 5 : 13],
    '--ui-quaternary': c.quaternary ?? theme.ansi[light ? 2 : 10],
    '--ui-header-accent': c.headerAccent ?? c.accent,
    // names older stylesheets use
    '--accent': c.accent,
    '--border': c.border,
    '--bg-elev': c.panelAlt,
    '--panel': c.panel,
    '--hover': `color-mix(in srgb, ${c.text} 10%, transparent)`,
    '--danger': c.danger,
    '--error': c.danger,
    '--warn': c.warn,
    '--muted': c.textDim,
    '--fg-dim': c.textDim,
    '--focus': c.accent,
    '--ui-bg': theme.bg,
    '--ui-muted': c.textDim,
    '--ui-selection': theme.selection,
    '--font-ui': 'var(--ui-font)',
  };
  theme.ansi.forEach((a, i) => (out[`--ansi-${i}`] = a));
  return out;
}

/** Apply a theme through CSS variables on `el` (default: <html>). Instant, no re-render needed for chrome. */
export function applyTheme(theme: Theme, el: HTMLElement = document.documentElement): void {
  for (const [k, v] of Object.entries(themeTokens(theme))) el.style.setProperty(k, v);
  el.dataset.theme = theme.id;
  el.dataset.themeKind = theme.kind; // the brand art and marks follow it (components/brand/brand.css)
  el.style.colorScheme = theme.kind;
}

/** A theme as the worlds' packages see it (waypointmu docs/guide/abi/client-theme.md): the token names are the contract. */
export function clientTheme(t: Theme): ClientTheme {
  const c = t.chrome;
  const colors = {
    fg: t.fg,
    bg: t.bg,
    link: t.link,
    cursor: t.cursor,
    selection: t.selection,
    panel: c.panel,
    panelAlt: c.panelAlt,
    border: c.border,
    text: c.text,
    textDim: c.textDim,
    accent: c.accent,
    accentText: c.accentText,
    danger: c.danger,
    warn: c.warn,
    ok: c.ok,
  };
  return {
    id: t.id,
    name: t.name,
    kind: t.kind,
    colors: Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, hex6(v)])),
    ansi: t.ansi.map(hex6),
  };
}
