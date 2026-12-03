import { afterEach, describe, expect, it } from 'vitest';
import { NOT_YET, WailsEngine, hasWails } from '../src/api/wails';
import type { Line } from '../src/api/types';

type Fn = (...a: unknown[]) => Promise<unknown>;

function install(app: Record<string, Fn>, handlers: Map<string, ((...d: unknown[]) => void)[]>): void {
  (window as unknown as Record<string, unknown>).go = { main: { App: app } };
  (window as unknown as Record<string, unknown>).runtime = {
    EventsOn: (name: string, cb: (...d: unknown[]) => void) => {
      handlers.set(name, [...(handlers.get(name) ?? []), cb]);
      return () => handlers.set(name, (handlers.get(name) ?? []).filter((f) => f !== cb));
    },
  };
}

const fire = (h: Map<string, ((...d: unknown[]) => void)[]>, name: string, data: unknown): void =>
  (h.get(name) ?? []).forEach((f) => f(data));

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).go;
  delete (window as unknown as Record<string, unknown>).runtime;
});

const line = (session: string, seq: number, s: string): Line => ({
  session,
  seq,
  ts: 0,
  kind: 'game',
  spans: [{ s }],
});

describe('WailsEngine on the WaypointMU Client bindings', () => {
  it('detects the Wails runtime', () => {
    expect(hasWails()).toBe(false);
    install({}, new Map());
    expect(hasWails()).toBe(true);
  });

  it('calls window.go.main.App.<Name> with positional arguments', async () => {
    const calls: [string, unknown[]][] = [];
    const app = new Proxy({} as Record<string, Fn>, {
      get:
        (_t, name: string) =>
        (...a: unknown[]) => {
          calls.push([name, a]);
          return Promise.resolve(undefined);
        },
    });
    install(app, new Map());
    const e = new WailsEngine();
    await e.hello();
    await e.connect({ worldId: 'w' });
    await e.connect({ host: 'h', port: 4101, tls: false, name: 'x' });
    await e.input('s1', 'look');
    await e.consoleInput('/js 1');
    await e.resize('s1', 80, 24);
    await e.scrollback('s1', { beforeSeq: 9, limit: 50 });
    await e.scrollback('s1', { limit: 5 });
    await e.consoleLines(3);
    await e.ack('s1', 7);
    await e.foreground('s1');
    await e.disconnect('s1');
    await e.dismiss('s1');
    await e.recordHistory('s1', 'x');
    await e.history('s1', 'q', { regex: true, limit: 5 });
    await e.sendGmcp('s1', 'Core.Hello', '{}');
    await e.tfKey('s1', '^[[A', 'ab', 1);
    await e.model();
    await e.activate('s1', { tree: 't1', node: 'b', event: 'click' });
    await e.setWorldPassword('w', 'pw');
    await e.notify('T', 'B', 's1');
    expect(calls).toEqual([
      ['Hello', []],
      ['Connect', [{ worldId: 'w' }]],
      ['Connect', [{ host: 'h', port: 4101, tls: false, name: 'x' }]],
      ['Input', ['s1', 'look']],
      ['Input', ['', '/js 1']],
      ['Resize', ['s1', 80, 24]],
      ['Scrollback', ['s1', 9, 50]],
      ['Scrollback', ['s1', 0, 5]],
      ['ConsoleLines', [3]],
      ['Ack', ['s1', 7]],
      ['Foreground', ['s1']],
      ['Disconnect', ['s1']],
      ['Dismiss', ['s1']],
      ['RecordHistory', ['s1', 'x']],
      ['History', ['s1', 'q', { regex: true, limit: 5 }]],
      ['SendGmcp', ['s1', 'Core.Hello', '{}']],
      ['TfKey', ['s1', '^[[A', 'ab', 1]],
      ['Model', []],
      ['Activate', ['s1', { tree: 't1', node: 'b', event: 'click' }]],
      ['SetWorldPassword', ['w', 'pw']],
      ['Notify', ['T', 'B', 's1']],
    ]);
  });

  it('turns Go nulls into lists and empty models', async () => {
    const nul = () => Promise.resolve(null);
    install({ ListWorlds: nul, ListSessions: nul, Scrollback: nul, ConsoleLines: nul, Model: nul, Hello: nul }, new Map());
    const e = new WailsEngine();
    expect(await e.listWorlds()).toEqual([]);
    expect(await e.listSessions()).toEqual([]);
    expect(await e.scrollback('s', { limit: 1 })).toEqual([]);
    expect(await e.consoleLines(0)).toEqual([]);
    expect(await e.model()).toEqual({ snapshot: { trees: [] }, layouts: [] });
    expect(await e.hello()).toEqual({ version: '', engine: '', sessions: [], foreground: '' });
  });

  it('rejects a missing binding and features the client does not have yet', async () => {
    install({}, new Map());
    const e = new WailsEngine();
    await expect(e.listWorlds()).rejects.toThrow(/ListWorlds/);
    await expect(e.listWorlds()).rejects.toThrow(NOT_YET);
    await expect(e.pairSquatter('h', 1, 'n', 'c')).rejects.toThrow(NOT_YET);
    await expect(e.loadLayout('x')).rejects.toThrow(NOT_YET);
    const ed = await e.editFetchObject('s', '#1');
    expect(ed).toMatchObject({ ok: false, code: 'error', error: NOT_YET, dbref: '#1', attrs: [] });
  });

  it('answers what the UI asks for at start-up without any binding', async () => {
    install({}, new Map());
    const e = new WailsEngine();
    expect(await e.cmcpState('s')).toBeNull();
    expect(await e.listSquatters()).toEqual([]);
    expect(await e.listLayouts()).toEqual([]);
    expect(await e.listThemes()).toEqual([]);
    expect(await e.soundMuteState('s')).toBe('');
    expect(await e.gfxSnapshot()).toEqual([]);
    expect((await e.diagInfo()).available).toBe(false);
  });

  it('routes "lines" batches: a world line to "line", a console line to "console", in order', () => {
    const handlers = new Map<string, ((...d: unknown[]) => void)[]>();
    install({}, handlers);
    const e = new WailsEngine();
    const worldSeen: string[] = [];
    const consoleSeen: string[] = [];
    e.on('line', (l) => worldSeen.push(`${l.session}:${l.spans[0].s}`));
    const offConsole = e.on('console', (l) => consoleSeen.push(l.spans[0].s));
    fire(handlers, 'lines', [line('w', 1, 'a'), line('', 1, 'boot'), line('w', 2, 'b')]);
    fire(handlers, 'lines', null);
    expect(worldSeen).toEqual(['w:a', 'w:b']);
    expect(consoleSeen).toEqual(['boot']);
    offConsole();
    fire(handlers, 'lines', [line('', 2, 'later')]);
    expect(consoleSeen).toEqual(['boot']);
  });

  it('delivers other events, the model stream included, under their own names', () => {
    const handlers = new Map<string, ((...d: unknown[]) => void)[]>();
    install({}, handlers);
    const e = new WailsEngine();
    const seen: unknown[] = [];
    for (const name of ['session', 'session-removed', 'foreground', 'model.update', 'model.layout'] as const) {
      e.on(name, (p) => seen.push([name, p]));
    }
    fire(handlers, 'session-removed', { id: 's2' });
    fire(handlers, 'model.update', { tree: 't', seq: 1, patches: [] });
    expect(seen).toEqual([
      ['session-removed', { id: 's2' }],
      ['model.update', { tree: 't', seq: 1, patches: [] }],
    ]);
  });
});
