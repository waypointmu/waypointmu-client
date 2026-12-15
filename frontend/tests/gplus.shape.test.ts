import { describe, expect, it } from 'vitest';
import { shapeOf, widgetsAtOnce } from '../src/gplus/shape';

describe('the shape of a window', () => {
  it('draws whole screens only in a landscape window of some size', () => {
    expect(shapeOf(1440, 800)).toBe('wide');
    expect(shapeOf(1180, 700)).toBe('wide'); // a tablet on its side
    expect(shapeOf(820, 1180)).toBe('tablet'); // the same held upright
    expect(shapeOf(1100, 1400)).toBe('tablet'); // upright, however wide
    expect(shapeOf(950, 650)).toBe('tablet');
    expect(shapeOf(390, 844)).toBe('phone');
    expect(shapeOf(844, 390)).toBe('phone'); // a phone on its side has no height for a screen
  });

  it('shows more widgets at once the more room there is', () => {
    expect(widgetsAtOnce('phone', 390)).toBe(1);
    expect(widgetsAtOnce('tablet', 768)).toBe(2);
    expect(widgetsAtOnce('tablet', 1024)).toBe(4);
  });
});
