import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MockEngine } from '../src/api/mock';
import { useUi } from '../src/state/stores';
import { PackageManager, usePkgNav } from '../src/components/dialogs/PackageDialogs';
import { getHistory, recordHistory } from '../src/state/history';

describe('package settings (waypointmu 25 phase H)', () => {
  it('the Settings section draws the schema, sets, masks secrets and resets', async () => {
    const engine = new MockEngine();
    useUi.setState({ engine });
    const set = vi.spyOn(engine, 'setPackageSetting');
    usePkgNav.setState({ world: '', selected: 'notes-ext' });
    render(<PackageManager />);
    const sec = await screen.findByTestId('pkg-settings');
    await waitFor(() => expect(within(sec).getByLabelText('Notes kept')).toBeTruthy());
    const max = within(sec).getByLabelText('Notes kept') as HTMLInputElement;
    expect(max.type).toBe('number');
    expect(max.min).toBe('1');
    expect(max.max).toBe('1000');
    expect(within(sec).getByText('Older notes are dropped.')).toBeTruthy();
    expect((within(sec).getByLabelText('Side') as HTMLSelectElement).value).toBe('right');
    expect((within(sec).getByLabelText('Ink') as HTMLInputElement).type).toBe('color');
    expect((within(sec).getByLabelText('Take notes') as HTMLInputElement).checked).toBe(true);
    // per world, asked client-wide
    expect(within(screen.getByTestId('pkg-setting-mode')).getByText(/set per world/)).toBeTruthy();

    // a number out of range is refused, one in range is kept
    await userEvent.clear(max);
    await userEvent.type(max, '5000{Enter}');
    expect(await within(sec).findByRole('alert')).toBeTruthy();
    await userEvent.clear(max);
    await userEvent.type(max, '50{Enter}');
    await waitFor(() => expect(set).toHaveBeenLastCalledWith('', 'notes-ext', 'max', '50'));
    await waitFor(() =>
      expect(
        within(screen.getByTestId('pkg-setting-max')).getByRole('button', { name: 'Reset Notes kept' }),
      ).toBeTruthy(),
    );

    // a secret is a password field, never filled in, and never echoed
    const tok = within(sec).getByLabelText('API token') as HTMLInputElement;
    expect(tok.type).toBe('password');
    expect(tok.placeholder).toBe('(secret: not set)');
    await userEvent.type(tok, 'hunter2{Enter}');
    await waitFor(() =>
      expect((within(sec).getByLabelText('API token') as HTMLInputElement).placeholder).toBe(
        '(secret: set, not shown)',
      ),
    );
    expect((within(sec).getByLabelText('API token') as HTMLInputElement).value).toBe('');
    expect(sec.textContent).not.toMatch(/hunter2/);

    await userEvent.click(within(sec).getByRole('button', { name: 'Reset all' }));
    await waitFor(() =>
      expect((within(sec).getByLabelText('Notes kept') as HTMLInputElement).value).toBe('100'),
    );
    expect((within(sec).getByLabelText('API token') as HTMLInputElement).placeholder).toBe(
      '(secret: not set)',
    );
    usePkgNav.setState({ world: '', selected: '' });
  });

  it('a /package settings line that sets a secret is kept out of the history', async () => {
    const engine = new MockEngine();
    const rec = vi.spyOn(engine, 'recordHistory');
    recordHistory(engine, 's1', '/package settings notes-ext token hunter2');
    recordHistory(engine, 's1', '/package settings notes-ext max 7');
    await waitFor(() => expect(getHistory('s1')).toEqual(['/package settings notes-ext max 7']));
    expect(rec).toHaveBeenCalledTimes(1);
  });
});
