// True inside the widget container: GMCP+ and the window manager's frame leave docked widgets to it.
import { createContext, useContext } from 'react';
import { create } from 'zustand';

export const WidgetsOwned = createContext(false);
export const useWidgetsOwned = (): boolean => useContext(WidgetsOwned);

/** Whether the world's view is held by the widget container (snap regions). The desktop window always
 * is; the browser build turns it off for the shapes that keep a sheet or a column instead. */
export const useWidgetSpace = create<{ on: boolean }>(() => ({ on: true }));
export const setWidgetSpace = (on: boolean): void => useWidgetSpace.setState({ on });
