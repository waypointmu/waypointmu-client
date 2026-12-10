// A package-drawn widget may hold children anchored to its art's layers (SPEC.3 3.2.21): they are
// placed over those layers, and a child anchored to none is not drawn over the picture.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GpNodeView, type GpNode } from '../packages/model-view/src/gplus';

afterEach(cleanup);

const node: GpNode = {
  id: 'main/room',
  widget: 'drawing',
  drawing: { package: 'a/base', art: 'art/room.mudart', target: 'main/room', state: {} },
  children: [{ id: 'main/over', widget: 'label', anchor: 'viewport', props: { text: 'LIVE' } }],
} as unknown as GpNode;

const frames = {
  'main/room': { viewBox: [0, 0, 640, 900], layers: [], hits: [], boxes: { viewport: [64, 90, 512, 270] }, fonts: [] },
};

describe('children of a drawing', () => {
  it("sit over the drawing's layer", () => {
    const r = render(<GpNodeView node={node} frames={frames as never} activate={() => {}} />);
    const at = r.container.querySelector('.mw-anchor') as HTMLElement;
    expect(at.textContent).toBe('LIVE');
    expect(at.style.left).toBe('10%');
    expect(at.style.top).toBe('10%');
    expect(at.style.width).toBe('80%');
    expect(at.style.height).toBe('30%');
  });
});
