import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { IconPicker } from '../src/widgets/IconPicker';

afterEach(cleanup);

/** The picker with its value held, as the Widget Manager holds it. */
function Harness({ start = '', onSet }: { start?: string; onSet?: (v: string) => void }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <label htmlFor="uw-icon">Icon</label>
      <IconPicker
        id="uw-icon"
        value={value}
        fallback="P"
        onChange={(v) => {
          setValue(v);
          onSet?.(v);
        }}
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

const trigger = (): HTMLElement => screen.getByRole('button', { name: 'Icon' });
const popover = (): HTMLElement => screen.getByRole('dialog', { name: 'Choose an icon' });

describe('the Widget Manager icon picker', () => {
  it('is one button showing the icon, with no row of symbols until it opens', () => {
    render(<Harness start="♥" />);
    expect(trigger().textContent).toBe('♥');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Common' })).toBeNull();
  });

  it('shows the first letter of the name when there is no icon', () => {
    render(<Harness />);
    expect(trigger().textContent).toBe('P');
  });

  it('opens a popover with a search, the category tabs and the typed fallback; choosing a symbol sets it and closes', async () => {
    const seen: string[] = [];
    render(<Harness onSet={(v) => seen.push(v)} />);
    await userEvent.click(trigger());

    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    const pop = popover();
    expect(within(pop).getByRole('searchbox', { name: 'Search symbols' })).toBeTruthy();
    const tabs = within(pop)
      .getAllByRole('tab')
      .map((t) => t.textContent);
    expect(tabs).toEqual(['Common', 'Game', 'Symbols', 'Dingbats', 'Arrows', 'Shapes', 'Technical', 'Letters']);
    expect(within(pop).getByRole('textbox', { name: 'Or type one character' })).toBeTruthy();
    // the search has focus when it opens
    expect(document.activeElement).toBe(within(pop).getByRole('searchbox', { name: 'Search symbols' }));

    await userEvent.click(within(pop).getByRole('tab', { name: 'Game' }));
    const grid = within(pop).getByRole('group', { name: 'Game' });
    const cells = within(grid).getAllByRole('button');
    expect(cells.length).toBeGreaterThan(10);
    await userEvent.click(within(grid).getByRole('button', { name: /♞/ }));

    expect(seen).toEqual(['♞']);
    expect(screen.getByTestId('value').textContent).toBe('♞');
    expect(trigger().textContent).toBe('♞');
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('closes with Escape and returns focus to the button', async () => {
    render(<Harness />);
    await userEvent.click(trigger());
    expect(screen.getByRole('dialog', { name: 'Choose an icon' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(screen.getByTestId('value').textContent).toBe('');
  });

  it('closes when the click is outside it, and a click on the button toggles it', async () => {
    render(
      <>
        <p>elsewhere</p>
        <Harness />
      </>,
    );
    await userEvent.click(trigger());
    await userEvent.click(screen.getByText('elsewhere'));
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();

    await userEvent.click(trigger());
    expect(screen.getByRole('dialog', { name: 'Choose an icon' })).toBeTruthy();
    await userEvent.click(trigger());
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
  });

  it('takes a symbol typed into the fallback field, and Enter closes the popover', async () => {
    render(<Harness />);
    await userEvent.click(trigger());
    const typed = within(popover()).getByRole('textbox', { name: 'Or type one character' });
    await userEvent.type(typed, 'Z');
    expect(screen.getByTestId('value').textContent).toBe('Z');
    await userEvent.keyboard('{Enter}');
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
    expect(trigger().textContent).toBe('Z');
  });

  it('finds a symbol by its code point, and the arrow keys move through the grid to choose with Enter', async () => {
    render(<Harness />);
    await userEvent.click(trigger());
    const pop = popover();
    const search = within(pop).getByRole('searchbox', { name: 'Search symbols' });
    await userEvent.type(search, 'u+2665');
    const grid = within(pop).getByRole('group', { name: 'Symbols matching u+2665' });
    expect(within(grid).getByRole('button', { name: '♥ U+2665' })).toBeTruthy();

    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(within(grid).getByRole('button', { name: '♥ U+2665' }));
    await userEvent.keyboard('{Enter}');
    expect(screen.getByTestId('value').textContent).toBe('♥');
  });

  it('Clear goes back to the first letter', async () => {
    render(<Harness start="♥" />);
    await userEvent.click(trigger());
    await userEvent.click(within(popover()).getByRole('button', { name: 'Clear' }));
    expect(screen.getByTestId('value').textContent).toBe('');
    expect(trigger().textContent).toBe('P');
  });
});
