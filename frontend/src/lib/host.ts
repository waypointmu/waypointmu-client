// SPDX-License-Identifier: GPL-3.0-or-later

// The host seam: the shared client asks window.WPMU_HOST (installed by waypointmu-web, the browser
// build's own repo) for anything browser-specific. Every hook is optional; the desktop build has
// no host and keeps its native behavior. This is where the web package overrides behavior it does
// not want to inherit: the engine, menu and Preferences filtering, which world-editor fields to
// hide, the platform look, external links, the clipboard, and (as they are wired) notifications,
// attention, and the badge. Everything web-specific lives in waypointmu-web, not here.
import type { EngineAPI, WorldConfig } from '../api/types';
import type { Platform } from './platform';

export interface HostAdapter {
  /** The relay endpoint (empty: dial wss:// worlds directly). */
  relay?: string;
  /** The worlds the browser build starts with (Typhon Accords first). */
  firstWorlds?: WorldConfig[];
  /** Where a world's password is kept, when not in the OS keychain. */
  passwordHint?: string;
  /** Package Manager actions this host hides (any of 'install-file', 'link', 'data-folder'). */
  hidePackageActions?: string[];
  /** Where installed packages live, as a phrase ("in this browser"); default "on this computer". */
  packagesWhere?: string;

  /** Builds the page's engine, given the shared mock's class as a base. */
  createEngine?(base: unknown): EngineAPI;

  // ---- how the shared UI is presented
  /** The platform look to use (menus, shortcuts); absent: detected from the browser. */
  platform?(): Platform;
  /** Drops desktop-only Preferences tabs/rows (given TabDef[]). */
  filterPrefs?(tabs: unknown[]): unknown[];
  /** Drops desktop-only menu items (given Menu[]). */
  filterMenus?(menus: unknown[]): unknown[];
  /** Whether the browser build hides a world-editor field by id. */
  hideWorldField?(id: string): boolean;

  // ---- host services the UI calls
  openExternal?(url: string): void;
  copyText?(text: string): void | Promise<void>;
  notify?(title: string, body: string, session: string): void;
  requestAttention?(on: boolean): void;
  setBadge?(n: number): void;

  /** Names of features this host has (speech, mudlet, relay, keychain, devtools, updates, ...). */
  features?: string[];
  /** Answers for one feature; overrides `features` when present. */
  supports?(name: string): boolean;
}

export function host(): HostAdapter | null {
  const h = (window as unknown as { WPMU_HOST?: HostAdapter }).WPMU_HOST;
  return h && typeof h === 'object' ? h : null;
}

/** isWebApp: the browser build (a host adapter is installed). */
export function isWebApp(): boolean {
  return host() !== null;
}

/** hostSupport says whether the host has a named feature; the desktop (no host) has them all. */
export function hostSupport(name: string): boolean {
  const h = host();
  if (!h) return true;
  if (h.supports) return h.supports(name);
  return h.features ? h.features.includes(name) : true;
}

/** hostPlatform is the override platform, if the host chose one. */
export function hostPlatform(): Platform | null {
  return host()?.platform?.() ?? null;
}

/** hostOpenExternal asks the host to open a URL; false when it does not handle it. */
export function hostOpenExternal(url: string): boolean {
  const h = host();
  if (!h?.openExternal) return false;
  h.openExternal(url);
  return true;
}

/** hostHidesPackageAction: true on the web, or when the host's hidePackageActions names the action. */
export function hostHidesPackageAction(name: string): boolean {
  if (isWebApp()) return true;
  const l = host()?.hidePackageActions;
  return Array.isArray(l) && l.includes(name);
}

/** packagesWhere: where packages live, for sentences ("on this computer" on the desktop). */
export function packagesWhere(): string {
  const w = host()?.packagesWhere;
  if (typeof w === 'string' && w) return w;
  return isWebApp() ? 'in this browser' : 'on this computer';
}

/** webOr: the web wording on the web, the desktop wording otherwise. */
export function webOr<T>(web: T, desktop: T): T {
  return isWebApp() ? web : desktop;
}
