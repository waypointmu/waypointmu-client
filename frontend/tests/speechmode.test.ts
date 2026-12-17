import { describe, expect, it } from 'vitest';
import { PRESETS, withMode } from '../src/lib/speechmode';

describe('the phone input modes', () => {
  it('Cmd sends as typed', () => expect(withMode('look', 'cmd')).toBe('look'));
  it.each(PRESETS)('$name', ({ prefixes }) => {
    expect(withMode('hello', 'say', prefixes)).toBe(prefixes.say + 'hello');
    expect(withMode('waves.', 'pose', prefixes)).toBe(prefixes.pose + 'waves.');
  });
  it.each(['@dig Room', '+who', '/world', '"already', ':already', ";'s here"])('leaves %s alone', (s) => {
    expect(withMode(s, 'say')).toBe(s);
    expect(withMode(s, 'pose')).toBe(s);
  });
  it('prefixes multi-line text once, as one line', () => {
    expect(withMode('waits.\nThen nods.', 'pose')).toBe(':waits. Then nods.');
  });
  it('leaves an empty line empty', () => expect(withMode('', 'say')).toBe(''));
});
