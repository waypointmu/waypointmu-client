import { describe, expect, it } from 'vitest';
import { clientTheme, parseTheme } from '../src/themes';
import { BUILTIN_THEMES, dungeon, parchment, sciFi } from './themes-fixture';

const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe.each([dungeon, sciFi, parchment])('built-in theme $id', (t) => {
  it('is listed and valid', () => {
    expect(BUILTIN_THEMES).toContain(t);
    expect(parseTheme(t)).toEqual(t);
  });
  const c = t.chrome;
  it.each([
    ['game text', t.fg, t.bg],
    ['link', t.link, t.bg],
    ['text on panel', c.text, c.panel],
    ['text on panelAlt', c.text, c.panelAlt],
    ['dim text on panel', c.textDim, c.panel],
    ['accentText on accent', c.accentText, c.accent],
    ['accent on panel', c.accent, c.panel],
    ['danger on panel', c.danger, c.panel],
    ['warn on panel', c.warn, c.panel],
    ['ok on panel', c.ok, c.panel],
  ])('%s reads (4.5:1)', (_, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
  // ANSI 0 is black by meaning and is not text on a dark ground
  it.each(t.ansi.map((col, i) => [i, col]).filter(([i]) => i !== 0))('ansi %i reads on the game ground', (_, col) => {
    expect(contrast(col as string, t.bg)).toBeGreaterThanOrEqual(3);
  });
  it('publishes every token as #rrggbb', () => {
    const p = clientTheme(t);
    expect(Object.keys(p.colors)).toHaveLength(15);
    for (const v of [...Object.values(p.colors), ...p.ansi]) expect(v).toMatch(/^#[0-9a-f]{6}$/);
  });
});

it('keeps WaypointMU first and the default', () => {
  expect(BUILTIN_THEMES[0]?.id).toBe('waypointmu');
});
