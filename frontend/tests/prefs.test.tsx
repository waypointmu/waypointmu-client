import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettingsDialog } from '../src/components/dialogs/SettingsDialog';
import { PermissionPromptHost } from '../src/components/dialogs/PermissionPrompt';
import { MockEngine } from '../src/api/mock';
import { DEFAULT_SETTINGS } from '../src/api/types';
import type { SessionInfo, WorldConfig } from '../src/api/types';
import { useSessions, useSettings, useUi } from '../src/state/stores';
import { parseLimit, validateLimits, LIMITS } from '../src/lib/scriptLimits';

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

/** Make Nexus the foreground world so "This world" is available. */
async function withNexus(): Promise<void> {
  await engine.saveWorld(nexus);
  useUi.setState({ worlds: [{ ...nexus }] });
  useSessions.setState({
    sessions: { s1: { id: 's1', worldId: 'w7', name: 'Nexus' } as unknown as SessionInfo },
    order: ['s1'],
    fg: 's1',
  });
}

describe('Preferences: tabs and search', () => {
  it('has 12 tabs in four groups and opens on General', () => {
    render(<SettingsDialog />);
    expect(screen.getByRole('dialog', { name: 'Preferences' })).toBeTruthy();
    expect(screen.getAllByRole('tab')).toHaveLength(12);
    expect(screen.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');
    for (const g of ['Basics', 'Play', 'Code', 'Safety']) expect(screen.getByText(g)).toBeTruthy();
  });

  it('search filters rows across tabs and counts matches per tab', () => {
    render(<SettingsDialog />);
    fireEvent.change(screen.getByLabelText('Search settings'), { target: { value: 'pueblo' } });
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Connection (1)']);
    expect(screen.getByLabelText('Pueblo')).toBeTruthy();
    expect(screen.queryByLabelText('MXP')).toBeNull();

    // a word in two tabs shows both (a section title matches its rows)
    fireEvent.change(screen.getByLabelText('Search settings'), { target: { value: 'contrast' } });
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Display (1)',
      'Accessibility (1)',
    ]);
    fireEvent.click(screen.getByRole('tab', { name: /Accessibility/ }));
    expect(screen.getByLabelText('Minimum contrast')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Search settings'), { target: { value: 'zzzz' } });
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByText(/No setting matches/)).toBeTruthy();
  });

  it('every row has a deep-link id, and a link opens its tab', () => {
    useUi.setState({ prefsTarget: 'prefs://connection/pueblo' });
    render(<SettingsDialog />);
    expect(screen.getByRole('tab', { name: 'Connection' })).toHaveAttribute('aria-selected', 'true');
    expect(document.getElementById('prefs-connection-pueblo')?.dataset.link).toBe(
      'prefs://connection/pueblo',
    );
    expect(useUi.getState().prefsTarget).toBeNull();
    act(() => useUi.getState().openPrefs('security'));
    expect(screen.getByRole('tab', { name: 'Security' })).toHaveAttribute('aria-selected', 'true');
  });

  it('features that do not exist yet are notes, not controls', () => {
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('tab', { name: 'Security' }));
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getAllByText(/Not available yet/).length).toBeGreaterThan(0);
    expect(within(panel).queryAllByRole('textbox')).toHaveLength(0);
  });

  it('Packages opens the Package Manager and Mudlet’s repository; Security sets what game offers do', () => {
    const save = vi.spyOn(engine, 'saveSettings');
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('tab', { name: 'Packages' }));
    expect(screen.getByRole('button', { name: 'Package Manager...' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mudlet repository...' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Security' }));
    const push = screen.getByLabelText('Mudlet packages a game offers') as HTMLSelectElement;
    expect([...push.options].map((o) => o.value)).toEqual(['never', 'ask', 'automatic']);
    fireEvent.change(push, { target: { value: 'ask' } });
    expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ mudletPush: 'ask' });
  });

  it('MXP and Pueblo save at once; accessibility contrast is a choice of levels', () => {
    const save = vi.spyOn(engine, 'saveSettings');
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }));
    fireEvent.change(screen.getByLabelText('MXP'), { target: { value: 'off' } });
    expect(useSettings.getState().settings.mxp).toBe('off');
    fireEvent.click(screen.getByRole('tab', { name: 'Accessibility' }));
    const sel = screen.getByLabelText('Minimum contrast') as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toEqual(['0', '3', '4.5', '7']);
    fireEvent.change(sel, { target: { value: '4.5' } });
    expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ mxp: 'off', minContrast: 4.5 });
    // Undo is offered and puts it back
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(useSettings.getState().settings.minContrast).toBe(3);
  });
});

