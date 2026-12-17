import { render } from '@testing-library/react';
import { StyledRuns } from '../src/components/output/StyledRuns';

const draw = (...texts: string[]) =>
  render(<StyledRuns runs={texts.map((text) => ({ text, fg: '#8040ff' }))} />).container;

describe('box drawing in output', () => {
  it('boxes the characters that join rows, and | only in a framed row, without changing the text', () => {
    const row = draw('| OOC  a|b ', '│');
    expect(row.textContent).toBe('| OOC  a|b │');
    expect(row.querySelectorAll('.bx[data-b="2502"]')).toHaveLength(3);

    const border = draw('╭─┤ Online ├──╮');
    expect(border.textContent).toBe('╭─┤ Online ├──╮');
    expect([...border.querySelectorAll('.bx')].map((e) => e.textContent)).toEqual(['╭', '─', '┤', '├', '──', '╮']);
    expect(border.querySelectorAll('.bx[data-b$="-cap"]')).toHaveLength(2);

    const prose = draw('type a | b to pipe');
    expect(prose.querySelector('.bx')).toBeNull();
  });
});
