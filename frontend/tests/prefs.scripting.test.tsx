import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettingsDialog } from '../src/components/dialogs/SettingsDialog';
import { ScriptLogDialog } from '../src/components/dialogs/ScriptLogDialog';
import { MockEngine } from '../src/api/mock';
import { DEFAULT_SETTINGS } from '../src/api/types';
import type { SessionInfo, WorldConfig } from '../src/api/types';
import { useSessions, useSettings, useUi } from '../src/state/stores';

const nexus: WorldConfig = {
  id: 'w7',
  name: 'Nexus',
  host: 'nexus.example',
  port: 4201,
  tls: true,
  tlsVerify: 'strict',
  encoding: 'utf-8',
  via: 'direct',
};

let engine: MockEngine;

beforeEach(() => {
  engine = new MockEngine({ scenario: 'empty' });
  useUi.setState({ engine, worlds: [], dialog: 'settings', prefsTarget: null });
  useSessions.setState({ sessions: {}, order: [], fg: null });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS }, loaded: true });
});

async function withNexus(): Promise<void> {
  await engine.saveWorld(nexus);
  useUi.setState({ worlds: [{ ...nexus }] });
  useSessions.setState({
    sessions: { s1: { id: 's1', worldId: 'w7', name: 'Nexus' } as unknown as SessionInfo },
    order: ['s1'],
    fg: 's1',
  });
}

const openTab = (name: string): HTMLElement => {
  render(<SettingsDialog />);
  fireEvent.click(screen.getByRole('tab', { name }));
  return screen.getByRole('tabpanel');
};

