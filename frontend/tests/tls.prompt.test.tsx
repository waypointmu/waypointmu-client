import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TlsPromptHost } from '../src/components/dialogs/TlsPrompt';
import { MockEngine } from '../src/api/mock';
import { useUi } from '../src/state/stores';

const FP = '97:1D:90:4C:38:AB:58:2C:36:F1:20:35:61:B0:27:0B:A0:CA:0F:A6:E7:F0:22:9D:FC:71:71:1F:BD:34:53:57';

let engine: MockEngine;

beforeEach(() => {
  engine = new MockEngine({ scenario: 'empty' });
  useUi.setState({ engine, worlds: [] });
});

describe('refused TLS certificate', () => {
  it('shows the fingerprint and pins a saved world, then connects it', async () => {
    const connect = vi.spyOn(engine, 'connect').mockResolvedValue({} as never);
    render(<TlsPromptHost />);
    act(() =>
      engine.refuseCertificate({
        session: 'Nexus',
        worldId: 'w7',
        world: 'Nexus',
        host: 'nexus.example',
        port: '4201',
        reason: 'untrusted',
        fingerprint: FP,
        subject: 'CN=nexus',
        why: 'x509: certificate signed by unknown authority',
      }),
    );
    const dlg = await screen.findByRole('dialog', { name: 'Untrusted certificate' });
    expect(within(dlg).getByText(FP)).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Pin and connect' }));
    await waitFor(() => expect(engine.tlsTrusted).toEqual([{ world: 'Nexus', worldId: 'w7', mode: 'pin' }]));
    await waitFor(() => expect(connect).toHaveBeenCalledWith({ worldId: 'w7' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('warns about a changed certificate; insecure reconnects a quick connect; cancel does nothing', async () => {
    const reconnect = vi.spyOn(engine, 'reconnect').mockResolvedValue({} as never);
    render(<TlsPromptHost />);
    act(() =>
      engine.refuseCertificate({
        session: 'h:1',
        world: 'h:1',
        host: 'h',
        port: '1',
        reason: 'changed',
        fingerprint: FP,
        pinned: 'AA:BB',
      }),
    );
    const dlg = await screen.findByRole('dialog', { name: 'Certificate changed' });
    expect(within(dlg).getByText('AA:BB')).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Connect insecurely' }));
    await waitFor(() => expect(engine.tlsTrusted).toEqual([{ world: 'h:1', worldId: '', mode: 'insecure' }]));
    await waitFor(() => expect(reconnect).toHaveBeenCalledWith('h:1'));

    act(() =>
      engine.refuseCertificate({ session: 'x', world: 'x', host: 'x', port: '2', reason: 'untrusted', fingerprint: FP }),
    );
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(engine.tlsTrusted).toHaveLength(1);
  });
});