describe('Preferences: script limits', () => {
  it('saves a global limit, shows the defaults as placeholders and the save error inline', async () => {
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('tab', { name: 'Scripting' }));
    const hard = screen.getByLabelText('Handler time limit') as HTMLInputElement;
    expect(hard.placeholder).toBe('1000ms');
    expect((screen.getByLabelText('Memory for extensions') as HTMLInputElement).placeholder).toBe('128M');
    fireEvent.change(hard, { target: { value: '2s' } });
    fireEvent.blur(hard);
    await waitFor(() =>
      expect(useSettings.getState().settings.scriptLimits).toEqual({ script_deadline: '2s' }),
    );
    expect((await engine.getSettings()).scriptLimits).toEqual({ script_deadline: '2s' });

    // the save refuses a soft deadline above the hard one: the message shows under the field
    const soft = screen.getByLabelText('Slow handler warning');
    fireEvent.change(soft, { target: { value: '5s' } });
    fireEvent.keyDown(soft, { key: 'Enter' });
    expect(await screen.findByText('script_soft_deadline must not exceed script_deadline')).toBeTruthy();
    expect(soft).toHaveAttribute('aria-invalid', 'true');
    expect(useSettings.getState().settings.scriptLimits).toEqual({ script_deadline: '2s' });

    // a value that is not a duration is caught before saving
    const rate = screen.getByLabelText('Commands a package may send per second');
    fireEvent.change(rate, { target: { value: 'lots' } });
    fireEvent.blur(rate);
    expect(await screen.findByText('"lots" is not a whole number')).toBeTruthy();
  });

  it('in world scope a limit is a per-world override saved on the world; empty inherits', async () => {
    await withNexus();
    const saveWorld = vi.spyOn(engine, 'saveWorld');
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'This world: Nexus' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Scripting' }));
    const rate = screen.getByLabelText('Commands a package may send per second') as HTMLInputElement;
    expect(rate.placeholder).toBe('50');
    fireEvent.change(rate, { target: { value: '10' } });
    fireEvent.blur(rate);
    await waitFor(() =>
      expect(saveWorld.mock.calls.at(-1)?.[0]).toMatchObject({
        id: 'w7',
        scriptLimits: { script_send_rate: 10 },
      }),
    );
    await waitFor(() => expect(useUi.getState().worlds[0].scriptLimits).toEqual({ script_send_rate: 10 }));
    const row = document.getElementById('prefs-scripting-script_send_rate') as HTMLElement;
    expect(within(row).getByText('Overridden')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Reset to global' }));
    await waitFor(() => expect(useUi.getState().worlds[0].scriptLimits).toBeUndefined());
    // a setting that cannot vary per world is dimmed with the reason
    fireEvent.click(screen.getByRole('tab', { name: 'Appearance' }));
    expect(screen.getByLabelText('Theme')).toBeDisabled();
    expect(screen.getAllByText('The same in every world.').length).toBeGreaterThan(0);
  });

  it('parses and validates like core.ScriptLimits', () => {
    expect(LIMITS).toHaveLength(17);
    const sw = LIMITS[13];
    expect(sw.name).toBe('lua_debug_reflection');
    expect(parseLimit(sw, 'on')).toEqual({ value: 'on' });
    expect(parseLimit(sw, 'maybe').error).toMatch(/not on or off/);
    const d = LIMITS[0];
    expect(parseLimit(d, '250')).toEqual({ value: '250' });
    expect(parseLimit(d, '1m30s')).toEqual({ value: '1m30s' });
    expect(parseLimit(d, '')).toEqual({});
    expect(validateLimits({})).toBe('');
    expect(validateLimits({ script_deadline: '5ms' })).toBe('script_deadline must be at least 10ms');
    expect(validateLimits({ script_memory: '512K' })).toMatch(/at least 1M/);
    expect(validateLimits({ script_max_waits: 0 })).toBe(''); // 0 is "not set"
    expect(validateLimits({ script_max_wait_time: '5ms' })).toBe(
      'script_max_wait_time must be at least 10ms',
    );
  });
});

describe('Permissions', () => {
  it('asks one question at a time and sends the answer; answered elsewhere drops it', async () => {
    await withNexus();
    const first = engine.askPermission({
      world: 'w7',
      subject: 'nexus-ui',
      kind: 'package',
      signer: '',
      cap: 'net:maps.nexus.example',
      why: 'to fetch the map',
    });
    render(<PermissionPromptHost />);
    // waiting before the window loaded: fetched with pendingPermissions
    const dlg = await screen.findByRole('dialog', { name: 'Permission request' });
    expect(within(dlg).getByText('unsigned')).toBeTruthy();
    expect(within(dlg).getAllByText('Nexus').length).toBeGreaterThan(0);
    expect(within(dlg).getByText('net:maps.nexus.example')).toBeTruthy();
    expect(within(dlg).getByText('to fetch the map')).toBeTruthy();

    let second = 0;
    act(() => {
      second = engine.askPermission({
        world: 'w7',
        subject: 'nexus-ui',
        kind: 'package',
        signer: 'ed25519:4Qm',
        cap: 'notify',
        why: '',
      }).id;
    });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Always allow in this world' }));
    await waitFor(() => expect(engine.permAnswers).toEqual([{ id: first.id, answer: 'always' }]));
    // the next one
    expect(await screen.findByText('ed25519:4Qm')).toBeTruthy();
    // answered elsewhere (wpmu's /grant, another window): the prompt goes
    await act(async () => engine.answerPermission(second, 'deny'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Security lists granted permissions and revokes them', async () => {
    await withNexus();
    const q = engine.askPermission({
      world: 'w7',
      subject: 'nexus-ui',
      kind: 'package',
      signer: '',
      cap: 'notify',
      why: '',
    });
    await engine.answerPermission(q.id, 'always');
    const revoke = vi.spyOn(engine, 'revokeGrant');
    useUi.setState({ prefsTarget: 'prefs://security/granted' });
    render(<SettingsDialog />);
    const table = await screen.findByRole('table', { name: 'Granted permissions' });
    expect(within(table).getByText('nexus-ui')).toBeTruthy();
    expect(within(table).getByText('Nexus')).toBeTruthy();
    fireEvent.click(within(table).getByRole('button', { name: /Revoke notify for nexus-ui/ }));
    await waitFor(() =>
      expect(revoke).toHaveBeenCalledWith(expect.objectContaining({ subject: 'nexus-ui', cap: 'notify' })),
    );
    expect(await screen.findByText('No package has a remembered permission.')).toBeTruthy();
  });
});
