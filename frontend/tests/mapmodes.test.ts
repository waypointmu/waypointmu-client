import { describe, expect, it } from 'vitest';
import { buildScene } from '../packages/model-view/src/widgets/mapscene';
import {
  deriveFloor,
  edgesIn,
  materialAt,
  materialFor,
  reach,
  CLOSED,
  LOCKED,
  OPEN,
  WALL,
} from '../packages/model-view/src/widgets/mapcells';
import { parseManifest } from '../packages/model-view/src/widgets/mappack';
import { arrange, ambientAt } from '../packages/model-view/src/widgets/mappaint';

const grid = (rooms: object[], links: object[]) => deriveFloor(buildScene(rooms, links, [], []), 0);
const two = (link: object | null, a = {}, b = {}) =>
  grid(
    [
      { id: 'a', x: 0, y: 0, terrain: 'grass', ...a },
      { id: 'b', x: 1, y: 0, terrain: 'water', ...b },
    ],
    link ? [{ id: 'ab', from: 'a', to: 'b', ...link }] : [],
  );

describe('mapview walls', () => {
  it('draws a wall where there is no exit, also between rooms that touch', () => {
    const g = two(null);
    expect(g.byId.get('a')!.sides).toEqual([WALL, WALL, WALL, WALL]);
    const edges = edgesIn(g, 0, 0, 1, 0);
    expect(edges).toHaveLength(7);
    expect(edges.every((e) => e.state === WALL)).toBe(true);
  });

  it('opens both sides of a link, once', () => {
    const g = two({});
    expect(g.byId.get('a')!.sides[1]).toBe(OPEN);
    expect(g.byId.get('b')!.sides[3]).toBe(OPEN);
    expect(edgesIn(g, 0, 0, 1, 0)).toHaveLength(6);
  });

  it('keeps the more shut of what the two rooms say', () => {
    const g = two({ door: 'closed' }, {}, { exits: { w: 'locked' } });
    expect(g.byId.get('a')!.sides[1]).toBe(LOCKED);
    expect(g.byId.get('b')!.sides[3]).toBe(LOCKED);
    expect(two({ door: 'closed' }).byId.get('b')!.sides[3]).toBe(CLOSED);
  });

  it('takes an exit to a room not mapped yet from the room', () => {
    const g = two(null, { exits: { north: 'open' } });
    expect(g.byId.get('a')!.sides).toEqual([OPEN, WALL, WALL, WALL]);
  });

  it('keeps a diagonal or stretched exit as a join', () => {
    const g = grid([{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 1, y: 1 }], [{ id: 'l', from: 'a', to: 'b' }]);
    expect(g.joins).toEqual([{ x1: 0, y1: 0, x2: 1, y2: 1 }]);
  });

  it('reads the sides a package derived itself', () => {
    // n wall, e open, s closed, w locked
    const g = two({}, { sides: (1 << 2) | (2 << 4) | (3 << 6), material: 'sand' });
    expect(g.byId.get('a')!.sides).toEqual([WALL, OPEN, CLOSED, LOCKED]);
    expect(g.byId.get('a')!.mat).toBe('sand');
  });

  it('sees through open ways and not through shut doors', () => {
    const rooms = [0, 1, 2, 3].map((x) => ({ id: `${x}`, x, y: 0 }));
    const g = grid(rooms, [
      { id: 'a', from: '0', to: '1' },
      { id: 'b', from: '1', to: '2', door: 'closed' },
      { id: 'c', from: '2', to: '3' },
    ]);
    expect([...reach(g, '0', 5)].map((c) => c.room.id).sort()).toEqual(['0', '1']);
    expect([...reach(g, '3', 0)].map((c) => c.room.id)).toEqual(['3']);
  });
});

describe('mapview materials', () => {
  it.each([
    ['', 'floor'],
    ['indoors', 'floor'],
    ['Deep Forest', 'forest'],
    ['Seaside Cliffs', 'rock'],
    ['City Sewers', 'sewer'],
    ['Frozen Lake', 'water'],
    ['frozen', 'snow'],
    ['SECT_CITY', 'street'],
    ['SECT_WATER_NOSWIM', 'water'],
    ['ocean', 'deep'],
    ['dunes', 'sand'],
    ['lava', 'lava'],
    ['crypt', 'catacomb'],
    ['4', 'floor'],
  ])('%s is %s', (name, want) => expect(materialFor(name)).toBe(want));

  it('takes a pack’s own name first', () => {
    expect(materialFor('Gloom', { gloom: 'cave' })).toBe('cave');
    expect(materialFor('Gloom', { gloom: 'nonsense' })).toBe('floor');
  });
});

