// The GMCP+ part of the window's contract (app_gplus.go).
import type { GpEvent, GpFrame, GpModel } from '../../packages/model-view/src/gplus';
import type { SoundMsg } from '../audio/engine';

export type { GpEvent, GpFrame, GpModel };

export interface GplusView {
  session: string;
  model?: GpModel;
  /** each drawing's composed picture, by its target */
  frames?: Record<string, string>;
  /** the pictures not sent before */
  art?: Record<string, GpFrame>;
  packages?: string[];
  /** why this connection's game screens were not installed */
  refused?: GplusRefused;
}

export interface GplusRefused {
  why: 'http' | 'declined' | 'off' | 'other';
  text: string;
}

export interface GplusWidgetInfo {
  id: string;
  package: string;
  name: string;
  group?: string;
  default?: boolean;
  zone: string;
  styles: { id: string; name: string }[] | null;
  style: string;
  chosen: boolean;
  pinned?: boolean;
  neverOffer?: boolean;
}

export interface GplusOp {
  op:
    | 'choose'
    | 'remove'
    | 'move'
    | 'resize'
    | 'style'
    | 'options'
    | 'pin'
    | 'view'
    | 'reset'
    | 'resetAll'
    | 'never'
    | 'dismiss'
    | 'editKind'
    | 'show'
    | 'raise'
    | 'shrink';
  id?: string;
  zone?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  index?: number;
  value?: string;
  region?: string;
  view?: string;
  on?: boolean;
  collapsed?: boolean;
  titlebar?: boolean;
  locked?: boolean;
  window?: boolean;
  textSize?: number;
  opacity?: number;
  tab?: string;
}

export interface DeveloperInfo {
  on: boolean;
  warning: string;
}

export interface GplusAPI {
  gplusState(session: string): Promise<GplusView>;
  gplusActivate(session: string, e: GpEvent): Promise<void>;
  gplusKey(session: string, letter: string): Promise<boolean>;
  gplusCatalogue(session: string): Promise<GplusWidgetInfo[]>;
  gplusArrange(session: string, op: GplusOp): Promise<void>;
  gplusWindow(reducedMotion: boolean): Promise<void>;
  /** The web client's window has no room for a whole screen: show widgets, keep the player's choice. */
  gplusCompact?(compact: boolean): Promise<void>;
  developerMode(): Promise<DeveloperInfo>;
  setDeveloperMode(world: string, on: boolean): Promise<void>;
  /** Ends a popped-out panel's window. */
  panelClose(session: string, window: string): Promise<void>;
  /** Takes a popped-out panel's window off the screen, or puts it back where it was. */
  panelHide(session: string, window: string, hidden: boolean): Promise<void>;
}

export interface GplusEvents {
  'gplus.model': GplusView;
  'gplus.sound': SoundMsg;
  'gplus.event': { session: string; name: string };
  'gplus.developer': { on: boolean };
}
