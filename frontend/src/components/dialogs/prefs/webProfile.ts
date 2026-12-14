// SPDX-License-Identifier: GPL-3.0-or-later

// The browser build's Preferences are filtered by its host adapter (waypointmu-web); the desktop
// build has no host and shows every tab and row.
import type { TabDef } from './model';
import { host } from '../../../lib/host';

export function applyWebProfile(tabs: TabDef[]): TabDef[] {
  const h = host();
  return h?.filterPrefs ? (h.filterPrefs(tabs) as TabDef[]) : tabs;
}
