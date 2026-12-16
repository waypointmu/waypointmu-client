// A phone or a tablet held upright in the browser: the plain input alone, the widgets button
// beside it, and no way to the Object Editor. The desktop and a wide browser window are unchanged.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { MockEngine } from '../src/api/mock';
import type { GpModel } from '../packages/model-view/src/gplus';
import { resetStores, useSessions, useSettings, useUi } from '../src/state/stores';
import { clearHistories } from '../src/state/history';
import { clearDrafts, saveDraft, loadDraft } from '../src/lib/drafts';
import { TOGGLE_EDITOR_EVENT } from '../src/lib/inputevents';
import { useGplus } from '../src/gplus/store';
import { NO_ROOM, openObjectEditor } from '../src/screens/objectEditor';
import { worldKey } from '../src/lib/worldkey';
import { setWidgetSpace } from '../src/widgets/owned';
import { stubLayout } from './helpers';

let restore: () => void;
let engine: MockEngine;
const desk = { w: window.innerWidth, h: window.innerHeight };
const size = (w: number, h: number): void => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
};
const web = (on: boolean): void => {
  (window as unknown as { WPMU_HOST?: object }).WPMU_HOST = on ? {} : undefined;
};

beforeEach(() => {
  restore = stubLayout();
  resetStores();
  useGplus.getState().reset();
  clearHistories();
  clearDrafts();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
  restore();
  web(false);
  setWidgetSpace(true);
  size(desk.w, desk.h);
});

async function boot(): Promise<void> {
  engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await screen.findByLabelText('Command input');
  act(() => useUi.getState().openDialog(null));
}
const fg = (): string => useSessions.getState().fg ?? '';
const model: GpModel = {
  rev: 1,
  presentation: 'widgets',
  place: { kind: 'room', id: '1' },
  textport: {},
  widgets: [{ id: 'health', package: 'p', name: 'Health', zone: 'right' }],
} as unknown as GpModel;

describe('a compact window in the browser', () => {
  beforeEach(() => {
    web(true);
    setWidgetSpace(false); // as the browser build does at this size
    size(390, 844);
  });

  it('has the plain input alone: no editor, no emoji picker', async () => {
    await boot();
    expect(screen.queryByRole('button', { name: 'Multi-line mode' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Emoji' })).toBeNull();
    act(() => void window.dispatchEvent(new Event(TOGGLE_EDITOR_EVENT)));
    act(() => void window.dispatchEvent(new Event('wpmu-emoji-pick')));
    expect(document.querySelector('.inputline.editor')).toBeNull();
    expect(document.querySelector('.emoji-picker')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open history' })).toBeInTheDocument();
  });

  it('shows a kept editor draft in the plain input, and keeps it an editor draft', async () => {
    await boot();
    const s = useSessions.getState().sessions[fg()]!;
    const other = useSessions.getState().order.find((id) => id !== fg())!;
    const home = fg();
    act(() => useSessions.getState().setFg(other));
    saveDraft(worldKey(s), { editor: true, text: 'one\ntwo' });
    act(() => useSessions.getState().setFg(home));
    await waitFor(() => expect(screen.getByLabelText('Command input')).toHaveValue('one\ntwo'));
    act(() => useSessions.getState().setFg(other));
    expect(loadDraft(worldKey(s))).toEqual({ editor: true, text: 'one\ntwo' });
  });

  it('shows and hides the widgets from beside the input', async () => {
    await boot();
    expect(screen.queryByRole('button', { name: 'Hide widgets' })).toBeNull();
    act(() => engine.gplusShow({ session: fg(), packages: ['p'], model }));
    const button = await screen.findByRole('button', { name: 'Hide widgets' });
    expect(button.closest('.inputline')).not.toBeNull();
    await waitFor(() => expect(document.querySelector('.gpc')).not.toBeNull());
    fireEvent.click(button);
    await waitFor(() => expect(document.querySelector('.gpc')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Show widgets' }));
    await waitFor(() => expect(document.querySelector('.gpc')).not.toBeNull());
  });

  it('raises the input under a finger, and a mere tap leaves it automatic', async () => {
    await boot();
    const grip = screen.getByRole('separator', { name: 'Resize command window' });
    const heights = (): number => Object.keys(useSettings.getState().settings.inputHeights ?? {}).length;
    fireEvent.touchStart(grip, { touches: [{ clientY: 700 }] });
    fireEvent.touchEnd(grip);
    expect(heights()).toBe(0);
    fireEvent.touchStart(grip, { touches: [{ clientY: 700 }] });
    fireEvent.touchMove(grip, { touches: [{ clientY: 500 }] });
    fireEvent.touchEnd(grip);
    expect(Object.values(useSettings.getState().settings.inputHeights!)[0]).toBeGreaterThanOrEqual(200);
  });

  it('offers no Object Editor', async () => {
    await boot();
    const before = useUi.getState().view;
    act(() => openObjectEditor());
    expect(useUi.getState().toasts.map((t) => t.text)).toContain(NO_ROOM);
    expect(useUi.getState().view).toBe(before);
  });
});

describe.each([
  ['a wide browser window', true, 1440, 900],
  ['the desktop app, however small', false, 390, 844],
])('%s', (_name, hosted, w, h) => {
  it('keeps the editor and the emoji picker, with no widgets button beside the input', async () => {
    web(hosted);
    size(w, h);
    await boot();
    act(() => engine.gplusShow({ session: fg(), packages: ['p'], model }));
    expect(screen.getByRole('button', { name: 'Multi-line mode' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Emoji' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide widgets' })).toBeNull();
    expect(document.querySelector('.inputdock.compact')).toBeNull();
  });
});