describe('Preferences > Scripting', () => {
  it('has no "Not available yet" placeholder and TF cannot be turned off', () => {
    const panel = openTab('Scripting');
    expect(within(panel).queryByText(/Not available yet/)).toBeNull();
    expect(within(panel).queryByText(/Part of the install/)).toBeNull();
    const tf = screen.getByLabelText('TinyFugue');
    expect(tf).toBeChecked();
    expect(tf).toBeDisabled();
    expect(within(panel).getByText(/cannot be turned off/)).toBeTruthy();
  });

  it('Lua and JavaScript switch globally and per world; the Lua dialect is per world', async () => {
    const save = vi.spyOn(engine, 'saveSettings');
    openTab('Scripting');
    fireEvent.click(screen.getByLabelText('Lua'));
    expect(useSettings.getState().settings.luaOff).toBe(true);
    fireEvent.click(screen.getByLabelText('JavaScript'));
    expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ luaOff: true, jsOff: true });
    // the dialect has no global value
    expect(screen.queryByLabelText('Lua dialect')).toBeNull();
  });

  it('in world scope Lua follows, overrides and resets; lua_mode saves on the world', async () => {
    await withNexus();
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, luaOff: true }, loaded: true });
    const saveWorld = vi.spyOn(engine, 'saveWorld');
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'This world: Nexus' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Scripting' }));
    const lua = screen.getByLabelText('Lua') as HTMLSelectElement;
    expect(lua.value).toBe('');
    expect(within(lua).getByText('As in all worlds (off)')).toBeTruthy();
    fireEvent.change(lua, { target: { value: 'on' } });
    await waitFor(() => expect(saveWorld.mock.calls.at(-1)?.[0]).toMatchObject({ id: 'w7', lua: 'on' }));
    await waitFor(() => expect(useUi.getState().worlds[0].lua).toBe('on'));
    const row = document.getElementById('prefs-scripting-lua') as HTMLElement;
    expect(within(row).getByText('Overridden')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Reset to global' }));
    await waitFor(() => expect(useUi.getState().worlds[0].lua).toBe(''));

    fireEvent.change(screen.getByLabelText('Lua dialect'), { target: { value: 'mudlet' } });
    await waitFor(() => expect(useUi.getState().worlds[0].luaMode).toBe('mudlet'));
  });

  it('every script limit is here (none under Advanced), with its default and a reset button', async () => {
    const panel = openTab('Scripting');
    for (const n of [
      'Mudlet windows per world',
      'Mudlet UI elements per world',
      'Mudlet window changes per second',
    ])
      expect(screen.getByLabelText(n)).toBeTruthy();
    expect((screen.getByLabelText('Mudlet windows per world') as HTMLInputElement).placeholder).toBe('1000');
    expect(within(panel).getByText(/TinyFugue is exempt/)).toBeTruthy();
    expect(within(panel).getByText(/Default 3 \(script_breach_max\)/)).toBeTruthy();
    const win = screen.getByLabelText('Mudlet windows per world');
    fireEvent.change(win, { target: { value: '200' } });
    fireEvent.blur(win);
    await waitFor(() =>
      expect(useSettings.getState().settings.scriptLimits).toEqual({ mudlet_max_windows: 200 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reset Mudlet windows per world to the default' }));
    await waitFor(() => expect(useSettings.getState().settings.scriptLimits).toEqual({}));
    // Advanced keeps no limits
    fireEvent.click(screen.getByRole('tab', { name: 'Advanced' }));
    expect(screen.queryByLabelText('Handler time limit')).toBeNull();
  });

  it('Lua debug and reflection functions: off by default, turned on and back to the default here', async () => {
    openTab('Scripting');
    const sel = screen.getByLabelText('Allow Lua debug and reflection functions') as HTMLSelectElement;
    expect(sel.value).toBe('');
    expect(within(sel).getByText('Default (off)')).toBeTruthy();
    fireEvent.change(sel, { target: { value: 'on' } });
    await waitFor(() =>
      expect(useSettings.getState().settings.scriptLimits).toEqual({ lua_debug_reflection: 'on' }),
    );
    fireEvent.change(sel, { target: { value: '' } });
    await waitFor(() => expect(useSettings.getState().settings.scriptLimits).toEqual({}));
  });

  it('where errors show and stack traces save; the Script log opens from here', () => {
    openTab('Scripting');
    const where = screen.getByLabelText('Where script errors show') as HTMLSelectElement;
    expect(where.value).toBe('output');
    fireEvent.change(where, { target: { value: 'both' } });
    expect(useSettings.getState().settings.scriptErrors).toBe('both');
    fireEvent.click(screen.getByLabelText('Show stack traces'));
    expect(useSettings.getState().settings.scriptStackTraces).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Script log...' }));
    expect(useUi.getState().dialog).toBe('scriptlog');
  });

  it('lists the installed libraries with versions and sources, and checks for updates', async () => {
    openTab('Scripting');
    const table = await screen.findByRole('table', { name: 'Built-in libraries' });
    await waitFor(() => expect(within(table).getByText('cmcp-0.2')).toBeTruthy());
    expect(within(table).getByText('mudlet-lua')).toBeTruthy();
    expect(within(table).getAllByText('registry-signed').length).toBe(3);
    expect(within(table).getByText('not installed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    await waitFor(() => expect(within(table).getByText('0.4.1')).toBeTruthy());
    const install = await screen.findByRole('button', { name: /Install \d update/ });
    fireEvent.click(install);
    expect(await screen.findByText(/Installed cmcp-0.2 0.4.1/)).toBeTruthy();
  });
});

describe('Preferences > Extensions', () => {
  it('lists cmcp-0.2 and wpmu-ui with version, source, signature and permissions', async () => {
    const panel = openTab('Extensions');
    expect(within(panel).queryByText(/Not available yet/)).toBeNull();
    const card = await screen.findByRole('listitem', { name: 'cmcp-0.2' });
    expect(within(card).getByText('0.4.0')).toBeTruthy();
    expect(within(card).getByText('signed')).toBeTruthy();
    expect(within(card).getByText(/gmcp:Cobra, gmcp:Sound/)).toBeTruthy();
    expect(screen.getByRole('listitem', { name: 'wpmu-ui' })).toBeTruthy();
  });

  it('switches cmcp-0.2 off in every world, and per world with a note and Overridden', async () => {
    await withNexus();
    engine.scripting.running.add('w7');
    const set = vi.spyOn(engine, 'setExtension');
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('tab', { name: 'Extensions' }));
    let card = await screen.findByRole('listitem', { name: 'cmcp-0.2' });
    expect(within(card).getByText('running in Nexus')).toBeTruthy();
    expect(within(card).getByText(/gmcp:Char \(automatic\)/)).toBeTruthy();
    fireEvent.click(within(card).getByLabelText('In every world:'));
    await waitFor(() => expect(set).toHaveBeenLastCalledWith('', 'cmcp-0.2', 'off'));
    await waitFor(() =>
      expect(
        within(screen.getByRole('listitem', { name: 'cmcp-0.2' })).getByText(/no CMCP screen there/),
      ).toBeTruthy(),
    );
    await act(() => engine.setExtension('', 'cmcp-0.2', 'on'));

    // this world
    fireEvent.click(screen.getByRole('button', { name: 'This world: Nexus' }));
    card = await screen.findByRole('listitem', { name: 'cmcp-0.2' });
    const sel = within(card).getByLabelText('In Nexus:') as HTMLSelectElement;
    expect(sel.value).toBe('');
    fireEvent.change(sel, { target: { value: 'off' } });
    await waitFor(() => expect(set).toHaveBeenLastCalledWith('w7', 'cmcp-0.2', 'off'));
    card = await screen.findByRole('listitem', { name: 'cmcp-0.2' });
    await waitFor(() => expect(within(card).getByText('Overridden')).toBeTruthy());
    expect(within(card).getByText(/CMCP is off in w7: no CMCP screen there/)).toBeTruthy();
    expect(within(card).getByText('not running in Nexus')).toBeTruthy();
    fireEvent.change(within(card).getByLabelText('In Nexus:'), { target: { value: '' } });
    await waitFor(() => expect(set).toHaveBeenLastCalledWith('w7', 'cmcp-0.2', 'default'));
  });

  it('developer mode asks first, shows the unsigned / development badge, and goes back', async () => {
    vi.spyOn(engine, 'pickFolder').mockResolvedValue('/src/cmcp-0.2/files');
    const dev = vi.spyOn(engine, 'setExtensionDev');
    openTab('Extensions');
    let card = await screen.findByRole('listitem', { name: 'cmcp-0.2' });
    fireEvent.click(within(card).getByRole('button', { name: 'Load from a folder...' }));
    const ask = await within(card).findByRole('alertdialog');
    expect(within(ask).getByText(/unsigned and unchecked/)).toBeTruthy();
    expect(dev).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole('button', { name: 'Load the development copy' }));
    await waitFor(() => expect(dev).toHaveBeenCalledWith('cmcp-0.2', '/src/cmcp-0.2/files'));
    card = await screen.findByRole('listitem', { name: 'cmcp-0.2' });
    await waitFor(() => expect(within(card).getByText('unsigned / development')).toBeTruthy());
    const reload = vi.spyOn(engine, 'reloadExtension');
    fireEvent.click(within(card).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(reload).toHaveBeenCalledWith('', 'cmcp-0.2'));
    fireEvent.click(within(card).getByRole('button', { name: 'Use the installed copy' }));
    await waitFor(() => expect(dev).toHaveBeenLastCalledWith('cmcp-0.2', ''));
  });

  it('checks for updates and offers the install', async () => {
    openTab('Extensions');
    await screen.findByRole('listitem', { name: 'cmcp-0.2' });
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(await screen.findByRole('button', { name: 'Install cmcp-0.2 0.4.1' })).toBeTruthy();
  });
});

describe('Script log window', () => {
  it('shows the logged errors live and clears them', async () => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, scriptErrors: 'log' }, loaded: true });
    engine.scriptError({ world: 'Nexus', lang: 'lua', source: '', level: 'error', text: 'boom' });
    render(<ScriptLogDialog />);
    expect(await screen.findByText(/boom/)).toBeTruthy();
    act(() =>
      engine.scriptError({ world: 'Nexus', lang: 'js', source: 'cmcp-0.2', level: 'warn', text: 'slow' }),
    );
    expect(await screen.findByText(/slow/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(await screen.findByText('No script errors.')).toBeTruthy();
  });
});
