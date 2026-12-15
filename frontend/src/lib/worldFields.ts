// The fields client-level extensions add to the world dialog (wpmu.worlds.fields.register): pure
// helpers over WorldConfig.ext, keyed "<package id>.<field id>".
import type { WorldConfig, WorldField } from '../api/types';

/** A field's stored value as the control shows it: text for select and text, a boolean for a toggle. */
export function fieldValue(w: Pick<WorldConfig, 'ext'>, f: Pick<WorldField, 'key' | 'type'>): string | boolean {
  const v = w.ext?.[f.key];
  if (f.type === 'toggle') return v === true;
  return typeof v === 'string' ? v : '';
}

/**
 * The world with one field's value set. An empty text and an off toggle remove the key, and an
 * empty ext is dropped, so a world nobody touched stays as it was saved.
 */
export function withFieldValue(
  w: WorldConfig,
  f: Pick<WorldField, 'key' | 'type'>,
  value: string | boolean,
): WorldConfig {
  const ext = { ...(w.ext ?? {}) };
  if (value === '' || value === false) delete ext[f.key];
  else ext[f.key] = value;
  const next = { ...w };
  if (Object.keys(ext).length) next.ext = ext;
  else delete next.ext;
  return next;
}

/** A select's choices with the stored value kept visible when the package no longer offers it. */
export function selectOptions(
  f: Pick<WorldField, 'options'>,
  current: string,
): { value: string; label: string }[] {
  const opts = f.options ?? [];
  if (current === '' || opts.some((o) => o.value === current)) return opts;
  return [...opts, { value: current, label: `${current} (not offered now)` }];
}
