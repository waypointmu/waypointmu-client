import { describe, expect, it } from 'vitest';
import { OBJECT_EDITOR, hasModule } from '../src/lib/modules';
import type { SessionInfo } from '../src/api/types';

const sess = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  name: id,
  host: 'h',
  port: 1,
  tls: false,
  state: 'connected',
  startedAt: 0,
  firstSeq: 0,
  lastSeq: 0,
  unread: 0,
  attached: 1,
  remoteEcho: false,
  via: 'direct',
  ...over,
});

describe('game modules', () => {
  it('the Object Editor module is for the MU* family only', () => {
    expect(hasModule(OBJECT_EDITOR, sess('a', { gameType: 'cobramush', gameFamily: 'mush' }))).toBe(true);
    expect(hasModule(OBJECT_EDITOR, sess('a', { gameType: 'other' }))).toBe(false);
    expect(hasModule(OBJECT_EDITOR, sess('a'))).toBe(false); // not detected yet
    expect(hasModule(OBJECT_EDITOR, undefined)).toBe(false);
  });
});
