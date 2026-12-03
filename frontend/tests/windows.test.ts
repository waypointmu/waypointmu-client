// The window model in the WaypointMU Client (waypointmu docs/design/19): the hint strip's choice,
// the focus ring over the world's panels (a game's skipped by next/prev, reached by number), and
// window mode's moves applied on Enter only.
import { beforeEach, describe, expect, it } from 'vitest';
import { chooseHint, hintSpans, toggleHints, useHints } from '../src/devtools/hints';
import { focusRing, useDevTools } from '../src/devtools/store';
import { winnav, panelKey } from '../src/devtools/winnav';
import { useModel } from '../src/model/store';
import type { Layout } from '../src/model/types';
import { useSessions, useUi } from '../src/state/stores';
import { MockEngine } from '../src/api/mock';

const layout = (): Layout =>
  ({
    session: 'w',
    head: { id: 'gui', front: 'gui', w: 120, h: 40, screen: 'main' },
    arrange: {
      head: 'gui',
      screen: 'main',
      frame: { X: 0, Y: 0, W: 0, H: 0 },
      content: { X: 0, Y: 0, W: 120, H: 40 },
      windows: [
        { window: 'console', surface: 'tile', box: { X: 0, Y: 0, W: 80, H: 40 }, layer: 0, z: 0 },
        { window: 'notes', surface: 'dock', edge: 'right', box: { X: 80, Y: 0, W: 40, H: 20 }, layer: 0, z: 1 },
        { window: 'map', surface: 'dock', edge: 'right', box: { X: 80, Y: 20, W: 40, H: 20 }, layer: 0, z: 2 },
      ],
    },
    trees: { notes: 't1', map: 't2' },
    titles: { notes: 'Notes', map: 'Map' },
    owners: { notes: 'engine', map: 'pkg:nexus' },
    theme: {},
    state: 'normal',
  }) as unknown as Layout;

const key = (k: string, mods: Partial<KeyboardEventInit> = {}): KeyboardEvent =>
  new KeyboardEvent('keydown', { key: k, cancelable: true, ...mods });

describe('window model', () => {
  let engine: MockEngine;
  beforeEach(() => {
    engine = new MockEngine();
    useUi.setState({ engine } as never);
    useSessions.setState({ fg: 'w' } as never);
    useModel.setState({ layouts: { w: layout() } } as never);
    useDevTools.setState({ open: false, popped: false, focus: 'world', arrangeWin: '', pending: null, hints: false });
    useHints.setState({ mode: 'auto', off: {}, prefix: false });
  });

  it('chooses hints like the engine: a mode beats the world, auto hides the generic one with nothing open', () => {
    expect(chooseHint(['world'], 1, 'auto', {})).toBeNull();
    expect(chooseHint(['world'], 2, 'auto', {})).toContain('switch');
    expect(chooseHint(['world', 'prefix:^X'], 1, 'auto', {})).toMatch(/^\^X:/);
    expect(chooseHint(['world'], 2, 'auto', { windows: true })).toBeNull();
    expect(chooseHint(['world'], 2, 'off', {})).toBeNull();
    expect(hintSpans('a {b} c')).toEqual([
      { text: 'a ', key: false },
      { text: 'b', key: true },
      { text: ' c', key: false },
    ]);
    toggleHints();
    expect(useHints.getState().mode).toBe('off');
  });

  it("rings the world's panels; next skips a game's, numbers reach it", () => {
    expect(focusRing()).toEqual(['world', 'win:notes', 'win:map']);
    winnav('next');
    expect(useDevTools.getState().focus).toBe('win:notes');
    winnav('next');
    expect(useDevTools.getState().focus).toBe('world');
    winnav('goto', '3');
    expect(useDevTools.getState().focus).toBe('win:map');
  });

  it('window mode on a panel moves it only on Enter; Esc drops the move', async () => {
    winnav('goto', '2');
    winnav('mode');
    expect(useDevTools.getState().arrangeWin).toBe('notes');
    panelKey(key('l'));
    panelKey(key('Escape'));
    expect(useDevTools.getState().arrangeWin).toBe('');
    expect(engine.places).toEqual([]);
    winnav('mode');
    panelKey(key('u'));
    panelKey(key('Enter'));
    await Promise.resolve();
    expect(engine.places).toEqual([{ session: 'w', window: 'notes', op: 'dock', arg: 'top' }]);
    // closing a world's panel hides it
    winnav('close');
    expect(engine.places.at(-1)).toMatchObject({ window: 'notes', op: 'hide' });
  });
});
