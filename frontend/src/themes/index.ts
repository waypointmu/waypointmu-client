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

/** Apply a theme through CSS variables on `el` (default: <html>). Instant, no re-render needed for chrome. */
export function applyTheme(theme: Theme, el: HTMLElement = document.documentElement): void {
  const set = (k: string, v: string): void => el.style.setProperty(k, v);
  set('--fg', theme.fg);
  set('--bg', theme.bg);
  set('--cursor', theme.cursor);
  set('--selection', theme.selection);
  set('--link', theme.link);
  theme.ansi.forEach((c, i) => set(`--ansi-${i}`, c));
  const c = theme.chrome;
  set('--ui-panel', c.panel);
  set('--ui-panel-alt', c.panelAlt);
  set('--ui-border', c.border);
  set('--ui-text', c.text);
  set('--ui-text-dim', c.textDim);
  set('--ui-accent', c.accent);
  set('--ui-accent-text', c.accentText);
  set('--ui-danger', c.danger);
  set('--ui-warn', c.warn);
  set('--ui-ok', c.ok);
  el.dataset.theme = theme.id;
  el.dataset.themeKind = theme.kind; // the brand art and marks follow it (components/brand/brand.css)
  el.style.colorScheme = theme.kind;
}

const hex6 = (c: string): string => (c.length === 4 ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : c);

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
