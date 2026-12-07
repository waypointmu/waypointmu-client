// Update, Reload, Pin/Unpin, Roll back and Update all on the Package Manager and the World manager.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEngine } from '../src/api/mock';
import { useUi } from '../src/state/stores';
import {
  PackageConsentHost,
  PackageManager,
  usePackageConsents,
  usePkgNav,
} from '../src/components/dialogs/PackageDialogs';
import { WorldPackagesSection } from '../src/components/dialogs/WorldPackagesSection';

let engine: MockEngine;

beforeEach(() => {
  engine = new MockEngine();
  engine.mudlet.addVersionedPackage('mapper', {
    version: '2.0',
    older: ['1.0'],
    next: '3.0',
    worlds: { mud: '2.0', Nexus: '1.0' },
  });
  engine.mudlet.addVersionedPackage('devkit', { version: '0.1', linked: true, worlds: { mud: '0.1' } });
  useUi.setState({ engine });
  usePkgNav.setState({ world: '', selected: '' });
});

afterEach(() => {
  act(() => {
    useUi.setState({ engine: null, dialog: null });
    usePackageConsents.getState().set([]);
  });
});

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

/** The reason a disabled control is described by. */
const reason = (name: string): string =>
  document.getElementById(button(name).getAttribute('aria-describedby') ?? '')?.textContent ?? '';

describe('package version controls', () => {
  it('a package’s page: pin blocks update with the reason, rollback asks and says where it goes', async () => {
    const op = vi.spyOn(engine, 'libraryOp');
    usePkgNav.setState({ selected: 'mapper' });
    render(<PackageManager />);
    const mud = await screen.findByTestId('pkg-version-mud');
    expect(mud.textContent).toContain('mud runs 2.0');
    expect(screen.getByTestId('pkg-version-Nexus').textContent).toContain('Nexus runs 1.0');
    expect(button('Roll back mapper in Nexus').disabled).toBe(true);
    expect(reason('Roll back mapper in Nexus')).toMatch(/No earlier version/);

    await userEvent.click(button('Pin mapper at 2.0'));
    expect(op).toHaveBeenLastCalledWith({ op: 'pin', id: 'mapper', world: 'mud' });
    await waitFor(() => expect(button('Update mapper in mud').disabled).toBe(true));
    expect(reason('Update mapper in mud')).toMatch(/Pinned to 2\.0/);
    expect(screen.getByRole('region', { name: 'Version' }).textContent).toContain('Pinned at 2.0');
    await userEvent.click(within(mud).getByRole('button', { name: 'Unpin mapper' }));
    expect(op).toHaveBeenLastCalledWith({ op: 'pin', arg: 'off', id: 'mapper', world: 'mud' });
    await waitFor(() => expect(button('Update mapper in mud').disabled).toBe(false));

    await userEvent.click(button('Roll back mapper in mud to 1.0'));
    const ask = screen.getByTestId('pkg-ask');
    expect(ask.textContent).toMatch(/from 2\.0 to 1\.0.*pinned at 1\.0.*“\.previous”/);
    expect(op).not.toHaveBeenCalledWith(expect.objectContaining({ op: 'rollback' }));
    await userEvent.click(within(ask).getByRole('button', { name: 'Roll back to 1.0' }));
    expect(op).toHaveBeenLastCalledWith({ op: 'rollback', id: 'mapper', world: 'mud' });
    await waitFor(() => expect(screen.getByTestId('pkg-version-mud').textContent).toContain('mud runs 1.0'));
    expect(within(screen.getByTestId('pkg-version-mud')).getByRole('status').textContent).toMatch(
      /runs version 1\.0/,
    );
  });

  it('an update asks first; declining shows the error, the keyboard works the controls', async () => {
    usePkgNav.setState({ selected: 'mapper' });
    render(
      <>
        <PackageManager />
        <PackageConsentHost />
      </>,
    );
    await screen.findByTestId('pkg-version-mud');
    button('Update mapper in mud').focus();
    await userEvent.keyboard('{Enter}');
    await screen.findByTestId('package-consent');
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    const mud = screen.getByTestId('pkg-version-mud');
    expect((await within(mud).findByRole('alert')).textContent).toMatch(/declined/);
    expect(mud.textContent).toContain('mud runs 2.0');

    button('Update mapper in mud').focus();
    await userEvent.keyboard(' ');
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, install it' }));
    await waitFor(() => expect(screen.getByTestId('pkg-version-mud').textContent).toContain('mud runs 3.0'));
    await userEvent.click(button('Reload mapper in mud'));
    await waitFor(() =>
      expect(screen.getByTestId('pkg-version-mud').textContent).toContain('mapper reloaded'),
    );
  });

  it('the list marks pinned packages and updates all of a world’s', async () => {
    await engine.libraryOp({ op: 'pin', id: 'mapper', world: 'mud' });
    usePkgNav.setState({ world: 'mud' });
    const all = vi.spyOn(engine, 'updateAllPackages');
    render(<PackageManager />);
    const row = await screen.findByTestId('pkg-row-mapper');
    expect(row.textContent).toContain('2.0pinned');
    await userEvent.click(button('Update all in mud'));
    expect(all).toHaveBeenCalledWith('mud');
    const out = await screen.findByRole('list', { name: 'Updates in mud' });
    expect(out.textContent).toMatch(/mapper is pinned to 2\.0/);
    expect(out.textContent).toMatch(/devkit/);
  });

  it('the World manager: each world’s own version, a Version row, a linked folder’s reasons', async () => {
    const op = vi.spyOn(engine, 'libraryOp');
    render(<WorldPackagesSection worldId="mud" />);
    await screen.findByTestId('wm-pkg-devkit');
    expect(screen.queryByTestId('pkg-version-mud')).toBeNull();
    const toggle = button('Version of devkit');
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(button('Update devkit in mud').disabled).toBe(true);
    expect(reason('Update devkit in mud')).toMatch(/linked folder/i);
    expect(button('Pin devkit at 0.1').disabled).toBe(true);
    await userEvent.click(button('Reload devkit in mud'));
    expect(op).toHaveBeenLastCalledWith({ op: 'reload', id: 'devkit', world: 'mud' });
    expect(button('Update all in mud').disabled).toBe(false);
    await userEvent.click(button('Version of mapper'));
    await userEvent.click(button('Pin mapper at 2.0'));
    await waitFor(() => expect(screen.getByTestId('wm-pkg-mapper').textContent).toContain('2.0pinned'));
  });

  it('a package in no world can still be pinned and unpinned', async () => {
    engine.mudlet.addVersionedPackage('shelf', { version: '5' });
    const op = vi.spyOn(engine, 'libraryOp');
    usePkgNav.setState({ selected: 'shelf' });
    render(<PackageManager />);
    await userEvent.click(await screen.findByRole('button', { name: 'Pin at 5' }));
    expect(op).toHaveBeenLastCalledWith({ op: 'pin', id: 'shelf' });
    await userEvent.click(await screen.findByRole('button', { name: 'Unpin' }));
    expect(op).toHaveBeenLastCalledWith({ op: 'pin', id: 'shelf', arg: 'off' });
  });
});
