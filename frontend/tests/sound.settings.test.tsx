import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SettingsDialog } from '../src/components/dialogs/SettingsDialog';
import { MockEngine } from '../src/api/mock';
import { DEFAULT_SETTINGS } from '../src/api/types';
import { useSettings, useUi } from '../src/state/stores';

describe('Settings: sound', () => {
  it('saves the master volume and a category volume', () => {
    const engine = new MockEngine();
    const save = vi.spyOn(engine, 'saveSettings');
    useUi.setState({ engine });
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS }, loaded: true });
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('tab', { name: 'Sound & media' }));
    fireEvent.change(screen.getByLabelText('Master volume'), { target: { value: '35' } });
    expect(useSettings.getState().settings.soundVolume).toBe(35);
    fireEvent.change(screen.getByLabelText('alert volume'), { target: { value: '10' } });
    expect(useSettings.getState().settings.soundCategoryVolumes).toEqual({ alert: 10 });
    expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ soundVolume: 35 });
  });
});
