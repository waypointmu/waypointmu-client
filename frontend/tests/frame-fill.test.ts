import { describe, expect, it } from 'vitest';
import { fills } from '../packages/model-view/src/gplus/ScreenView';

describe('a screen frame fills its box', () => {
  it('stretches for a window a little wider or taller than the art', () => {
    expect(fills(16 / 9, 16 / 9)).toBe(true);
    expect(fills(2.4, 16 / 9)).toBe(true);
    expect(fills(1.4, 16 / 9)).toBe(true);
  });
  it('keeps the shape when the box is far off or not measured', () => {
    expect(fills(3.2, 16 / 9)).toBe(false);
    expect(fills(0.9, 16 / 9)).toBe(false);
    expect(fills(0, 16 / 9)).toBe(false);
  });
});
