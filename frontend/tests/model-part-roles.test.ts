// The desktop painter against the shared role vocabulary. widget-roles.json is a copy of
// waypointmu ui/widget-roles.json, compared with the original when an engine checkout is beside this one.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import spec from '../packages/model-view/src/widgets/widget-roles.json';
import { PART_ROLES, partRoles, partWidget } from '../packages/model-view/src/widgets/parts';
import type { Node } from '../packages/model-view/src/types';

test('the painter knows exactly the roles of the spec', () => {
  expect([...PART_ROLES].sort()).toEqual(Object.keys(spec.roles).sort());
});

test('every painted sample is a part here too', () => {
  for (const s of spec.painted) {
    expect(partRoles(s.role), s.role).toEqual(s.role.split(' '));
    if (['gauge', 'list', 'log'].includes(s.widget)) {
      const node = { id: 'n', widget: s.widget, props: { role: s.role } } as unknown as Node;
      expect(partWidget(node), s.role).toBeDefined();
    }
  }
});

test('the copy is the engine\'s file', () => {
  const dir = process.env.WAYPOINTMU ?? resolve(__dirname, '../../../waypointmu');
  const orig = resolve(dir, 'ui/widget-roles.json');
  if (!existsSync(orig)) return;
  expect(readFileSync(resolve(__dirname, '../packages/model-view/src/widgets/widget-roles.json'), 'utf8')).toBe(
    readFileSync(orig, 'utf8'),
  );
});
