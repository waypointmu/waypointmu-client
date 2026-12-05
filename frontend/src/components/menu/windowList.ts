// The app's windows (winlist.go): the main process keeps the list of every window, the help
// window's, Developer Tools' and each popped-out panel's processes included, and sends it as the
// "windows" event on every change. The Windows and Linux menu bar draws it as its Window menu
// (MenuBar.tsx); macOS puts it in the native Window menu.
import { useEffect, useState } from 'react';
import type { WindowEntry } from '../../api/types';
import { useUi } from '../../state/stores';

/** The window list, read at start and replaced by every "windows" event. */
export function useWindowList(): WindowEntry[] {
  const engine = useUi((s) => s.engine);
  const [list, setList] = useState<WindowEntry[]>([]);
  useEffect(() => {
    if (!engine) return undefined;
    let live = true;
    void engine
      .windowList()
      .then((l) => live && setList(l ?? []))
      .catch(() => undefined);
    const off = engine.on('windows', (l) => setList(l ?? []));
    return () => {
      live = false;
      off();
    };
  }, [engine]);
  return list;
}

/** The titles the Window menu shows: one that appears more than once gets a number from its second on. */
export function windowTitles(list: WindowEntry[]): string[] {
  const count = new Map<string, number>();
  for (const w of list) count.set(w.title, (count.get(w.title) ?? 0) + 1);
  const seen = new Map<string, number>();
  return list.map((w) => {
    const t = w.title || 'WaypointMU';
    if ((count.get(w.title) ?? 0) < 2) return t;
    const n = (seen.get(w.title) ?? 0) + 1;
    seen.set(w.title, n);
    return n > 1 ? `${t} ${n}` : t;
  });
}
