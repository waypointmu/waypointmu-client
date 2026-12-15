// The object editor's entry points (View > Object Editor, the top bar, Cmd/Ctrl-E). The editor
// itself is a package (waypointmu/object-editor-client) with its own screen; the client only knows where
// to ask for it, and says what is wrong while it is not there. /objedit is the engine's.
import { OBJECT_EDITOR, sessionHasModule } from '../lib/modules';
import type { ScreenInfo, SessionInfo } from '../api/types';
import { useSessions, useUi } from '../state/stores';
import { useScreens } from './store';
import { currentShape } from '../gplus/shape';
import { isWebApp } from '../lib/host';

export const NOT_A_MUSH =
  'The Object Editor is for MU* games (PennMUSH, CobraMUSH, TinyMUX, TinyMUSH...). The foreground world is not one, or its type is not known yet.';
export const NOT_INSTALLED =
  'The Object Editor is not installed or not switched on in this world: /package install waypointmu/object-editor-client, or /package -e waypointmu/object-editor-client.';

export const NO_ROOM = 'The Object Editor needs a larger screen than this one.';

/** `arg` is what /objedit would be given. */
export function openObjectEditor(arg = ''): void {
  const ui = useUi.getState();
  const fg = useSessions.getState().fg;
  // a phone or a tablet held upright (web only) has no editor; its entry points are not shown either
  if (currentShape(isWebApp()) !== 'wide') {
    ui.toast('info', NO_ROOM);
    return;
  }
  if (!fg || !sessionHasModule(OBJECT_EDITOR, fg)) {
    ui.toast('info', NOT_A_MUSH);
    return;
  }
  void ui.engine
    ?.openScreen(fg, OBJECT_EDITOR.id, arg)
    .then((found) => {
      if (!found) useUi.getState().toast('info', NOT_INSTALLED);
    })
    .catch((e: unknown) => useUi.getState().toast('error', String(e instanceof Error ? e.message : e)));
}

/** Back to the terminal; the screen keeps what it holds. */
export const closeScreen = (): void => useUi.getState().setView('terminal');

export function toggleObjectEditor(): void {
  if (useUi.getState().view === 'screen') closeScreen();
  else openObjectEditor();
}

export const NOT_OFFERED = 'The Object Editor package is not installed or not switched on in this world.';

/** Does a screen offered by the editor package reach this world? (a client-level one, session "", reaches every world of its families) */
export function editorOffered(offers: ScreenInfo[], s: Pick<SessionInfo, 'id' | 'state' | 'gameFamily'> | undefined): boolean {
  if (!s || s.state === 'ended') return false;
  return offers.some(
    (o) => o.id === OBJECT_EDITOR.id && (o.session === s.id || o.session === '') && (o.families.length === 0 || (!!s.gameFamily && o.families.includes(s.gameFamily))),
  );
}

/** The foreground world has the editor's screen: the package is installed and on, and the game is one it is for. */
export const useEditorOffered = (): boolean => {
  const offers = useScreens((s) => s.offers);
  const fg = useSessions((s) => (s.fg ? s.sessions[s.fg] : undefined));
  return editorOffered(offers, fg);
};
