import { describe, expect, it } from 'vitest';
import { applyUpdate } from '../packages/model-view/src/apply';
import type { TreeSnapshot } from '../packages/model-view/src/types';
import { buildScene, fit, hitTest, visible } from '../packages/model-view/src/widgets/mapscene';

const rooms = [
  { id: 'a', x: 0, y: 0 },
  { id: 'b', x: 1, y: 0 },
  { id: 'far', x: 400, y: 400 },
  { id: 'up', x: 0, y: 0, z: 1 },
];
const links = [
  { id: 'ab', from: 'a', to: 'b' },
  { id: 'aup', from: 'a', to: 'up' },
  { id: 'long', from: 'a', to: 'far' },
];

describe('mapview scene', () => {
  const s = buildScene(rooms, links, [{ id: 'you', room: 'b' }], []);

  it('culls by viewport and floor', () => {
    const v = visible(s, 0, -2, -2, 3, 3);
    expect(v.rooms.map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(v.links.map((l) => l.id).sort()).toEqual(['ab', 'long']);
    expect(visible(s, 1, -2, -2, 3, 3).rooms.map((r) => r.id)).toEqual(['up']);
    expect(visible(s, 7, -2, -2, 3, 3).rooms).toEqual([]);
  });

  it('hits rooms and the marker over one', () => {
    expect(hitTest(s, 0, 0.2, 0.1)).toEqual({ kind: 'room', id: 'a', room: 'a' });
    expect(hitTest(s, 0, 1, 0)).toEqual({ kind: 'marker', id: 'you', room: 'b' });
    expect(hitTest(s, 0, 0.5, 0.5)).toBeNull();
    expect(hitTest(s, 1, 0, 0)?.id).toBe('up');
  });

  it('fits a floor', () => {
    const c = fit(s, 1, 800, 600, 40);
    expect(c).toMatchObject({ x: 0, y: 0, z: 1 });
  });
});

describe('merge_prop', () => {
  it('sets and removes by id, in place', () => {
    const trees: TreeSnapshot[] = [
      {
        id: 't',
        owner: '',
        session: '',
        surface: { kind: 'window' },
        seq: 1,
        root: { id: 'm', widget: 'mapview', props: { rooms: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] } },
      },
    ];
    const out = applyUpdate(trees, {
      tree: 't',
      seq: 2,
      patches: [
        {
          op: 'merge_prop',
          tree: 't',
          node: 'm',
          prop: 'rooms',
          value: { remove: ['a'], set: [{ id: 'c', x: 9 }, { id: 'd' }] },
        },
      ],
    });
    expect(out[0].root?.props?.rooms).toEqual([{ id: 'b' }, { id: 'c', x: 9 }, { id: 'd' }]);
    expect(trees[0].root?.props?.rooms).toHaveLength(3);
  });
});
