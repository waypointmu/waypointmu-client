// A phone is held in one hand: the Worlds cards, fields and buttons keep thumb-sized targets.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/components/dialogs/worlds-compact.css', 'utf8');
const rule = (sel: string): string => css.split(/\n(?=\S)/).find((b) => b.startsWith(sel + ' {')) ?? '';

describe('worlds compact sizes', () => {
  it('has roomy cards, big buttons and fields', () => {
    expect(rule('.wm-wcard')).toMatch(/min-height: 96px/);
    expect(rule('.wm-wcard')).toMatch(/padding: 16px/);
    expect(rule('.wm-wname')).toMatch(/font-size: 19px/);
    expect(rule('.wm-wsub')).toMatch(/font-size: 15px/);
    expect(rule('.wm-wconnect')).toMatch(/min-height: 52px/);
    expect(rule('.wm-fab')).toMatch(/width: 56px/);
    expect(rule('.wm-card > h3 > button')).toMatch(/min-height: 56px/);
    expect(css).toMatch(/input:not\(\[type='checkbox'\]\),\n\.wm-screen textarea \{\n  min-height: 52px/);
  });
});
