import { afterEach, describe, expect, it } from 'vitest';
import { applyTheme, fallbackTheme, parseTheme, themeTokens } from '../src/themes';
import { defaultArrangement, edgeOn, parse, setLayoutDefaults } from '../src/widgets/tree';

const v1 = (() => {
  const t = structuredClone(fallbackTheme);
  delete t.shape;
  delete t.widgets;
  delete t.layout;
  t.chrome = { panel: '#111111', panelAlt: '#222222', border: '#333333', text: '#eeeeee', textDim: '#999999', accent: '#44aaff', accentText: '#000000', danger: '#ff5555', warn: '#ffcc00', ok: '#44cc44' };
  return t;
})();

afterEach(() => void setLayoutDefaults(undefined));

describe('theme packs', () => {
  it('derives the newer tokens for a v1 theme file', () => {
    const t = themeTokens(parseTheme(v1));
    expect(t['--ui-shadow']).toBe('#000000');
    expect(t['--ui-edit']).toBe('#ffcc00');
    expect(t['--ui-edit-text']).toBe('#000000');
    expect(t['--ui-header-accent']).toBe('#44aaff');
    expect(t['--ui-radius']).toBeUndefined();
  });

  it('takes shape and widget styles, and clears them for a theme without them', () => {
    const el = document.createElement('div');
    applyTheme(parseTheme({ ...v1, shape: { radius: 3 }, widgets: { titleBar: { background: 'accent', text: 'url(x)' } } }), el);
    expect(el.style.getPropertyValue('--ui-radius')).toBe('3px');
    expect(el.style.getPropertyValue('--w-title-bg')).toBe('#44aaff');
    expect(el.style.getPropertyValue('--w-title-text')).toBe('');
    applyTheme(parseTheme(v1), el);
    expect(el.style.getPropertyValue('--ui-radius')).toBe('');
    expect(el.style.getPropertyValue('--w-title-bg')).toBe('');
  });

  it('gives an unarranged world the theme layout, and never a saved one', () => {
    const saved = JSON.stringify(defaultArrangement());
    setLayoutDefaults({ regions: { left: false, bottom: 0.3 }, input: 'full' });
    const a = defaultArrangement();
    expect(edgeOn(a.root, 'left')).toBe(false);
    expect(edgeOn(a.root, 'bottom')).toBe(true);
    expect(a.input).toBe('full');
    expect(parse(saved).input).toBe('text');
    expect(edgeOn(parse(saved).root, 'left')).toBe(true);
  });
});
