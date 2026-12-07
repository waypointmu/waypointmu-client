// GMCP+ screens: the conversion to the renderer, the geometry rules, and the window around the
// player's text.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { convert, newIndex, toEvent, type GpModel, type GpNode } from '../packages/model-view/src/gplus';
import { MockEngine } from '../src/api/mock';
import type { GplusView } from '../src/api/gplus';
import type { Settings } from '../src/api/types';
import { GplusFrame } from '../src/gplus/GplusFrame';
import { dockSize, groups, indexAt, playerPlaces, snap, textPlacement, zoneAt } from '../src/gplus/geometry';
import { followGplus, useGplus } from '../src/gplus/store';
import { useUi } from '../src/state/stores';

const node = (n: Partial<GpNode>): GpNode => ({ id: 'main/x', widget: 'label', ...n });

describe('GMCP+ nodes for the renderer', () => {
  it('maps the core widgets and keeps row keys for events', () => {
    const ix = newIndex();
    const ctx = { frames: {}, scale: 1 };
    const out = convert(
      node({
        id: 'main/t',
        widget: 'table',
        events: ['select'],
        props: { rows: { '10': { name: 'b' }, '9': { name: 'a' } }, selectable: true },
      }),
      ctx,
      ix,
    );
    const rows = out.props!.rows as object[];
    expect(rows.map((r) => (r as { name: string }).name)).toEqual(['a', 'b']);
    expect(toEvent('main/t', 'select', rows[1], ix)).toMatchObject({ target: 'main/t', event: 'select', key: '10' });
    expect(convert(node({ widget: 'bar', props: { value: 4, max: 10, label: 'HP' } }), ctx, newIndex()).widget).toBe('gauge');
    expect(convert(node({ widget: 'hbox', children: [] }), ctx, newIndex()).widget).toBe('row');
  });

  it('offers nothing a disabled or unavailable control does', () => {
    const ix = newIndex();
    const out = convert(node({ id: 'b', widget: 'button', events: ['click'], disabled: true, props: { text: 'Fire' } }), { frames: {}, scale: 1 }, ix);
    expect(out.props!.enabled).toBe(false);
    expect(toEvent('b', 'click', undefined, ix)).toBeUndefined();
    expect(toEvent('b', 'drag', undefined, ix)).toBeUndefined();
  });

  it('drops the click areas the game does not serve', () => {
    const ix = newIndex();
    const frame = { viewBox: [0, 0, 10, 10], layers: [], boxes: {}, hits: [{ ref: 'a' }, { ref: 'b' }] };
    const out = convert(
      node({ id: 'd', widget: 'drawing', drawing: { package: 'p', art: 'x', target: 'd', hits: [{ ref: 'b', value: 'b', unavailable: 'no' }] } }),
      { frames: { d: frame }, scale: 1 },
      ix,
    );
    expect(out.props!.hits).toEqual([{ ref: 'a' }]);
    expect(toEvent('d', 'hit', { ref: 'a', key: 'k', x: 1, y: 2 }, ix)).toEqual({ target: 'd', event: 'click', ref: 'a', key: 'k', x: 1, y: 2 });
  });
});

describe('where things go', () => {
  const s = {} as Settings;
  it('places the text as SPEC.3 3.2.13 says', () => {
    expect(textPlacement(s, 1200, 8)).toMatchObject({ side: 'left', share: 0.5, maxCols: 80 });
    expect(textPlacement(s, 800, 8)).toMatchObject({ side: 'stacked', share: 0.35 });
    expect(textPlacement({ ...s, gplusTextSide: 'right', gplusTextSize: 'large' }, 800, 8, 'left')).toMatchObject({ side: 'right', share: 0.62 });
    expect(playerPlaces(s)).toBe(false);
    expect(playerPlaces({ ...s, gplusTextSize: 'compact' })).toBe(true);
  });
  it('snaps to 8 pixels, docks near an edge and groups tabs', () => {
    expect(snap(41)).toBe(40);
    const area = { x: 0, y: 0, w: 1000, h: 600 };
    expect(zoneAt(area, 10, 300)).toBe('left');
    expect(zoneAt(area, 990, 300)).toBe('right');
    expect(zoneAt(area, 500, 590)).toBe('bottom');
    expect(zoneAt(area, 500, 300)).toBe('float');
    expect(indexAt([10, 30], 20)).toBe(1);
    const w = (id: string, extra = {}) => ({ id, zone: 'left' as const, ...extra }) as never;
    const g = groups([w('a', { tab: 't' }), w('b'), w('c', { tab: 't' }), w('d', { window: true })], 'left');
    expect(g.map((x) => x.map((y) => y.id))).toEqual([['a', 'c'], ['b']]);
    expect(dockSize(g, 'left', 1000)).toBe(264);
    expect(dockSize([[w('a', { w: 900 })]], 'left', 1000)).toBe(320);
  });
});

