import { describe, expect, it } from 'vitest';
import { pictureSrc } from '../src/model/scene3d';

describe('pictureSrc', () => {
  it('starts a query when the picture has none', () => {
    expect(pictureSrc('ship')).toBe('mud3d/ship?w=1280');
  });
  it('adds to a query the picture already has', () => {
    expect(pictureSrc('ship?h=30&e=10')).toBe('mud3d/ship?h=30&e=10&w=1280');
  });
});
