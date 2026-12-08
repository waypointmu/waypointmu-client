// 3D ships (experimental): the engine names a picture; the widget fetches it, keeps the old one
// until the new one is there, and never fetches for a move or a pan.
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelHostProvider, NodeView, type ModelHost, type Node } from '../packages/model-view/src';
import { bucket, nextHeading } from '../packages/model-view/src/widgets/mud3d';

afterEach(cleanup);

const key = '0123456789abcdef0123456789abcdef';
const picture = (az: number) => `${key}?az=${az}&el=28&lod=3`;
const host: ModelHost = { modelPicture: (_s, p) => `mud3d/${p}` };

const ship = (az: number | undefined, id = 'a'): Node => ({
  id,
  widget: 'mud3d',
  props: { alt: 'A raider', pixels: 320, ...(az === undefined ? {} : { picture: picture(az) }) },
  layout: { anchor: id },
});

const tree = (node: Node, h: ModelHost = host) => (
  <ModelHostProvider host={h}>
    <NodeView tree="t" window="w" session="s" activate={vi.fn()} node={node} />
  </ModelHostProvider>
);

const imgs = (c: HTMLElement) => [...c.querySelectorAll('img')];
const arrive = (c: HTMLElement) => {
  const waiting = imgs(c).find((i) => i.style.visibility === 'hidden');
  expect(waiting).toBeDefined();
  fireEvent.load(waiting as HTMLImageElement);
};
const seen = (c: HTMLElement) =>
  imgs(c)
    .filter((i) => i.style.visibility !== 'hidden')
    .map((i) => i.getAttribute('src'));

describe('mud3d', () => {
  it('shows a rough look first, then keeps each picture until the next has arrived', () => {
    const r = render(tree(ship(30)));
    const c = r.container;
    expect(c.textContent).toBe('A raider');
    arrive(c);
    expect(seen(c)).toEqual([`mud3d/${picture(30)}&w=320&draft=1`]);
    arrive(c);
    expect(seen(c)).toEqual([`mud3d/${picture(30)}&w=320`]);
    expect(imgs(c)).toHaveLength(1);

    r.rerender(tree(ship(35)));
    expect(seen(c)).toEqual([`mud3d/${picture(30)}&w=320`]);
    // turned again before it came: that one is finished first, then only the newest is asked for
    r.rerender(tree(ship(40)));
    r.rerender(tree(ship(45)));
    expect(imgs(c)).toHaveLength(2);
    arrive(c);
    expect(seen(c)).toEqual([`mud3d/${picture(35)}&w=320&next=40`]);
    arrive(c);
    expect(seen(c)[0]).toContain(`${picture(45)}&w=320&next=55`);
    expect(imgs(c)).toHaveLength(1);

    const was = imgs(c)[0];
    r.rerender(tree(ship(45)));
    expect(imgs(c)).toEqual([was]);
    r.rerender(tree(ship(undefined)));
    expect(imgs(c)).toHaveLength(0);
    expect(c.textContent).toBe('A raider');
  });

  it('shows the alternative text when there is nowhere to fetch from, or the fetch fails', () => {
    const none = render(tree(ship(30), {}));
    expect(imgs(none.container)).toHaveLength(0);
    expect(none.getByRole('img', { name: 'A raider' })).toBeDefined();
    cleanup();
    const bad = render(tree(ship(30)));
    fireEvent.error(imgs(bad.container)[0] as HTMLImageElement);
    expect(imgs(bad.container)).toHaveLength(0);
    expect(bad.container.textContent).toBe('A raider');
    cleanup();
    const odd = render(tree({ id: 'x', widget: 'mud3d', props: { picture: 'https://example.com/x.png', alt: 'no' } }));
    expect(imgs(odd.container)).toHaveLength(0);
  });

  it('is placed on a stage by boxes, cut off at its edge, restacked without fetching', () => {
    const stage = (boxes: Record<string, number[]>): Node => ({
      id: 's',
      widget: 'canvas',
      props: { viewBox: [0, 0, 1000, 750], boxes },
      children: [ship(30, 'a'), ship(60, 'b'), ship(90, 'c')],
    });
    const r = render(tree(stage({ a: [0, 0, 200, 150, 2], b: [50, 20, 200, 150, 1] })));
    const canvas = r.container.querySelector('.mw-canvas') as HTMLElement;
    expect(canvas.style.overflow).toBe('hidden');
    const anchors = () => [...r.container.querySelectorAll<HTMLElement>('.mw-anchor')];
    // the third has no box yet: it is not laid out in the flow
    expect(anchors().map((a) => [a.style.left, a.style.zIndex])).toEqual([
      ['0%', '1002'],
      ['5%', '1001'],
    ]);
    expect(r.container.querySelector('[data-node="c"]')).toBeNull();
    const before = imgs(r.container);
    r.rerender(tree(stage({ a: [100, 0, 200, 150, 0], b: [50, 20, 200, 150, 5] })));
    expect(anchors().map((a) => [a.style.left, a.style.zIndex])).toEqual([
      ['10%', '1000'],
      ['5%', '1005'],
    ]);
    expect(imgs(r.container)).toEqual(before);
  });

  it('picks widths and the next heading', () => {
    expect([bucket(1), bucket(96), bucket(100), bucket(120), bucket(640), bucket(5000)]).toEqual([48, 96, 96, 128, 640, 1280]);
    expect(nextHeading(picture(350), picture(358))).toBe(6);
    expect(nextHeading(picture(10), picture(5))).toBe(0);
    expect(nextHeading(picture(10), picture(100))).toBeUndefined();
    expect(nextHeading('', picture(10))).toBeUndefined();
    expect(nextHeading(picture(10), `${picture(12)}&p=karath`)).toBeUndefined();
  });
});
