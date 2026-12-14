// SPDX-License-Identifier: GPL-3.0-or-later

// Preferences filtering for features hidden on every platform (Mudlet for now). The web build's
// own host adapter adds its extra desktop-only filtering on top.
import type { TabDef } from './model';
import { SHOW_MUDLET } from '../../../lib/features';

const HIDDEN_ROWS = new Set(['mudlet-push', 'lua-mode']);

export function applyHiddenFeatures(tabs: TabDef[]): TabDef[] {
  if (SHOW_MUDLET) return tabs;
  return tabs
    .map((t) => ({
      ...t,
      sections: t.sections
        .map((s) => ({ ...s, rows: s.rows.filter((r) => !HIDDEN_ROWS.has(r.id)) }))
        .filter((s) => s.rows.length > 0),
    }))
    .filter((t) => t.sections.length > 0);
}
