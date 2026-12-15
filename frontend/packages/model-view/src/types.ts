// The widget-tree model stream from waypointmu (ui.Snapshot / ui.Update / ui.Patch, JSON) and the
// GUI head's window-manager arrangement (front/gui.Layout). Mirrors waypointmu ui/node.go,
// ui/patch.go, ui/wm/arrange.go and front/gui/layout.go; keep 1:1.

export type Value = unknown;

export interface NodeLayout {
  dir?: string;
  x?: string;
  y?: string;
  w?: string;
  h?: string;
  min_w?: string;
  min_h?: string;
  max_w?: string;
  max_h?: string;
  gap?: string;
  pad?: string;
  weight?: number;
  cols?: number;
  overflow?: string;
  collapse?: boolean;
  hidden?: boolean;
  order?: number;
  anchor?: string;
  only?: string[];
  gui?: NodeLayout;
  tui?: NodeLayout;
}

export interface Action {
  command?: string;
  callback?: string;
  args?: Record<string, Value>;
}

export interface Node {
  id: string;
  widget: string;
  props?: Record<string, Value>;
  bind?: Record<string, string>;
  on?: Record<string, Action>;
  layout?: NodeLayout;
  children?: Node[];
}

export interface Surface {
  kind: string;
  dock?: string;
  title?: string;
}

export interface TreeSnapshot {
  id: string;
  /** The attached engine (squatter id) the tree comes from; absent for the local engine's. */
  source?: string;
  owner: string;
  session: string;
  surface: Surface;
  seq: number;
  root: Node | null;
}

export interface Snapshot {
  trees: TreeSnapshot[] | null;
  /** An attached engine's snapshot replaces only that engine's trees; absent: the local engine's. */
  source?: string;
}

export type PatchOp = 'mount' | 'unmount' | 'replace' | 'set_prop' | 'merge_prop' | 'set_layout' | 'insert' | 'remove' | 'bind';

export interface Patch {
  op: PatchOp;
  tree: string;
  node?: string;
  prop?: string;
  value?: Value;
  sub?: Node;
  index?: number;
  layout?: NodeLayout;
  surface?: Surface;
  owner?: string;
  session?: string;
}

export interface Update {
  tree: string;
  seq: number;
  patches: Patch[] | null;
}

/** wm.Rect has no JSON tags: its keys are capitalised. */
export interface Rect {
  X: number;
  Y: number;
  W: number;
  H: number;
}

export interface Placement {
  window: string;
  surface: string; // tile | dock | float | tab | overlay | fullscreen | window
  box: Rect;
  layer: number;
  z: number;
  hidden?: boolean;
  reason?: string;
  tabOf?: string;
  edge?: string; // a docked window's edge (left, right, top, bottom)
  tabs?: string[]; // its slot's windows when it holds several, in order
}

export interface Arrangement {
  head: string;
  screen: string;
  frame: Rect;
  content: Rect;
  windows: Placement[] | null;
  focus?: string;
}

export interface WMTheme {
  name: string;
  roles: Record<string, string> | null;
  fonts?: Record<string, string>;
  shapes?: Record<string, string>;
  sounds?: Record<string, string>;
  states?: Record<string, Record<string, string>>;
  inset: number[];
  narrowInset: number[];
}

export interface HeadInfo {
  id: string;
  front: string;
  w: number;
  h: number;
  screen: string;
  focus?: string;
}

/** front/gui.Layout: one world's window manager arranged for the GUI head. */
export interface Layout {
  session: string;
  head: HeadInfo;
  arrange: Arrangement;
  trees: Record<string, string> | null;
  titles: Record<string, string> | null;
  owners?: Record<string, string> | null;
  frameTree?: string;
  theme: WMTheme;
  state: string;
}

/** What App.Model() returns: the GUI head's copy, for a window that (re)loads. */
export interface ModelState {
  snapshot: Snapshot;
  layouts: Layout[] | null;
}

/** An activation sent back with App.Activate (front/gui.Activation). */
export interface Activation {
  tree: string;
  node: string;
  event: string;
  value?: Value;
  window?: string;
}

/** The console window's id in every world's window manager (wm.ConsoleID). */
export const CONSOLE_WINDOW = 'console';

/** One of a world's panels as the window lists it besides its layout (internal/engine panels.go PanelView). */
export interface PanelView {
  window: string;
  key: string;
  owner: string;
  title: string;
  state: 'shown' | 'hidden' | 'pending' | 'minimised' | string;
  hiddenByUser?: boolean;
  pinned?: boolean;
  attention?: 'activity' | 'request' | 'urgent' | string;
  attentionText?: string;
  count?: number;
  since?: number;
  /** what is drawn around it (wm WindowSpec.Chrome): '' title and edges, 'border' edges, 'title' the title, 'none' nothing */
  chrome?: '' | 'border' | 'title' | 'none' | string;
  /** not movable (a locked adjustable) */
  fixed?: boolean;
  /** not resizable */
  noResize?: boolean;
}

export interface PanelsMsg {
  session: string;
  panels: PanelView[];
}

export interface PoppedPanel {
  session: string;
  window: string;
  title: string;
}