const model = (extra: Partial<GpModel> = {}): GpModel => ({
  rev: 1,
  places: [],
  place: { kind: 'room', id: 'bar', label: 'The bar' },
  presentation: 'widgets',
  chosen: 'widgets',
  available: ['widgets', 'text'],
  textport: { supplied: true },
  widgets: [
    {
      id: 'health',
      package: 'p',
      name: 'Health',
      zone: 'left',
      style: 'plain',
      styles: [{ id: 'plain', name: 'Plain' }],
      titlebar: true,
      content: { id: 'w:health/go', widget: 'button', events: ['click'], props: { text: 'Heal' } },
    },
  ],
  notices: [{ id: 'log', name: 'Ship log', package: 'p' }],
  ...extra,
});

let mounts = 0;
function Text() {
  useEffect(() => {
    mounts++;
  }, []);
  return <textarea aria-label="input line" />;
}

describe('the window around the text', () => {
  let engine: MockEngine;
  let off: () => void;
  beforeEach(() => {
    mounts = 0;
    useGplus.getState().reset();
    engine = new MockEngine();
    useUi.setState({ engine });
    off = followGplus(engine);
  });
  afterEach(() => {
    cleanup();
    off();
  });
  const show = (v: Partial<GplusView>) => act(() => engine.gplusShow({ session: 's1', packages: ['p'], ...v }));

  it('adds screens around the same text element, and takes them away again', () => {
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    expect(screen.queryByRole('toolbar', { name: 'Layout controls' })).toBeNull();
    const input = screen.getByLabelText('input line');
    show({ model: model() });
    expect(screen.getByRole('region', { name: 'Health' })).toBeInTheDocument();
    expect(screen.getByLabelText('input line')).toBe(input);
    show({ model: undefined });
    expect(screen.queryByRole('region', { name: 'Health' })).toBeNull();
    expect(screen.getByLabelText('input line')).toBe(input);
    expect(mounts).toBe(1);
  });

  it('reports clicks, offers and the keys, and never arranges by itself', () => {
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    show({ model: model() });
    show({ model: model({ rev: 2 }) });
    expect(engine.gplusCalls).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Heal' }));
    expect(engine.gplusCalls.pop()).toEqual(['activate', 's1', { target: 'w:health/go', event: 'click' }]);
    expect(screen.getByRole('img', { name: '1 new widget' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Never' }));
    expect(engine.gplusCalls.pop()).toEqual(['arrange', 's1', { op: 'never', id: 'log', on: true }]);
    fireEvent.keyDown(window, { key: 'F4' });
    expect(screen.queryByRole('region', { name: 'Health' })).toBeNull();
    expect(screen.getByLabelText('input line')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'F4' });
    fireEvent.keyDown(window, { key: 'F3' });
    expect(screen.getByRole('button', { name: /LOG/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it("changes a widget from its menu and the Layout button's list", async () => {
    engine.gplusWidgets = [{ id: 'log', package: 'p', name: 'Ship log', zone: 'right', styles: [], style: '', chosen: false }];
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    show({ model: model() });
    fireEvent.click(screen.getByRole('button', { name: 'Health options' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Dock bottom' }));
    expect(engine.gplusCalls.pop()).toMatchObject(['arrange', 's1', { op: 'move', id: 'health', zone: 'bottom' }]);
    fireEvent.click(screen.getByRole('button', { name: /^Layout/ }));
    const panel = screen.getByRole('dialog', { name: 'Layout' });
    const box = await within(panel).findByRole('checkbox', { name: 'Ship log' });
    fireEvent.click(box);
    expect(engine.gplusCalls).toContainEqual(['arrange', 's1', { op: 'choose', id: 'log' }]);
    fireEvent.click(within(panel).getByRole('radio', { name: 'Text only' }));
    expect(engine.gplusCalls).toContainEqual(['arrange', 's1', { op: 'view', value: 'text' }]);
  });

  it('asks for the whole view when a picture is missing', async () => {
    const asked = vi.spyOn(engine, 'gplusState');
    show({ model: model(), frames: { d: 'gone' } });
    expect(asked).toHaveBeenCalledWith('s1');
  });
});
