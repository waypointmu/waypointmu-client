// The object editor's entry points (View > Object Editor, the top bar, Cmd/Ctrl-E). The editor
// itself is a package (waypointmu/object-editor) with its own screen; the client only knows where
// to ask for it, and says what is wrong while it is not there. /objedit is the engine's.
import { OBJECT_EDITOR, sessionHasModule } from '../lib/modules';
import { useSessions, useUi } from '../state/stores';

export const NOT_A_MUSH =
  'The Object Editor is for MU* games (PennMUSH, CobraMUSH, TinyMUX, TinyMUSH...). The foreground world is not one, or its type is not known yet.';
export const NOT_INSTALLED =
  'The Object Editor is not installed or not switched on in this world: /package install waypointmu/object-editor, or /package -e waypointmu/object-editor.';

export function openObjectEditor(): void {
  const ui = useUi.getState();
  const fg = useSessions.getState().fg;
  if (!fg || !sessionHasModule(OBJECT_EDITOR, fg)) {
    ui.toast('info', NOT_A_MUSH);
    return;
  }
  void ui.engine
    ?.openScreen(fg, OBJECT_EDITOR.id, '')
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
