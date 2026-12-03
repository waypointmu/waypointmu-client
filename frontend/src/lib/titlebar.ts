import { create } from 'zustand';
import type { Theme } from '../themes/schema';

/*
 * The window's title bar (titlebar.go): which one the window was made with, and the state the page's
 * own title bar follows. html classes: tb-<mode> (system, themed, integrated), os-<os>; mac-titlebar on
 * macOS when the page runs under the traffic lights; win-fullscreen while full screen (the traffic
 * lights are gone, so their room is too). --mac-lights-inset is the room the lights need, measured
 * from the native buttons.
 */

export type TitleBarMode = 'system' | 'themed' | 'integrated';
interface Info {
  mode: TitleBarMode;
  os: string;
  buttons: 'left' | 'right';
  inset: number;
}
interface TitleBarState extends Info {
  known: boolean;
  fullscreen: boolean;
  maximised: boolean;
}

export const useTitleBar = create<TitleBarState>(() => ({
  mode: 'system',
  os: '',
  buttons: 'right',
  inset: 0,
  known: false,
  fullscreen: false,
  maximised: false,
}));

interface GoApp {
  TitleBar?: () => Promise<Info>;
  SetTitleBarColours?: (caption: string, text: string, border: string, dark: boolean) => Promise<void>;
  TitleBarDoubleClick?: () => Promise<void>;
  TitleBarMenu?: () => Promise<void>;
}
interface Rt {
  WindowIsFullscreen?: () => Promise<boolean>;
  WindowIsMaximised?: () => Promise<boolean>;
  WindowMinimise?: () => void;
  WindowToggleMaximise?: () => void;
  Quit?: () => void;
}
const goApp = (): GoApp | undefined =>
  (window as unknown as { go?: { main?: { App?: GoApp } } }).go?.main?.App;
export const wailsRuntime = (): Rt | undefined => (window as unknown as { runtime?: Rt }).runtime;

function applyClasses(s: TitleBarState): void {
  const c = document.documentElement.classList;
  for (const m of ['system', 'themed', 'integrated']) c.toggle(`tb-${m}`, s.known && s.mode === m);
  for (const o of ['darwin', 'windows', 'linux']) c.toggle(`os-${o}`, s.os === o);
  if (s.known && s.os === 'darwin') c.toggle('mac-titlebar', s.mode === 'integrated');
  c.toggle('win-fullscreen', s.fullscreen);
  c.toggle('win-maximised', s.maximised);
  if (s.inset > 0) document.documentElement.style.setProperty('--mac-lights-inset', `${s.inset}px`);
}

/** Ask the app which title bar the window has, then follow full screen and maximise (one check per resize). */
export function initTitleBar(): void {
  const app = goApp();
  if (!app?.TitleBar) return;
  useTitleBar.subscribe(applyClasses);
  void app
    .TitleBar()
    .then((info) => useTitleBar.setState({ ...info, known: true }))
    .catch(() => undefined);
  let t: ReturnType<typeof setTimeout> | undefined;
  const check = (): void => {
    const rt = wailsRuntime();
    void Promise.all([rt?.WindowIsFullscreen?.() ?? false, rt?.WindowIsMaximised?.() ?? false])
      .then(([fullscreen, maximised]) => {
        const s = useTitleBar.getState();
        if (s.fullscreen !== fullscreen || s.maximised !== maximised)
          useTitleBar.setState({ fullscreen, maximised });
        // the traffic lights move when the window leaves full screen: measure again
        if (s.os === 'darwin' && !fullscreen && app.TitleBar)
          void app
            .TitleBar()
            .then(
              (i) => i.inset !== useTitleBar.getState().inset && useTitleBar.setState({ inset: i.inset }),
            );
      })
      .catch(() => undefined);
  };
  window.addEventListener('resize', () => {
    clearTimeout(t);
    t = setTimeout(check, 120);
  });
  check();
}

/** Colour the window frame from the theme (themed frames; the light/dark hint everywhere). */
export function syncTitleBarColours(theme: Theme): void {
  void goApp()
    ?.SetTitleBarColours?.(theme.chrome.panel, theme.chrome.text, theme.chrome.border, theme.kind === 'dark')
    .catch(() => undefined);
}

/** A double-click on an empty part of the title bar: what the system does (zoom, maximise, minimise). */
export function titleBarDoubleClick(): void {
  const app = goApp();
  if (app?.TitleBarDoubleClick) void app.TitleBarDoubleClick().catch(() => undefined);
  else wailsRuntime()?.WindowToggleMaximise?.();
}

/** A right-click on an empty part of the integrated title bar: the window's system menu (Windows). */
export function titleBarMenu(): void {
  void goApp()
    ?.TitleBarMenu?.()
    .catch(() => undefined);
}

/** Whether an element is an empty, draggable part of the title bar (Wails' --wails-draggable: drag). */
export function isTitleBarDrag(el: Element | null): boolean {
  return !!el && getComputedStyle(el).getPropertyValue('--wails-draggable').trim() === 'drag';
}
