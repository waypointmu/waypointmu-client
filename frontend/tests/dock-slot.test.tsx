import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DockHome, DockSlot } from '../src/gplus/dockSlot';

// The input line leaves the pane for the slot and comes back, as the same element.
describe('the input line under a package screen', () => {
  const tree = (slot: HTMLElement | null) => (
    <DockSlot.Provider value={slot}>
      <div data-testid="pane">
        <DockHome>
          <textarea aria-label="line" />
        </DockHome>
      </div>
    </DockSlot.Provider>
  );
  it('moves to the slot and back without losing what is typed', () => {
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    const r = render(tree(null));
    const line = r.getByLabelText('line') as HTMLTextAreaElement;
    expect(r.getByTestId('pane').contains(line)).toBe(true);
    line.value = 'say hello';
    line.focus();
    r.rerender(tree(slot));
    expect(slot.contains(line)).toBe(true);
    expect(line.value).toBe('say hello');
    expect(document.activeElement).toBe(line);
    r.rerender(tree(null));
    expect(r.getByTestId('pane').contains(line)).toBe(true);
    r.unmount();
    slot.remove();
  });
});
