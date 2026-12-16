// The screens the worlds' packages offer, and what the window asks of the one that is up.
import { create } from 'zustand';
import type { ScreenInfo } from '../api/types';

export interface ScreenRef {
  package: string;
  id: string;
}

export const screenKey = (s: ScreenRef): string => `${s.package} ${s.id}`;

export type ScreenCommand = 'close-tab' | 'undo' | 'redo';

interface ScreensState {
  offers: ScreenInfo[];
  /** the screen the 'screen' view shows */
  current: ScreenRef | null;
  /** the screen shown as a dialog over the game, if one is */
  dialog: ScreenRef | null;
  /** set by ScreenHost: passes a command of the app's menu to the screen that is up */
  command: (name: ScreenCommand) => void;
}

export const useScreens = create<ScreensState>(() => ({ offers: [], current: null, dialog: null, command: () => {} }));

export const resetScreens = (): void => useScreens.setState({ offers: [], current: null, dialog: null, command: () => {} });
