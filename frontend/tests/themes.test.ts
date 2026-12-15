import { describe, expect, it } from 'vitest';
import { applyTheme, findTheme, parseTheme, parseThemeJson } from '../src/themes';
import { BUILTIN_THEMES, dark, light, waypointmu } from './themes-fixture';
import { contrastRatio } from '../src/lib/palette';

describe('themes', () => {
  it('ships WaypointMU (the default) and the other built-in themes with full definitions', () => {
    expect(BUILTIN_THEMES.map((t) => t.id)).toEqual([
      'waypointmu',
      'dark',
      'light',
      'high-contrast',
      'dungeon',
      'sci-fi',
      'parchment',
    ]);
    for (const t of BUILTIN_THEMES) {
      expect(t.ansi).toHaveLength(16);
      expect(() => parseTheme(JSON.parse(JSON.stringify(t)))).not.toThrow();
    }
  });
  it('high-contrast meets AAA for default text', () => {
    const hc = findTheme('high-contrast');
    expect(contrastRatio(hc.fg, hc.bg)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(dark.fg, dark.bg)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(light.fg, light.bg)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(waypointmu.fg, waypointmu.bg)).toBeGreaterThanOrEqual(7);
  });
  it('applies through CSS variables, instantly switchable', () => {
    const el = document.createElement('div');
    applyTheme(dark, el);
    expect(el.style.getPropertyValue('--bg')).toBe(dark.bg);
    expect(el.style.getPropertyValue('--ansi-1')).toBe(dark.ansi[1]);
    expect(el.style.getPropertyValue('--ansi-15')).toBe(dark.ansi[15]);
    expect(el.style.getPropertyValue('--ui-accent')).toBe(dark.chrome.accent);
    expect(el.dataset.theme).toBe('dark');
    applyTheme(light, el);
    expect(el.style.getPropertyValue('--bg')).toBe(light.bg);
    expect(el.dataset.theme).toBe('light');
  });
  it('falls back to the default (WaypointMU) for unknown ids', () => {
    expect(findTheme('nope').id).toBe('waypointmu');
  });
  it('imports valid JSON themes and rejects malformed ones with clear errors', () => {
    const good = JSON.stringify({ ...dark, id: 'My Theme!', name: 'Mine' });
    expect(parseThemeJson(good).id).toBe('my-theme-');
    expect(() => parseThemeJson('{')).toThrow(/JSON/);
    expect(() => parseThemeJson(JSON.stringify({ ...dark, ansi: ['#000'] }))).toThrow(/16/);
    expect(() => parseThemeJson(JSON.stringify({ ...dark, fg: 'red' }))).toThrow(/fg/);
    expect(() => parseThemeJson(JSON.stringify({ ...dark, kind: 'x' }))).toThrow(/kind/);
    expect(() =>
      parseThemeJson(JSON.stringify({ ...dark, chrome: { ...dark.chrome, accent: 'x' } })),
    ).toThrow(/chrome.accent/);
    expect(() => parseTheme(null)).toThrow();
  });
});

describe('themes from the engine', () => {
  it('lists what the engine sent, a folder theme over a standard id, and the fallback before it answers', async () => {
    const { setThemes, allThemes, fallbackTheme } = await import('../src/themes');
    expect(setThemes({ themes: [], problems: [] })).toEqual([]);
    expect(allThemes()).toEqual([fallbackTheme]);
    const problems = setThemes({
      themes: [waypointmu, { ...dark, name: 'My dark', file: 'dark.json' }, { ...dark, id: 'night', name: 'Night' }],
      problems: [{ file: 'bad.json', error: 'theme: not valid JSON' }],
    });
    expect(findTheme('dark').name).toBe('My dark');
    expect(findTheme('night').name).toBe('Night');
    expect(problems.map((p) => p.file)).toEqual(['bad.json']);
    setThemes({ themes: BUILTIN_THEMES, problems: [] });
    expect(allThemes().map((t) => t.id)).not.toContain('night');
  });
});
