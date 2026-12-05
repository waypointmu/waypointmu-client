// Going round the app's windows (winlist.go): the main window, the help window, Developer Tools and
// every popped-out panel are processes of their own, and the main process keeps the one list of
// them. On macOS Cmd-` and Cmd-Shift-` are taken natively; on Windows and Linux each page takes
// Ctrl-` and Ctrl-Shift-` and asks its process to bring the next or previous window forward.
import { detectPlatform } from './platform';

interface KeyLike {
  code?: string;
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** 1 for Ctrl-` (next window), -1 for Ctrl-Shift-` (previous), 0 for any other key or on macOS. */
export function windowCycleKey(e: KeyLike, mac: boolean): number {
  if (mac || !e.ctrlKey || e.altKey || e.metaKey) return 0;
  if (e.code !== 'Backquote' && e.key !== '`' && e.key !== '~') return 0;
  return e.shiftKey ? -1 : 1;
}

/** Ctrl-` in a child window's page (help, Developer Tools, a panel): cycle calls its process. */
export function installWindowCycleKeys(cycle: (dir: number) => unknown): () => void {
  const mac = detectPlatform() === 'mac';
  const onKey = (e: KeyboardEvent): void => {
    const dir = windowCycleKey(e, mac);
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    void Promise.resolve(cycle(dir)).catch(() => undefined);
  };
  window.addEventListener('keydown', onKey, true);
  return () => window.removeEventListener('keydown', onKey, true);
}
