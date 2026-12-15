// The Worlds screen on a phone or a tablet in the browser: cards, a sheet for one world, a long-press
// menu, folding groups, Quick connect behind a row. A wide window keeps its two columns.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorldManager } from '../src/components/dialogs/WorldManager';
import { MockEngine } from '../src/api/mock';
import type { WorldConfig } from '../src/api/types';
import { useSessions, useUi } from '../src/state/stores';

const w = (id: string, name: string, extra: Partial<WorldConfig> = {}): WorldConfig => ({
  id,
  name,
  host: `${id}.example`,
  port: 4201,
  tls: false,
  tlsVerify: 'strict',
  encoding: 'utf-8',
  via: 'direct',
  login: { template: 'connect {name} {password}', charName: 'Bob', hasPassword: true },
  ...extra,
});

const desk = { w: window.innerWidth, h: window.innerHeight };
const size = (width: number, height: number): void => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
};
const web = (on: boolean): void => {
  (window as unknown as { WPMU_HOST?: object }).WPMU_HOST = on ? {} : undefined;
};
const PHONE: [number, number] = [390, 844];

function setup(worlds: WorldConfig[]): { engine: MockEngine; saved: WorldConfig[]; deleted: string[] } {
  const engine = new MockEngine();
  const store = [...worlds];
  const saved: WorldConfig[] = [];
  const deleted: string[] = [];
  engine.saveWorld = async (x: WorldConfig) => {
    const s = { ...x, id: x.id || `new-${store.length}` };
    saved.push(s);
    const i = store.findIndex((y) => y.id === s.id);
    if (i >= 0) store[i] = s;
    else store.push(s);
    return s;
  };
  engine.listWorlds = async () => [...store];
  engine.deleteWorld = async (id: string) => {
    deleted.push(id);
    const i = store.findIndex((y) => y.id === id);
    if (i >= 0) store.splice(i, 1);
  };
  useUi.setState({ engine, worlds, squatters: [], editWorldId: null });
  useSessions.setState({ sessions: {}, fg: null });
  return { engine, saved, deleted };
}

const WORLDS = [
  w('a', 'Typhon', { gameType: 'cobramush' }),
  w('b', 'Cave', { group: 'Roleplay' }),
  w('c', 'Elsewhere', { group: 'Roleplay' }),
];

beforeEach(() => {
  web(true);
  size(...PHONE);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  web(false);
  size(desk.w, desk.h);
});

