import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionInfo } from '../src/api/types';
import { BusyAnnouncer, BusyLine } from '../src/components/busy/BusyIndicator';
import { BUSY_DELAY_MS, BUSY_FRAME_MS, applyBusy, followConnecting, resetBusy } from '../src/state/busy';
import { useSessions } from '../src/state/stores';

const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));
const send = (e: Parameters<typeof applyBusy>[0]): void => act(() => applyBusy(e));
const line = (): HTMLElement | null => screen.queryByTestId('busy-line');
const said = (): string | null => screen.getByTestId('busy-announcer').textContent;
const show = () =>
  render(
    <>
      <BusyLine />
      <BusyAnnouncer />
    </>,
  );

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(resetBusy);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('busy indicator', () => {
  const label = 'Loading Typhon packages…';

  it('appears after the delay, spins in place, counts and disappears', () => {
    show();
    send({ phase: 'begin', id: 'p', label, count: 3 });
    pass(BUSY_DELAY_MS - 1);
    expect(line()).toBeNull();
    pass(1);
    expect(line()).toHaveTextContent(label);
    expect(line()).not.toHaveTextContent('of 3');
    expect(line()).toHaveAttribute('aria-hidden', 'true');
    const first = line()!.textContent;
    pass(BUSY_FRAME_MS);
    expect(line()!.textContent).not.toBe(first);
    send({ phase: 'update', id: 'p', n: 2 });
    expect(line()).toHaveTextContent(`${label} 2 of 3`);
    expect(said()).toBe(label); // the count and the frames are not announced
    send({ phase: 'update', id: 'p', label: 'Starting packages…' });
    expect(said()).toBe('Starting packages…');
    send({ phase: 'end', id: 'p' });
    expect(line()).toBeNull();
    expect(said()).toBe('');
  });

  it('never shows work that ends before the delay', () => {
    show();
    send({ phase: 'begin', id: 'p', label });
    pass(200);
    send({ phase: 'end', id: 'p' });
    pass(2000);
    expect(line()).toBeNull();
  });

  it('shows the newest task and falls back to the older one', () => {
    show();
    send({ phase: 'begin', id: 'a', label: 'A…' });
    send({ phase: 'begin', id: 'b', label: 'B…' });
    pass(BUSY_DELAY_MS);
    expect(line()).toHaveTextContent('B…');
    send({ phase: 'end', id: 'b' });
    expect(line()).toHaveTextContent('A…');
  });

  it('is still text under prefers-reduced-motion', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }));
    show();
    send({ phase: 'begin', id: 'p', label });
    pass(BUSY_DELAY_MS);
    expect(line()!.textContent).toBe(label);
    pass(BUSY_FRAME_MS * 3);
    expect(line()!.textContent).toBe(label);
  });

  it('follows sessions that are connecting', () => {
    const info = { id: 's1', name: 'Typhon', state: 'connecting' } as SessionInfo;
    const off = followConnecting();
    show();
    act(() => useSessions.getState().upsert(info));
    pass(BUSY_DELAY_MS);
    expect(line()).toHaveTextContent('Connecting to Typhon…');
    act(() => useSessions.getState().upsert({ ...info, state: 'connected' }));
    expect(line()).toBeNull();
    act(off);
    act(() => useSessions.getState().remove('s1'));
  });
});