describe('mapview auto-tiling', () => {
  const S = 32;
  const spread = (g: ReturnType<typeof two>, x0: number) => {
    const seen = new Set<string | null>();
    for (let y = 0; y < S; y++) for (let x = x0; x < x0 + S; x++) seen.add(materialAt(g, x, y, S));
    return [...seen].sort();
  };

  it('blends ground into ground through an open side', () => {
    const rooms: object[] = [];
    const links: object[] = [];
    for (let y = 0; y < 8; y++) {
      rooms.push({ id: `a${y}`, x: 0, y, terrain: 'grass' }, { id: `b${y}`, x: 1, y, terrain: 'water' });
      links.push({ id: `l${y}`, from: `a${y}`, to: `b${y}` });
    }
    const g = grid(rooms, links);
    const counts = [0, 0];
    for (let y = 0; y < 8 * S; y++)
      for (let x = 0; x < 2 * S; x++) {
        const m = materialAt(g, x, y, S);
        if (x < S && m === 'water') counts[0]++;
        if (x >= S && m === 'grass') counts[1]++;
      }
    expect(counts[0]).toBeGreaterThan(0);
    expect(counts[1]).toBeGreaterThan(0);
  });

  it('never blends through a wall or a door', () => {
    for (const g of [two(null), two({ door: 'closed' }), two({ door: 'door' })]) {
      expect(spread(g, 0)).toEqual(['grass']);
      expect(spread(g, S)).toEqual(['water']);
    }
  });

  it('keeps the edges of indoor floors', () => {
    const g = two({}, { terrain: 'inside' });
    expect(spread(g, 0)).toEqual(['floor']);
    expect(spread(g, S)).toEqual(['water']);
  });

  it('is nothing outside the rooms, and the same every time', () => {
    const g = two({});
    expect(materialAt(g, -1, 4, S)).toBeNull();
    for (let x = 20; x < 44; x++) expect(materialAt(g, x, 11, S)).toBe(materialAt(g, x, 11, S));
  });
});

describe('tile pack manifests', () => {
  it('reads files, regions and atlas cells', () => {
    const m = parseManifest({
      format: 1,
      name: 'Moss',
      atlas: 'sheet.png',
      grid: { w: 32, h: 32 },
      terrain: { grass: [2, 1], water: 'w/water.webp', sand: { x: 4, y: 8, w: 16, h: 16 } },
      aliases: { Bramble: 'forest', odd: 'nowhere' },
      sprites: { you: 'me.png' },
    })!;
    expect(m.terrain.grass).toEqual({ file: 'sheet.png', x: 64, y: 32, w: 32, h: 32 });
    expect(m.terrain.water).toEqual({ file: 'w/water.webp' });
    expect(m.terrain.sand).toEqual({ file: 'sheet.png', x: 4, y: 8, w: 16, h: 16 });
    expect(m.aliases).toEqual({ bramble: 'forest' });
    expect(m.sprites.you).toEqual({ file: 'me.png' });
  });

  it('leaves out what points outside the pack or is no picture', () => {
    const m = parseManifest({
      format: 1,
      terrain: { grass: '../up.png', water: '/abs.png', sand: 'http://x/y.png', rock: 'run.js', cave: [0, 0], nothing: 'a.png' },
    })!;
    expect(m.terrain).toEqual({});
  });

  it('refuses another format', () => {
    expect(parseManifest({ format: 2 })).toBeNull();
    expect(parseManifest(null)).toBeNull();
  });
});

describe('mapview figures', () => {
  const fig = (id: string, kind: string) => ({
    m: { id, kind, room: { id: 'r' } } as never,
    x: 0,
    y: 0,
    moving: false,
  });

  it('shows five to a room, the player first', () => {
    const r = arrange(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => fig(id, 'npc')).concat(fig('z', 'you')));
    expect(r.shown).toHaveLength(5);
    expect(r.shown[0].m.id).toBe('z');
    expect(r.more.get('r')).toBe(2);
  });

  it('is darker at night than at noon', () => {
    const sum = (c: number[]) => c[0] + c[1] + c[2];
    expect(sum(ambientAt(2))).toBeLessThan(sum(ambientAt(12)) * 0.6);
  });
});

describe('mapview ways between rooms that are apart', () => {
  const at = (x: number, y: number, link: object) =>
    grid(
      [
        { id: 'a', x: 0, y: 0 },
        { id: 'b', x, y },
      ],
      [{ id: 'ab', from: 'a', to: 'b', ...link }],
    );
  it('is a corridor when there are cells between them', () => {
    for (const [x, y] of [[0, 6], [-3, 0], [3, 3], [4, 1]]) {
      const g = at(x, y, {});
      expect(g.corridors).toEqual([{ x1: 0, y1: 0, x2: x, y2: y }]);
      expect(g.joins).toEqual([]);
    }
  });
  it('stays a join at a corner and an opening at a side', () => {
    expect(at(1, 1, {}).joins).toHaveLength(1);
    expect(at(1, 1, {}).corridors).toEqual([]);
    expect(at(1, 0, {}).byId.get('a')!.sides[1]).toBe(OPEN);
  });
  it('is only a labelled way when the link is named, and opens no wall', () => {
    const near = at(1, 0, { named: true, label: 'TF' });
    expect(near.named).toEqual([{ x1: 0, y1: 0, x2: 1, y2: 0, label: 'TF' }]);
    expect(near.byId.get('a')!.sides).toEqual([WALL, WALL, WALL, WALL]);
    expect(at(2, 5, { named: true, label: 'sickbay door' }).corridors).toEqual([]);
  });
});
