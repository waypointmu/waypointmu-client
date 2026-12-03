import { describe, expect, it } from 'vitest';
import { getTopic } from '../src/help/data';
import { resolveQuery } from '../src/help/lookup';

describe('editor help', () => {
  it('has the editing topic; /help edit is the scripting language /edit command', () => {
    expect(getTopic('editing')).toBeDefined();
    for (const q of ['edit', '/edit']) {
      const r = resolveQuery(q);
      expect(r.kind === 'topic' ? r.id : r.kind, q).toBe('cmd-edit');
    }
    for (const q of ['editor view', 'Object Editor', 'Editing objects and attributes']) {
      const r = resolveQuery(q);
      expect(r.kind === 'topic' ? r.id : r.kind, q).toBe('editing');
    }
  });
  it('says the Object Editor is not available yet', () => {
    expect(getTopic('editing')!.body).toMatch(/not available in the WaypointMU Client yet/);
  });
});
