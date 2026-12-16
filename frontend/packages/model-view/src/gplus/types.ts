// The GMCP+ presentation model (waypointmu gplus.Model, JSON). Mirrors waypointmu gplus/model.go;
// keep 1:1.

export interface GpColumn {
  key: string;
  title: string;
}

export interface GpHitInfo {
  ref: string;
  value: string;
  key?: string;
  name?: string;
  hoverFill?: unknown;
  downScale?: string;
  unavailable?: string;
}

export interface GpDrawing {
  package: string;
  art: string;
  target: string;
  state?: unknown;
  hits?: GpHitInfo[];
}

export interface GpNode {
  id: string;
  widget: string;
  asked?: string;
  local?: string;
  anchor?: string;
  /** a viewscreen: the packages whose script may draw it (a hosted window, waypointmu ui/wm) */
  hosts?: string[] | null;
  props?: Record<string, unknown>;
  columns?: GpColumn[];
  events?: string[];
  key?: string;
  name?: string;
  children?: GpNode[];
  slot?: GpScreen;
  drawing?: GpDrawing;
  /** why the game does not serve it ('' or absent: it does) */
  unavailable?: string;
  /** the control does nothing now */
  disabled?: boolean;
}

export interface GpEffect {
  ref: string;
  effect: string;
  period?: number;
  on?: string;
  for?: number;
  static?: boolean;
}

export interface GpTransition {
  ref: string;
  id?: string;
  after?: string;
  on?: string;
  to?: Record<string, unknown>;
  from?: Record<string, unknown>;
  ms?: number;
  ease?: string;
  delay?: number;
  loop?: number;
  yoyo?: boolean;
}

export interface GpStateDecl {
  ref: string;
  on: string;
  set?: Record<string, unknown>;
  ms?: number;
  ease?: string;
  delay?: number;
}

export interface GpScreen {
  region: string;
  package: string;
  view: string;
  id: string;
  title?: string;
  nodes: GpNode[] | null;
  art?: GpDrawing;
  tokens?: Record<string, string>;
  edge?: string[];
  /** Packaged files behind font.body and font.mono; each has a frame `font:<package>/<file>`. */
  fonts?: { token: string; family: string; package: string; file: string }[];
  effects?: GpEffect[];
  transitions?: GpTransition[];
  states?: GpStateDecl[];
  unavailable?: string;
}

export interface GpStyleChoice {
  id: string;
  name: string;
}

export type GpZone = 'left' | 'right' | 'top' | 'bottom' | 'float';

export interface GpWidget {
  id: string;
  package: string;
  name: string;
  zone: GpZone;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  style: string;
  styles: GpStyleChoice[] | null;
  pinned?: boolean;
  collapsed?: boolean;
  titlebar: boolean;
  /** how it is placed comes from the player's choices file, not a package's defaults */
  saved?: boolean;
  textSize?: number;
  opacity?: number;
  locked?: boolean;
  tab?: string;
  window?: boolean;
  content?: GpNode;
  unavailable?: string;
}

export interface GpPanel {
  package: string;
  id: string;
  title: string;
  bind: string;
  data?: unknown;
  unavailable?: string;
}

export interface GpNav {
  package: string;
  name: string;
  title: string;
  active: boolean;
}

export interface GpNotice {
  id: string;
  name: string;
  package: string;
}

export interface GpMotion {
  ms: number;
  ease?: string;
}

export interface GpTextport {
  /** a screen's script raised the text: give the real text pane more of the window */
  expanded?: boolean;
  /** how the screen asks the text to move */
  expand?: GpMotion;
  shrink?: GpMotion;
  node?: string;
  supplied: boolean;
  anchor?: string;
  side?: string;
}

export type GpPresentation = 'immersive' | 'widgets' | 'text';

export interface GpModel {
  rev: number;
  places: unknown[] | null;
  place: { kind?: string; id?: string; label?: string };
  presentation: GpPresentation;
  chosen: GpPresentation;
  available: GpPresentation[] | null;
  screens?: GpScreen[];
  widgets?: GpWidget[];
  panels?: GpPanel[];
  textport: GpTextport;
  nav?: GpNav[];
  notices?: GpNotice[];
}

/** A composed drawing (ui/mudart Frame) with pictures and fonts as data URLs. */
export interface GpFrame {
  viewBox: number[];
  layers: unknown[];
  hits: unknown[];
  boxes: Record<string, number[]>;
  fonts?: { family: string; src: string }[];
}

/** What the player did (gplus.Event). */
export interface GpEvent {
  target: string;
  event: string;
  ref?: string;
  key?: unknown;
  value?: unknown;
  x?: number;
  y?: number;
}
