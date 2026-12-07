import { describe, expect, it } from 'vitest';
import { PACKAGE_FILE } from '../src/api/mudlet';

describe('package files dropped on the window', () => {
  it('takes .mudcpk and Mudlet packages for the install question, not text files', () => {
    for (const name of ['vitals.mudcpk', 'VITALS.MUDCPK', 'gui.mpackage', 'a.xml', 'old.wpk'])
      expect(PACKAGE_FILE.test(name), name).toBe(true);
    for (const name of ['notes.txt', 'mudcpk', 'a.mudcpk.txt']) expect(PACKAGE_FILE.test(name), name).toBe(false);
  });
});
