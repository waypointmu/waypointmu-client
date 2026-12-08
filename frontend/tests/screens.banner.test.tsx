import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEngine } from '../src/api/mock';
import type { PackageConsent } from '../src/api/mudlet';
import { useUi } from '../src/state/stores';
import { useGplus } from '../src/gplus/store';
import { PackageConsentHost, usePackageConsents } from '../src/components/dialogs/PackageDialogs';
import { ScreensBanner } from '../src/components/tabs/ScreensBanner';

let engine: MockEngine;

const offer: PackageConsent = {
  id: 7,
  world: 'mud',
  session: 'mud',
  title: 'Install "HUD"?',
  lines: [],
  kind: 'mudcpk',
  name: 'game/hud',
  source: 'game:127.0.0.1:4211',
  size: 10,
  offer: true,
};

beforeEach(() => {
  engine = new MockEngine();
  useUi.setState({ engine });
});

afterEach(() => {
  cleanup();
  act(() => {
    useUi.setState({ engine: null, dialog: null });
    usePackageConsents.getState().set([]);
    useGplus.getState().reset();
  });
});

describe('a game’s screens waiting or not installed', () => {
  for (const question of [undefined, 'trust-game']) {
    it(`closing the ${question ?? 'install'} question answers nothing; Review brings it back`, async () => {
      const answer = vi.spyOn(engine, 'answerPackageConsent').mockResolvedValue();
      render(
        <>
          <ScreensBanner sessionId="mud" />
          <PackageConsentHost />
        </>,
      );
      act(() => usePackageConsents.getState().add({ ...offer, question }));
      expect(screen.getByRole('dialog')).toBeTruthy();
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByTestId('screens-waiting').textContent).toContain('This game offers screens');
      await userEvent.click(screen.getByRole('button', { name: 'Review' }));
      expect(screen.getByRole('dialog')).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
      expect(answer).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('button', { name: 'Review' }));
      await userEvent.click(screen.getByRole('button', { name: question ? 'Yes' : 'Yes, install it' }));
      expect(answer).toHaveBeenCalledWith(7, true);
      expect(screen.queryByTestId('screens-waiting')).toBeNull();
    });
  }

  it('says why they were refused, with the button to the setting', async () => {
    render(<ScreensBanner sessionId="mud" />);
    act(() => {
      useGplus.getState().apply({ session: 'mud', refused: { why: 'http', text: 'not an https address' } });
    });
    expect(screen.getByTestId('screens-refused').textContent).toContain('plain http');
    await userEvent.click(screen.getByRole('button', { name: 'Developer mode…' }));
    expect(useUi.getState().prefsTarget).toBe('scripting/developer-mode');
    act(() => {
      useGplus.getState().apply({ session: 'mud' });
    });
    expect(screen.queryByTestId('screens-refused')).toBeNull();
  });
});
