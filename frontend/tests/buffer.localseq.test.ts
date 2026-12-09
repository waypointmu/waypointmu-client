import { describe, expect, it } from 'vitest';
import { LineBuffer } from '../src/state/buffer';
import type { Line } from '../src/api/types';

const line = (seq: number, s: string): Line => ({ session: 'w', seq, ts: 0, kind: seq ? 'game' : 'system', spans: [{ s }] });
const text = (b: LineBuffer): string[] => b.lines.map((l) => l.spans[0].s);

describe('lines without a number', () => {
  it('follow the newest line, all of them, and game lines keep coming after', () => {
    const b = new LineBuffer();
    b.merge([line(1, 'one'), line(2, 'two')]);
    b.merge([line(0, '% version')]);
    b.merge([line(0, '% copyright')]);
    b.merge([line(3, 'three')]);
    expect(text(b)).toEqual(['one', 'two', '% version', '% copyright', 'three']);
    for (let i = 0; i < 2000; i++) b.merge([line(0, 'x' + i)]);
    b.merge([line(4, 'four')]);
    expect(text(b).at(-1)).toBe('four');
    expect(b.lines.length).toBe(2006);
  });
});
