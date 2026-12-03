import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AskPromptHost } from '../src/components/dialogs/AskPrompt';
import { MockEngine } from '../src/api/mock';
import { useUi } from '../src/state/stores';

let engine: MockEngine;

beforeEach(() => {
  engine = new MockEngine({ scenario: 'empty' });
  useUi.setState({ engine, worlds: [], dialog: null, prefsTarget: null });
});

describe('Start-up questions (/lib offer, /wpask)', () => {
  it('shows one question at a time with its details; Yes, then closing (no), answer them', async () => {
    const first = engine.ask({
      title: 'Libraries',
      text: 'WaypointMU needs these libraries. Download them now?',
      details: ['tf-lib 5.0.8  178 KiB  licence: GPL', '    from https://example.org/tf-lib'],
      default: true,
    });
    render(<AskPromptHost />);
    // waiting before the window loaded: fetched with pendingQuestions
    const dlg = await screen.findByRole('dialog', { name: 'Libraries' });
    expect(within(dlg).getByText(/Download them now/)).toBeTruthy();
    expect(within(dlg).getByText(/tf-lib 5.0.8/)).toBeTruthy();

    let second = 0;
    act(() => {
      second = engine.ask({ title: 'Library updates', text: 'Install them now?', default: true }).id;
    });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(engine.askAnswers).toEqual([{ id: first.id, yes: true }]));
    // the next one; closing it answers no
    const next = await screen.findByRole('dialog', { name: 'Library updates' });
    fireEvent.click(within(next).getByRole('button', { name: 'No' }));
    await waitFor(() => expect(engine.askAnswers).toContainEqual({ id: second, yes: false }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
