import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useSessions, useUi } from '../src/state/stores';
import { MockEngine } from '../src/api/mock';
import { AddonCommandsBar } from '../src/components/AddonCommandsBar';

let engine: MockEngine;

beforeEach(() => {
  engine = new MockEngine();
  useUi.setState({ engine } as never);
  useSessions.setState({ fg: 's1' } as never);
});

describe('addon commands: the toolbar strip', () => {
  it('shows the foreground world’s toolbar commands, runs one on a click, and follows changes', async () => {
    render(<AddonCommandsBar />);
    expect(screen.queryByRole('toolbar')).toBeNull();
    act(() => {
      engine.addAddonCommand('s1', { name: 'Speech', package: 'mudlet-tts', tooltip: '<b>talk</b>' });
      engine.addAddonCommand('s1', { name: 'Menu only', toolbar: false });
      engine.addAddonCommand('s2', { name: 'Other world' });
    });
    const btn = await screen.findByRole('button', { name: 'Speech' });
    expect(btn.getAttribute('title')).toContain('from package mudlet-tts');
    expect(btn.getAttribute('title')).not.toContain('<b>');
    expect(screen.queryByRole('button', { name: 'Menu only' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Other world' })).toBeNull();
    fireEvent.click(btn);
    await waitFor(() => expect(engine.addonRuns).toEqual([{ session: 's1', id: 1 }]));
  });

  it('removes a command on a right-click, after asking', async () => {
    act(() => {
      engine.addAddonCommand('s1', { name: 'Go' });
    });
    render(<AddonCommandsBar />);
    const btn = await screen.findByRole('button', { name: 'Go' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.contextMenu(btn);
    expect(confirm).toHaveBeenCalledWith('Remove the command "Go" (from your scripts)?');
    await waitFor(() => expect(screen.queryByRole('toolbar')).toBeNull());
    confirm.mockRestore();
  });

  it('draws a disabled command as disabled', async () => {
    act(() => {
      engine.addAddonCommand('s1', { name: 'Off', enabled: false });
    });
    render(<AddonCommandsBar />);
    expect(((await screen.findByRole('button', { name: 'Off' })) as HTMLButtonElement).disabled).toBe(true);
  });
});
