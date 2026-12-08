// What the application around the renderer provides. Everything is optional: without it, pictures
// that are not data URLs show their alt text, links only raise events, and the built-in widgets are
// drawn.
import { createContext, createElement, type ReactNode } from 'react';
import type { NodeProps } from './NodeView';

export interface ModelHost {
  /** A package file's picture as something an <img> can load (a data or blob URL). The renderer
   * never fetches a URL a package names. */
  resolveImage?(session: string, path: string): string | undefined;
  /** Where to fetch a 3D ship's picture the engine named ("mud3d" widgets; waypointmu ui/mud3d).
   * Without it they show their alternative text. */
  modelPicture?(session: string, picture: string): string | undefined;
  /** A web link (a link widget's href, a run's link), clicked. Ask the player before opening. */
  openLink?(session: string, href: string): void;
  /** A link in console or label runs that is not a web address (Mudlet's "mudlet:<n>"). Return
   * false to have it raised as the node's "link" event instead. */
  runLink?(session: string, link: string): boolean;
  /** Draws a widget instead of the renderer (a code editor, a widget of its own, the game text for
   * textport). Return undefined to keep the built-in drawing. Spread base on the outer element so
   * layout, selection (data-node) and theming still work. */
  renderWidget?(props: NodeProps, base: BaseProps): ReactNode | undefined;
}

export interface BaseProps {
  'data-node': string;
  className: string;
  style: React.CSSProperties;
  title?: string;
  'aria-label'?: string;
  'aria-live'?: 'off' | 'polite' | 'assertive';
  role?: string;
  onContextMenu?: (e: React.MouseEvent) => void;
}

export const HostContext = createContext<ModelHost>({});

export function ModelHostProvider({ host, children }: { host: ModelHost; children: ReactNode }) {
  return createElement(HostContext.Provider, { value: host }, children);
}
