// World menus (waypointmu docs/design/25-package-scope-activation.md 3.6, 5.4): the engine's model
// of the app-wide items and the world in front's (internal/engine/menus.go), kept current by the
// "menus" event. The Windows and Linux menu bar draws it (MenuBar.tsx); macOS draws it natively
// (app_menus.go). Shortcuts of the items are taken here on every platform (a key the native menu
// already took never reaches the page).
import { useEffect, useState } from 'react';
import type { MenuCommand, MenuEntry, MenuModel } from '../../api/types';
import { useUi } from '../../state/stores';

const EMPTY: MenuModel = { focus: '' };

/** The menus model, read at start and replaced by every "menus" event. */
export function useMenuModel(): MenuModel {
  const engine = useUi((s) => s.engine);
  const [model, setModel] = useState<MenuModel>(EMPTY);
  useEffect(() => {
    if (!engine) return undefined;
    let live = true;
    void engine
      .menuModel()
      .then((m) => live && setModel(m))
      .catch(() => undefined);
    const off = engine.on('menus', (m) => setModel(m ?? EMPTY));
    return () => {
      live = false;
      off();
    };
  }, [engine]);
  return model;
}

/** Every command in the model's menus (app-wide, Tools > <world>, the world's own menus). */
export function menuCommands(m: MenuModel): MenuCommand[] {
  const out: MenuCommand[] = [];
  const walk = (es?: MenuEntry[]): void => {
    for (const e of es ?? []) {
      if (e.command) out.push(e.command);
      walk(e.children);
    }
  };
  walk(m.app);
  walk(m.tools ? [m.tools] : []);
  walk(m.top);
  return out;
}

/** Who owns an item, from its hover text ("Show the map (package generic-map in world Achaea)"). */
export function ownerOf(hover = ''): string {
  const m = /\(([^()]*)\)$/.exec(hover);
  return m ? m[1] : hover;
}

const ALIAS: Record<string, string> = {
  escape: 'esc',
  enter: 'return',
  pageup: 'pgup',
  pagedown: 'pgdown',
  delete: 'del',
  insert: 'ins',
};

/** A one-step shortcut in a form to compare ("ctrl+shift+m"); '' for a sequence of steps. */
export function normShortcut(sc: string): string {
  if (!sc || sc.includes(', ')) return '';
  const parts = sc.split('+');
  let key = parts.pop() ?? '';
  if (key === '' && parts.length) key = '+';
  const lk = key.toLowerCase();
  return [...parts.map((p) => p.toLowerCase()), ALIAS[lk] ?? lk].join('+');
}

const NAMED: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Esc',
  Enter: 'Return',
  PageUp: 'PgUp',
  PageDown: 'PgDown',
  Delete: 'Del',
  Insert: 'Ins',
  ' ': 'Space',
  Backspace: 'Backspace',
  Tab: 'Tab',
  Home: 'Home',
  End: 'End',
};

interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/**
 * A keystroke in the shortcut notation (Qt's: on macOS Cmd is "Ctrl" and the Control key "Meta"),
 * or '' for a modifier alone.
 */
export function keyShortcut(e: KeyLike, mac: boolean): string {
  if (['Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph'].includes(e.key)) return '';
  let key = '';
  const code = e.code ?? '';
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^F\d{1,2}$/.test(e.key)) key = e.key;
  else if (NAMED[e.key]) key = NAMED[e.key];
  else if (e.key.length === 1) key = e.key.toUpperCase();
  if (!key) return '';
  const ctrl = mac ? e.metaKey : e.ctrlKey;
  const meta = mac ? e.ctrlKey : e.metaKey;
  const mods = [ctrl && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', meta && 'Meta'].filter(Boolean);
  return [...mods, key].join('+');
}

/** The command a keystroke runs now, if any. */
export function commandForKey(m: MenuModel, e: KeyLike, mac: boolean): MenuCommand | undefined {
  const k = normShortcut(keyShortcut(e, mac));
  if (!k) return undefined;
  return menuCommands(m).find((c) => c.enabled && normShortcut(c.shortcut ?? '') === k);
}

/** Runs the world menus' shortcuts: an app-wide item's, else the world in front's. */
export function useMenuShortcuts(mac: boolean): void {
  const engine = useUi((s) => s.engine);
  const model = useMenuModel();
  useEffect(() => {
    if (!engine || menuCommands(model).every((c) => !c.shortcut)) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (useUi.getState().dialog) return;
      const c = commandForKey(model, e, mac);
      if (!c) return;
      e.preventDefault();
      e.stopPropagation();
      void engine.runMenuItem(c.world ?? '', c.id).catch(() => undefined);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [engine, model, mac]);
}
