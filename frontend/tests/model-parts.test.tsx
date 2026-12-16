// A declared widget's parts: style roles on the shared renderer's nodes.
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TreeView } from '../packages/model-view/src/WindowView';
import { partRoles } from '../packages/model-view/src/widgets/parts';
import type { TreeSnapshot } from '../packages/model-view/src/types';

const tree = (children: unknown[]): TreeSnapshot =>
  ({
    id: 't',
    session: 's',
    surface: { kind: 'dock' },
    root: { id: 'root', widget: 'stack', props: { role: 'widget' }, children },
  }) as unknown as TreeSnapshot;

describe('declared widget parts', () => {
  it('tells style roles from ARIA roles', () => {
    expect(partRoles('card danger')).toEqual(['card', 'danger']);
    expect(partRoles('status')).toEqual([]);
    expect(partRoles(undefined)).toEqual([]);
  });

  it('draws a meter with its label and value, and no ARIA role from the style', () => {
    const { container } = render(
      <TreeView
        activate={() => {}}
        tree={tree([
          { id: 'hp', widget: 'gauge', props: { role: 'health low', text: 'HP', value: 95, max: 500 } },
          { id: 'foe', widget: 'gauge', props: { role: 'foe percent', value: 55, max: 100 } },
          { id: 'b', widget: 'label', props: { role: 'badge', text: 'LV 12' } },
        ])}
      />,
    );
    const hp = container.querySelector('[data-node="hp"]')!;
    expect(hp.classList.contains('mw-r-low')).toBe(true);
    expect(hp.getAttribute('role')).toBe('meter');
    expect(hp.textContent).toContain('95 / 500');
    expect(container.querySelector('[data-node="foe"]')!.textContent).toBe('55%');
    expect(container.querySelector('[data-node="b"]')!.getAttribute('role')).toBeNull();
  });

  it('draws a list of members', () => {
    const rows = [{ name: 'Bram', detail: 'lv 15', value: 190, max: 620 }, { name: 'Tove', away: true }];
    const { container } = render(
      <TreeView activate={() => {}} tree={tree([{ id: 'm', widget: 'list', props: { role: 'members', rows } }])} />,
    );
    const items = container.querySelectorAll('.mw-part-members li');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('190/620');
    expect(items[1].classList.contains('mw-away')).toBe(true);
  });
});
