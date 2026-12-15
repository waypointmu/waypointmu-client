import { create } from 'zustand';

/*
 * Header preferences kept on this computer (the webview's local storage), not in the engine's
 * settings: 'Always show the menu bar' (Windows and Linux; the application menu is a dropdown behind
 * the WaypointMU pill unless this is on).
 */
const KEY = 'wpmu.chrome.alwaysMenuBar';

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export const useChromePrefs = create<{ alwaysMenuBar: boolean; setAlwaysMenuBar(on: boolean): void }>((set) => ({
  alwaysMenuBar: read(),
  setAlwaysMenuBar: (on) => {
    try {
      window.localStorage.setItem(KEY, on ? '1' : '0');
    } catch {
      /* storage refused: the choice lasts until the window closes */
    }
    set({ alwaysMenuBar: on });
  },
}));
