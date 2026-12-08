// A widget fits the box it is given (popped out, floating, docked); art keeps its shape.
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GpNodeView, drawingAspect, type GpFrame, type GpNode } from '../packages/model-view/src/gplus';
import { keepAspect, lockWindow } from '../src/gplus/aspect';

const frame = (w: number, h: number): GpFrame => ({ viewBox: [0, 0, w, h], layers: [], hits: [] }) as unknown as GpFrame;
const frames = { round: frame(100, 100), strip: frame(200, 40) };
const drawing = (id: string, target: string): GpNode => ({ id, widget: 'drawing', drawing: { target } }) as unknown as GpNode;
const box = (widget: string, children: GpNode[], props = {}): GpNode => ({ id: `${widget}${children.length}`, widget, props, children }) as unknown as GpNode;
const label = (text: string): GpNode => ({ id: `l${text}`, widget: 'label', props: { text } }) as unknown as GpNode;

describe('a drawing in a widget', () => {
  it('is boxed so that it fits width and height, with or without a weight', () => {
    const node = box('vbox', [drawing('a', 'round'), box('hbox', [drawing('b', 'strip')], { size: '30' })]);
    const { container } = render(<GpNodeView node={node} frames={frames} activate={() => undefined} />);
    const arts = container.querySelectorAll<HTMLElement>('.gp-art.gp-in > .mw-canvas');
    expect(arts).toHaveLength(2);
    expect(arts[0]!.parentElement!.classList).not.toContain('gp-strip');
    expect(arts[1]!.parentElement!.classList).toContain('gp-strip');
    expect(arts[1]!.parentElement!.style.getPropertyValue('--gp-aspect')).toBe('5');
  });

  it('has a shape of its own only when the widget is that drawing and nothing else', () => {
    expect(drawingAspect(box('vbox', [drawing('a', 'round')]), frames)).toBe(1);
    expect(drawingAspect(box('vbox', [label(' '), box('vbox', [drawing('a', 'strip')])]), frames)).toBe(5);
    expect(drawingAspect(box('vbox', [label('SCOPE'), drawing('a', 'round')]), frames)).toBeUndefined();
    expect(drawingAspect(box('vbox', [drawing('a', 'round')], { title: 'Scope' }), frames)).toBeUndefined();
    expect(drawingAspect(box('vbox', [drawing('a', 'round'), drawing('b', 'round')]), frames)).toBeUndefined();
    expect(drawingAspect(drawing('a', 'none'), frames)).toBeUndefined();
  });
});

describe('keeping a frame or window the shape of its drawing', () => {
  const chrome = { w: 12, h: 28 };
  const least = { w: 200, h: 120 };
  it('follows the side the player moved more, the chrome added on', () => {
    expect(keepAspect(1, chrome, { w: 612, h: 400 }, { w: 412, h: 428 }, least)).toEqual({ w: 612, h: 628 });
    expect(keepAspect(1, chrome, { w: 412, h: 328 }, { w: 412, h: 428 }, least)).toEqual({ w: 312, h: 328 });
  });
  it('stays within the least and the most', () => {
    expect(keepAspect(1, chrome, { w: 50, h: 428 }, { w: 412, h: 428 }, least)).toEqual({ w: 200, h: 216 });
    expect(keepAspect(1, chrome, { w: 2000, h: 428 }, { w: 412, h: 428 }, least, { w: 1600, h: 900 })).toEqual({ w: 884, h: 900 });
  });
});

describe("a widget's own window", () => {
  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { runtime?: unknown }).runtime;
  });
  it('is put right after each resize has settled, and left alone while sizes keep coming', async () => {
    vi.useFakeTimers();
    const TITLE = 28; // the native title bar
    const size = (w: number, h: number): void => {
      Object.assign(window, { innerWidth: w, innerHeight: h });
      window.dispatchEvent(new Event('resize'));
    };
    const set = vi.fn((w: number, h: number) => size(w, h - TITLE));
    (window as unknown as { runtime: unknown }).runtime = {
      WindowSetSize: set,
      WindowGetSize: async () => ({ w: window.innerWidth, h: window.innerHeight + TITLE }),
    };
    const root = document.createElement('div');
    const art = root.appendChild(document.createElement('div'));
    art.className = 'gp-art gp-in';
    art.getBoundingClientRect = () => ({ width: window.innerWidth - 12, height: window.innerHeight - 28 }) as DOMRect;
    size(420, 448);
    const stop = lockWindow(root, 1);
    await vi.advanceTimersByTimeAsync(1000);
    expect([window.innerWidth, window.innerHeight]).toEqual([420, 436]);

    set.mockClear();
    for (const w of [500, 560, 612]) {
      size(w, 436);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(set).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect([window.innerWidth, window.innerHeight]).toEqual([612, 628]);

    // the same off-shape size twice is put right twice
    for (let i = 0; i < 2; i++) {
      size(612, 328);
      await vi.advanceTimersByTimeAsync(1000);
      expect([window.innerWidth, window.innerHeight]).toEqual([312, 328]);
      size(612, 628);
      await vi.advanceTimersByTimeAsync(1000);
    }
    stop();
  });
});
