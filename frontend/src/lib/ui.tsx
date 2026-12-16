import type { ComponentType } from 'react';
import type { WorldConfig } from '../api/types';

/** What the World manager gives an extension of it. */
export interface WorldManagerContext {
  /** The names of the player's world groups. */
  groups: readonly string[];
  close(): void;
  /** Opens a saved world in the editor (asking first about unsaved changes). */
  edit(w: WorldConfig): void;
  /** Saves these fields of a saved world; unsaved edits of its other fields stay in the editor. */
  update(id: string, patch: Partial<WorldConfig>): Promise<void>;
}

/** An editor field an extension may lock. */
export type LockableWorldField = 'host' | 'port' | 'tls' | 'encoding' | 'gameType';

/** More in the World manager: a section of the list, a note on a world, a screen of its own. */
export interface WorldManagerExtension {
  /** A hook: true while Screen is shown in place of the list and the editor. */
  useScreen(): boolean;
  Screen: ComponentType<{ ctx: WorldManagerContext }>;
  /** After the player's own groups in the world list. */
  ListSection: ComponentType<{ ctx: WorldManagerContext }>;
  /** At the top of a world's editor. */
  EditorTop: ComponentType<{ ctx: WorldManagerContext; world: WorldConfig }>;
  /** At the top of a saved world's Packages section. */
  PackagesTop?: ComponentType<{ world: WorldConfig }>;
  /** The fields of this world the editor shows disabled. */
  lockedFields(w: WorldConfig): readonly LockableWorldField[];
}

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
  /** Adds to the World manager. */
  worldManager?: WorldManagerExtension;
}

let overrides: UIOverrides = {};

export function setUIOverrides(o: UIOverrides): void {
  overrides = o;
}

export function uiOverrides(): UIOverrides {
  return overrides;
}
