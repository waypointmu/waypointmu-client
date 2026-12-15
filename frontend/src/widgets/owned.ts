// True inside the widget container: GMCP+ and the window manager's frame leave docked widgets to it.
import { createContext, useContext } from 'react';

export const WidgetsOwned = createContext(false);
export const useWidgetsOwned = (): boolean => useContext(WidgetsOwned);
