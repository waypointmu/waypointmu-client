// The Preferences window's model (docs/design/06 "A Preferences window organised like a browser's
// settings"): tabs in four groups, each a list of titled sections of rows; one row is one setting.
import type { ReactNode } from 'react';

export const GROUPS = ['Basics', 'Play', 'Code', 'Safety'] as const;
export type Group = (typeof GROUPS)[number];

/** Where a row's value lives: the same in every world, either (a world may override it), or only per world. */
export type Per = 'global' | 'both' | 'world';

export interface RowDef {
  /** the row's part of its deep link: prefs://<tab>/<id> */
  id: string;
  label: string;
  /** the one-line explanation */
  hint?: string;
  /** setting keys and other words the search matches */
  keys?: string[];
  per?: Per;
  /** world scope: the world's value differs from the global one */
  overridden?: boolean;
  /** world scope: drop the world's value (Reset to global) */
  reset?(): void;
  /** the control, given the id its label points at; absent for a note row */
  control?(id: string): ReactNode;
  /** the control is not one input (a table, buttons): the label does not point at it */
  group?: boolean;
  /** the control takes the row's whole width (a table) */
  wide?: boolean;
  /** a feature that does not exist yet: shown as a short read-only note */
  notYet?: boolean;
}

export interface SectionDef {
  id: string;
  title: string;
  rows: RowDef[];
}

export interface TabDef {
  id: string;
  label: string;
  group: Group;
  sections: SectionDef[];
}

/** The tab ids, in sidebar order (the stable part of every deep link). */
export const TAB_IDS = [
  'general',
  'appearance',
  'display',
  'input',
  'connection',
  'interfaces',
  'sound',
  'scripting',
  'packages',
  'extensions',
  'security',
  'accessibility',
  'advanced',
] as const;
export type TabId = (typeof TAB_IDS)[number];

/** Whether a row matches the search text (label, explanation, setting keys, its section's title). */
export function rowMatches(row: RowDef, section: SectionDef, q: string): boolean {
  if (!q) return true;
  const hay = [row.label, row.hint ?? '', section.title, row.id, ...(row.keys ?? [])]
    .join('\n')
    .toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/** The tab's sections with only the rows that match (sections left empty are dropped). */
export function filterTab(tab: TabDef, q: string): SectionDef[] {
  return tab.sections
    .map((s) => ({ ...s, rows: s.rows.filter((r) => rowMatches(r, s, q)) }))
    .filter((s) => s.rows.length > 0);
}

/** How many rows of the tab match. */
export function countMatches(tab: TabDef, q: string): number {
  return filterTab(tab, q).reduce((n, s) => n + s.rows.length, 0);
}

/** "prefs://security/granted", "security/granted", "security" -> its tab and row. */
export function parseLink(link: string): { tab: TabId | null; row: string } {
  const [t = '', row = ''] = link
    .replace(/^prefs:(\/\/)?/, '')
    .replace(/^\/+/, '')
    .split('/');
  const tab = (TAB_IDS as readonly string[]).includes(t) ? (t as TabId) : null;
  return { tab, row };
}

/** The DOM id of a row (also what a deep link scrolls to). */
export const rowDomId = (tab: string, row: string): string => `prefs-${tab}-${row}`;
