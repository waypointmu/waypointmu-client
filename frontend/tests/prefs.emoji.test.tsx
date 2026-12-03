import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettingsDialog } from '../src/components/dialogs/SettingsDialog';
import { MockEngine } from '../src/api/mock';
import { DEFAULT_SETTINGS } from '../src/api/types';
import type { SessionInfo, WorldConfig } from '../src/api/types';
import { useSessions, useSettings, useUi } from '../src/state/stores';
import { resetSpeech, useSpeech } from '../src/state/speech';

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
  cleanup();
  engine = new MockEngine({ scenario: 'empty' });
  useUi.setState({ engine, worlds: [], dialog: 'settings', prefsTarget: null });
  useSessions.setState({ sessions: {}, order: [], fg: null });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS }, loaded: true });
  resetSpeech();
});

const openInput = (): void => {
  render(<SettingsDialog />);
  fireEvent.click(screen.getByRole('tab', { name: 'Input & editor' }));
};

describe('Preferences: emoji', () => {
  it('Emoji shortcodes (on) and typed emoticons (off) are in Input & editor and save at once', () => {
    const save = vi.spyOn(engine, 'saveSettings');
    openInput();
    const emoji = screen.getByLabelText('Emoji shortcodes and picker') as HTMLInputElement;
    const type = screen.getByLabelText('Turn typed emoticons into emoji') as HTMLInputElement;
    expect(emoji.checked).toBe(true);
    expect(type.checked).toBe(false);
    fireEvent.click(type);
    expect(useSettings.getState().settings.emojiType).toBe(true);
    fireEvent.click(emoji);
    expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ emoji: false, emojiType: true });
  });

  it('a world overrides them (on, off, follow)', async () => {
    await engine.saveWorld(nexus);
    useUi.setState({ worlds: [{ ...nexus }] });
    useSessions.setState({
      sessions: { s1: { id: 's1', worldId: 'w7', name: 'Nexus' } as unknown as SessionInfo },
      order: ['s1'],
      fg: 's1',
    });
    const saveWorld = vi.spyOn(engine, 'saveWorld');
    openInput();
    fireEvent.click(screen.getByRole('button', { name: 'This world: Nexus' }));
    fireEvent.click(screen.getByLabelText('Emoji shortcodes and picker'));
    await waitFor(() => expect(saveWorld.mock.calls.at(-1)?.[0]).toMatchObject({ id: 'w7', emoji: 'off' }));
    await waitFor(() => expect(useUi.getState().worlds[0].emoji).toBe('off'));
    const row = document.getElementById('prefs-input-emoji') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Reset to global' }));
    await waitFor(() => expect(useUi.getState().worlds[0].emoji ?? '').toBe(''));
  });
});

describe('Preferences: speech', () => {
  it('is hidden in a build without speech', () => {
    openInput();
    expect(screen.queryByLabelText('Where spoken words go')).toBeNull();
  });

  it('shows where words go, the talk key, the language and the consent in a build with it', () => {
    act(() =>
      useSpeech.setState({
        info: {
          available: true,
          compiled: true,
          backend: 'apple',
          onDevice: true,
          why: '',
          state: 'ready',
          owner: '',
          consent: false,
        },
      }),
    );
    const consent = vi.spyOn(engine, 'speechConsent');
    openInput();
    const route = screen.getByLabelText('Where spoken words go') as HTMLSelectElement;
    expect(route.value).toBe('input');
    fireEvent.change(route, { target: { value: 'send' } });
    expect(useSettings.getState().settings.speechRoute).toBe('send');
    const key = screen.getByLabelText('Talk key') as HTMLInputElement;
    expect(key.value).toBe('F8');
    fireEvent.keyDown(key, { key: 'F9', ctrlKey: true });
    expect(useSettings.getState().settings.speechKey).toBe('C-F9');
    fireEvent.keyDown(key, { key: 'Backspace' });
    expect(useSettings.getState().settings.speechKey).toBe('F8');
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'de-DE' } });
    expect(useSettings.getState().settings.speechLanguage).toBe('de-DE');
    fireEvent.click(screen.getByLabelText('Allow the microphone'));
    expect(useSettings.getState().settings.speechConsent).toBe(true);
    expect(consent).toHaveBeenCalledWith(true);
  });
});
