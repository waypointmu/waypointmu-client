import { describe, expect, it } from 'vitest';
import { connectLine, loginFailed, loginScreen } from '../src/lib/logincard';

const lines = (...t: (string | [string, string])[]) =>
  t.map((x, i) => (typeof x === 'string' ? { seq: i + 1, kind: 'game', text: x } : { seq: i + 1, kind: x[0], text: x[1] }));

describe('the login card', () => {
  it('knows a MUSH connect screen', () => {
    expect(loginScreen(lines('====', '   (==)    connect <name> <password>', '----'))).toEqual({ kind: 'mush', seq: 2 });
  });
  it('knows a Diku name prompt', () => {
    expect(loginScreen(lines('By what name do you wish to be known?'))?.kind).toBe('diku');
  });
  it('stays away when unsure', () => {
    expect(loginScreen(lines('Welcome!', 'Enter something:'))).toBeNull();
    expect(loginScreen(lines('You connect the cable to the console.'))).toBeNull();
  });
  it('goes once the player types to the game, but not for a client command', () => {
    expect(loginScreen(lines('connect <name> <password>', ['echo', 'WHO']))).toBeNull();
    expect(loginScreen(lines('connect <name> <password>', ['echo', '/world x']))).not.toBeNull();
  });
  it('goes once enough has followed the screen', () => {
    expect(loginScreen(lines('connect <name> <password>', ...Array<string>(50).fill('room text')))).toBeNull();
  });
  it('sees a refusal only after the attempt', () => {
    const l = lines('Either that player does not exist, or has a different password.');
    expect(loginFailed(l, 0)).toBe(true);
    expect(loginFailed(l, 1)).toBe(false);
  });
  it('quotes a name with spaces', () => {
    expect(connectLine('Jean Luc', 'pw')).toBe('connect "Jean Luc" pw');
    expect(connectLine(' Data ', 'pw')).toBe('connect Data pw');
  });
});
