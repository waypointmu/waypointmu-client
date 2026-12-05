import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { MockEngine } from '../src/api/mock';
import { canType, currentPreset, describeControl } from '../src/lib/tfcontrol';
import { resetStores, useSessions, useSettings, useUi } from '../src/state/stores';
import { clearHistories } from '../src/state/history';
import { stubLayout } from './helpers';

let restore: () => void;
let engine: MockEngine;
beforeEach(() => {
  restore = stubLayout();
  resetStores();
  clearHistories();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
  restore();
});

async function boot(): Promise<MockEngine> {
  engine = new MockEngine({ scenario: 'tf' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await waitFor(() => expect(Object.keys(useSessions.getState().sessions).length).toBe(1));
  return engine;
}

describe('tfcontrol helpers', () => {
  it('knows who may type and which preset a state is', () => {
    expect(canType(undefined)).toBe(true);
    expect(canType({ tf: { world: 'a', fg: true, input: 'tf', automation: 'tf' } })).toBe(false);
    expect(canType({ tf: { world: 'a', fg: true, input: 'both', automation: 'tf' } })).toBe(true);
    expect(currentPreset({ world: 'a', fg: true, input: 'remote', automation: 'client' })).toBe('full');
    expect(currentPreset({ world: 'a', fg: true, input: 'remote', automation: 'tf' })).toBe('takeover');
    expect(currentPreset({ world: 'a', fg: true, input: 'both', automation: 'client' })).toBeUndefined();
    expect(describeControl({ world: 'a', fg: true, input: 'tf', automation: 'tf' })).toMatch(/only watches/);
  });
});

describe('TinyFugue squatter UI', () => {
  it('shows who has the keyboard and locks the input until control is taken', async () => {
    await boot();
    const id = useSessions.getState().order[0];
    expect(screen.getByTestId(`tfbadge-${id}`)).toHaveTextContent('TF');
    expect(screen.getByTestId('tf-control')).toHaveTextContent('Keyboard: TinyFugue · Triggers: TinyFugue');
    const input = screen.getByLabelText('Command input');
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute('placeholder', expect.stringMatching(/TinyFugue has the keyboard/));

    const sel = within(screen.getByTestId('tf-control')).getByLabelText(
      'Control of this TinyFugue connection',
    );
    await userEvent.selectOptions(sel, 'full');
    await waitFor(() => expect(screen.getByLabelText('Command input')).toBeEnabled());
    expect(screen.getByTestId(`tfbadge-${id}`)).toHaveTextContent('You ⚙');
    expect(screen.getByTestId('tf-control')).toHaveTextContent('Keyboard: You · Triggers: This app');

    await userEvent.selectOptions(sel, 'viewer');
    await waitFor(() => expect(screen.getByLabelText('Command input')).toBeDisabled());
  });

  it('pairing a relay: the type choice swaps the default port and pairs a TinyFugue squatter', async () => {
    const e = await boot();
    act(() => useUi.getState().openRelays('sq-tf'));
    const dlg = await screen.findByRole('dialog', { name: 'Worlds' });
    expect(within(dlg).getByTestId('sqkind-sq-tf')).toHaveTextContent('TinyFugue · admin');
    act(() => useUi.getState().openRelays(''));
    const form = await within(dlg).findByRole('group', { name: 'Pair a relay' });
    await userEvent.selectOptions(within(form).getByLabelText('Type'), 'tf-squatterd');
    expect(within(form).getByLabelText(/^Port/)).toHaveValue(10328);
    expect(within(form).getByText(/In TinyFugue run/)).toBeInTheDocument();
    await userEvent.type(within(form).getByLabelText('Host'), 'tf2.example');
    await userEvent.type(within(form).getByLabelText('Pair code'), 'AAAA-1111');
    await userEvent.click(within(form).getByRole('button', { name: 'Pair' }));
    await userEvent.click(await within(dlg).findByRole('button', { name: 'Trust and pair' }));
    await waitFor(async () =>
      expect(
        (await e.listSquatters()).some((s) => s.host === 'tf2.example' && s.kind === 'tf-squatterd'),
      ).toBe(true),
    );
    // a plain squatter keeps the plain default
    act(() => useUi.getState().openRelays(''));
    const again = await within(dlg).findByRole('group', { name: 'Pair a relay' });
    await userEvent.selectOptions(within(again).getByLabelText('Type'), 'squatterd');
    expect(within(again).getByLabelText(/^Port/)).toHaveValue(10327);
  });

  it('pairing a relay: gtf (GoTinyFugue) is a first-class choice with its own defaults and wording', async () => {
    const e = await boot();
    act(() => useUi.getState().openRelays(''));
    const dlg = await screen.findByRole('dialog', { name: 'Worlds' });
    const form = await within(dlg).findByRole('group', { name: 'Pair a relay' });
    await userEvent.selectOptions(within(form).getByLabelText('Type'), 'gtf');
    expect(within(form).getByLabelText(/^Port/)).toHaveValue(10328);
    expect(within(form).getByLabelText('Host')).toHaveValue('localhost');
    expect(within(form).getByText(/In gtf put \/set squatter=on/)).toBeInTheDocument();
    await userEvent.type(within(form).getByLabelText('Pair code'), 'AAAA-1111');
    await userEvent.click(within(form).getByRole('button', { name: 'Pair' }));
    expect(await within(dlg).findByText(/TLS fingerprint gtf printed/)).toBeInTheDocument();
    await userEvent.click(await within(dlg).findByRole('button', { name: 'Trust and pair' }));
    await waitFor(async () => {
      const q = (await e.listSquatters()).find((x) => x.host === 'localhost');
      expect(q?.kind).toBe('tf-squatterd');
      expect(q?.flavor).toBe('gtf');
    });
  });

  it("the TinyFugue relay's group stores the automation preference", async () => {
    const e = await boot();
    act(() => useUi.getState().openRelays('sq-tf'));
    const dlg = await screen.findByRole('dialog', { name: 'Worlds' });
    await userEvent.selectOptions(await within(dlg).findByLabelText('Automation for Home TinyFugue'), 'client');
    await waitFor(async () =>
      expect((await e.listSquatters()).find((s) => s.id === 'sq-tf')?.automation).toBe('client'),
    );
  });
});

describe('Connect via lists both kinds of squatter, named by kind', () => {
  it('a world can be routed through the TinyFugue squatter', async () => {
    await boot();
    act(() => useUi.getState().openDialog('worlds'));
    const d = await screen.findByRole('dialog', { name: 'Worlds' });
    await userEvent.click(within(d).getByText('Hogwarts MUSH'));
    const via = await within(d).findByLabelText(/Connect via/);
    const opts = within(via)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(opts).toEqual(['Direct', 'Relay: Home server', 'TinyFugue: Home TinyFugue']);
    await userEvent.selectOptions(via, 'sq-tf');
    expect((via as HTMLSelectElement).value).toBe('sq-tf');
  });
});

describe('TinyFugue tabs: marker, tooltip, rename', () => {
  it('marks a TinyFugue tab with (tf) and says in the tooltip which relay holds it', async () => {
    await boot();
    const id = useSessions.getState().order[0];
    const tab = screen.getByRole('tab', { name: /alpha/ });
    expect(within(tab).getByLabelText('through TinyFugue')).toHaveTextContent('(tf)');
    expect(tab.getAttribute('title')).toContain('runs on the relay TinyFugue on Home TinyFugue (tf.example.com:10328)');
    expect(id).toBeTruthy();
  });

  it('renaming a tab renames the world in TinyFugue, here, and the tab', async () => {
    const e = await boot();
    const tab = screen.getByRole('tab', { name: /alpha/ });
    fireEvent.contextMenu(tab);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename...' }));
    const d = await screen.findByRole('dialog', { name: 'Rename' });
    const input = within(d).getByLabelText('Name');
    await userEvent.clear(input);
    await userEvent.type(input, 'has space');
    expect(within(d).getByRole('button', { name: 'Rename' })).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, 'alpha-prime');
    await userEvent.click(within(d).getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: /alpha-prime/ })).toBeInTheDocument());
    expect((await e.listTFWorlds('sq-tf')).map((w) => w.name).sort()).toEqual(['alpha-prime', 'beta']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a connection opened by address offers to become a world, and becomes one', async () => {
    const e = await boot();
    const si = await e.connect({ host: 'mud.example', port: 4000, tls: false, via: 'sq-tf' });
    expect(si.tf?.world).toMatch(/^\(unnamed/);
    const tab = await screen.findByRole('tab', { name: /unnamed/ });
    fireEvent.contextMenu(tab);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Save as a world in TinyFugue...' }));
    const d = await screen.findByRole('dialog', { name: 'Save as a world in TinyFugue' });
    const name = within(d).getByLabelText('Name');
    expect(name).toHaveValue('');
    expect(within(d).getByRole('button', { name: 'Save world' })).toBeDisabled();
    await userEvent.type(name, 'mud-kept');
    await userEvent.click(within(d).getByRole('button', { name: 'Save world' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: /mud-kept/ })).toBeInTheDocument());
    const kept = (await e.listTFWorlds('sq-tf')).find((w) => w.name === 'mud-kept');
    expect(kept).toMatchObject({ host: 'mud.example', port: '4000' });
    expect(kept?.temp).toBeUndefined();
  });

  it('a rename made on the other side shows up here: the tab and the world list follow', async () => {
    const e = await boot();
    const sid = useSessions.getState().order[0];
    await e.renameTFWorld('sq-tf', 'alpha', 'alpha-elsewhere'); // TinyFugue's side
    await waitFor(() => expect(useSessions.getState().sessions[sid].name).toBe('alpha-elsewhere'));
    expect(screen.getByRole('tab', { name: /alpha-elsewhere/ })).toBeInTheDocument();
  });
});

describe('mock TinyFugue API', () => {
  it('refuses commands for non-admins and bad control values', async () => {
    const e = new MockEngine({ scenario: 'tf' });
    const sid = (await e.listSessions())[0].id;
    await expect(e.setControl(sid, 'input', 'nonsense')).rejects.toThrow();
    await expect(e.sendGmcp(sid, '', '{}')).rejects.toThrow();
    expect((await e.tfExec('sq-tf', '/version')).ok).toBe(true);
    e.dispose();
  });
});