describe('worlds on a phone', () => {
  it('shows a header, a Quick connect row, a search field and one card per world', () => {
    setup(WORLDS);
    render(<WorldManager />);
    expect(screen.getByRole('dialog', { name: 'Worlds' })).toHaveClass('wm-compact');
    expect(screen.getByRole('button', { name: /Connect to a host/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByLabelText('Search worlds')).toBeInTheDocument();
    // no host/port fields until the row is tapped
    expect(screen.queryByLabelText('Quick connect host')).toBeNull();
    const list = screen.getByRole('navigation', { name: 'World list' });
    expect(within(list).getAllByRole('button', { name: /^Connect Typhon|^Connect Cave|^Connect Elsewhere/ })).toHaveLength(3);
    expect(within(list).getByText('a.example:4201')).toBeInTheDocument();
    expect(within(list).getByText('CobraMUSH')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add world' })).toBeInTheDocument();
    // none of the wide layout
    expect(screen.queryByText('+ Add world')).toBeNull();
    expect(screen.queryByText(/relay$/)).toBeNull();
  });

  it('expands Quick connect on a tap and connects from it', async () => {
    const { engine } = setup(WORLDS);
    const connect = vi.spyOn(engine, 'connect');
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /Connect to a host/ }));
    await userEvent.type(screen.getByLabelText('Quick connect host'), 'play.example');
    await userEvent.type(screen.getByLabelText('Quick connect port'), '4000');
    expect(screen.getByText('TLS to game')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Connect now' }));
    await waitFor(() => expect(connect).toHaveBeenCalledWith({ host: 'play.example', port: 4000, tls: false }));
  });

  it("opens a world's settings as a sheet, with collapsible cards and a bottom bar, and goes back", async () => {
    setup(WORLDS);
    render(<WorldManager />);
    expect(screen.queryByRole('form', { name: 'Edit world' })).toBeNull();
    await userEvent.click(screen.getByText('Typhon'));
    const sheet = screen.getByRole('region', { name: 'World settings' });
    const f = within(screen.getByRole('form', { name: 'Edit world' }));
    for (const t of ['Connection', 'Login', 'Packages', 'Game', 'Advanced'])
      expect(within(sheet).getByRole('button', { name: t })).toBeInTheDocument();
    // Connection is open, the others are folded
    expect(within(sheet).getByRole('button', { name: 'Connection' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(sheet).getByRole('button', { name: 'Login' })).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Login' }));
    expect(within(sheet).getByRole('button', { name: 'Login' })).toHaveAttribute('aria-expanded', 'true');
    expect(f.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(f.getByRole('button', { name: 'Save & Connect' })).toBeInTheDocument();
    expect(f.getByText('Use TLS to the game')).toBeInTheDocument();
    expect(f.getByText('Connect when the page opens')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back to worlds' }));
    expect(screen.queryByRole('form', { name: 'Edit world' })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'World list' })).toBeInTheDocument();
  });

  it('Save & Connect saves the world, then connects to it', async () => {
    const { engine, saved } = setup(WORLDS);
    const connect = vi.spyOn(engine, 'connect');
    render(<WorldManager />);
    await userEvent.click(screen.getByText('Cave'));
    await userEvent.click(screen.getByRole('button', { name: 'Save & Connect' }));
    await waitFor(() => expect(connect).toHaveBeenCalledWith({ worldId: 'b' }));
    expect(saved.map((s) => s.id)).toEqual(['b']);
  });

  it('adds a world from the + button into the sheet', async () => {
    setup(WORLDS);
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: 'Add world' }));
    expect(screen.getByRole('heading', { name: 'New world' })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Edit world' })).toBeInTheDocument();
  });

  it('asks before the back arrow throws changes away', async () => {
    setup(WORLDS);
    render(<WorldManager />);
    await userEvent.click(screen.getByText('Typhon'));
    await userEvent.type(screen.getByLabelText('Name'), 'X');
    await userEvent.click(screen.getByRole('button', { name: 'Back to worlds' }));
    expect(screen.getByRole('alertdialog', { name: 'Discard' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('form', { name: 'Edit world' })).toBeNull();
  });

  it('folds a group away and back', async () => {
    setup(WORLDS);
    render(<WorldManager />);
    const head = screen.getByRole('button', { name: /Roleplay/ });
    expect(head).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Cave')).toBeInTheDocument();
    await userEvent.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Cave')).toBeNull();
    await userEvent.click(head);
    expect(screen.getByText('Cave')).toBeInTheDocument();
  });

  it('a long press opens the menu (Connect, Edit, Duplicate, Delete) and Delete asks first', async () => {
    vi.useFakeTimers();
    const { deleted } = setup(WORLDS);
    render(<WorldManager />);
    const card = screen.getByText('Cave').closest('button')!;
    fireEvent.pointerDown(card, { button: 0, pointerType: 'touch', clientX: 10, clientY: 10 });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    fireEvent.pointerUp(card, { pointerType: 'touch' });
    fireEvent.click(card); // the click that follows the press does not open the world
    vi.useRealTimers();
    const menu = screen.getByRole('menu', { name: 'Cave actions' });
    expect(screen.queryByRole('form', { name: 'Edit world' })).toBeNull();
    for (const t of ['Connect', 'Edit', 'Duplicate', 'Delete'])
      expect(within(menu).getByRole('menuitem', { name: t })).toBeInTheDocument();
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    expect(screen.getByRole('alertdialog', { name: 'Delete' })).toHaveTextContent('Delete Cave');
    expect(deleted).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleted).toEqual(['b']));
  });

  it('a right click opens the menu; Edit opens the sheet and Duplicate makes a copy', async () => {
    setup(WORLDS);
    render(<WorldManager />);
    fireEvent.contextMenu(screen.getByText('Typhon'));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(screen.getByLabelText('Name')).toHaveValue('Typhon');
    await userEvent.click(screen.getByRole('button', { name: 'Back to worlds' }));
    fireEvent.contextMenu(screen.getByText('Typhon'));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    expect(screen.getByLabelText('Name')).toHaveValue('Copy of Typhon');
  });

  it('each card has its own Connect button', async () => {
    const { engine } = setup(WORLDS);
    const connect = vi.spyOn(engine, 'connect');
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: 'Connect Cave' }));
    await waitFor(() => expect(connect).toHaveBeenCalledWith({ worldId: 'b' }));
  });
});

describe('worlds on a tablet', () => {
  it('held upright it is the phone screen, roomier', async () => {
    size(820, 1180);
    setup(WORLDS);
    render(<WorldManager />);
    expect(screen.getByRole('dialog', { name: 'Worlds' })).toHaveClass('wm-m-portrait');
    expect(screen.queryByRole('region', { name: 'World settings' })).toBeNull();
    await userEvent.click(screen.getByText('Cave'));
    expect(screen.getByRole('button', { name: 'Back to worlds' })).toBeInTheDocument();
  });

  it('held across it is the list beside the settings, with no back arrow', async () => {
    size(900, 600);
    setup(WORLDS);
    render(<WorldManager />);
    expect(screen.getByRole('dialog', { name: 'Worlds' })).toHaveClass('wm-m-split');
    expect(screen.getByText('Select a world to see its settings.')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Cave'));
    expect(screen.getByRole('form', { name: 'Edit world' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'World list' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to worlds' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save & Connect' })).toBeInTheDocument();
  });
});

describe('wide windows are unchanged', () => {
  it('a wide browser window keeps the two columns, Quick Connect bar and + Add world', async () => {
    size(1440, 900);
    setup(WORLDS);
    render(<WorldManager />);
    expect(screen.getByRole('dialog', { name: 'Worlds' })).not.toHaveClass('wm-compact');
    expect(screen.getByRole('group', { name: 'Quick Connect' })).toBeInTheDocument();
    expect(screen.getByLabelText('Quick connect host')).toBeInTheDocument();
    expect(screen.getByText('+ Add world')).toBeInTheDocument();
    expect(screen.getByText('+ New group...')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Cave/ }));
    const f = within(screen.getByRole('form', { name: 'Edit world' }));
    expect(f.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(f.queryByRole('button', { name: 'Save & Connect' })).toBeNull();
    expect(f.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(f.getByRole('button', { name: 'Duplicate' })).toBeInTheDocument();
    expect(document.querySelector('.wm-card')).toBeNull();
  });

  it('the desktop app keeps its layout at any window size', () => {
    web(false);
    setup(WORLDS);
    render(<WorldManager />);
    expect(screen.getByRole('dialog', { name: 'Worlds' })).not.toHaveClass('wm-compact');
    expect(screen.getByText('+ Add world')).toBeInTheDocument();
  });
});
