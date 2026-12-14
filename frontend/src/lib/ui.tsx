import type { ComponentType } from 'react';

/**
 * UI overrides a host build may install before rendering <App/>. The browser build lives in the
 * waypointmu-web package and supplies its own forked views here; the desktop build sets none, so
 * the shared client is unchanged.
 */
export interface UIOverrides {
  /** Replaces the menu bar (the web shell's brand button + drawer). */
  TopChrome?: ComponentType;
  /** Replaces the Preferences dialog with a host-specific view. */
  Preferences?: ComponentType;
}

let overrides: UIOverrides = {};

export function setUIOverrides(o: UIOverrides): void {
  overrides = o;
}

export function uiOverrides(): UIOverrides {
  return overrides;
}
