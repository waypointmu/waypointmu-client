import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TabMenu } from '../src/components/tabs/TabMenu';
import type { EngineAPI, SessionInfo } from '../src/api/types';
import { resetStores, useUi } from '../src/state/stores';

afterEach(() => {
  cleanup();
  resetStores();
});

const session = (state: 'ended' | 'connected'): SessionInfo =>
  ({ id: 's1', name: 'W', worldId: '', host: 'h', port: 1, tls: false, state, unread: 0, remoteEcho: false }) as unknown as SessionInfo;

const menu = (s: SessionInfo) => render(<TabMenu session={s} x={0} y={0} onClose={() => undefined} onCloseSession={() => undefined} />);

describe("a session tab's menu", () => {
  it('reconnects an ended session', async () => {
    const reconnect = vi.fn(async () => session('connected'));
    useUi.getState().setEngine({ reconnect } as unknown as EngineAPI);
    menu(session('ended'));
    await userEvent.setup().click(screen.getByRole('menuitem', { name: 'Reconnect' }));
    await waitFor(() => expect(reconnect).toHaveBeenCalledWith('s1'));
  });

  it('offers no reconnect while connected', () => {
    menu(session('connected'));
    expect(screen.queryByRole('menuitem', { name: 'Reconnect' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Disconnect' })).toBeInTheDocument();
  });
});
