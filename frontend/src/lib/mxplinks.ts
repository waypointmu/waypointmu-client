// MXP and Pueblo links (waypointmu docs/design/10-mxp-pueblo.md). A send link sends its text to the
// world as the player would type it (App.SendLink: through the send boundary, never TinyFugue, so a
// link cannot run a client command); a prompt link puts its text on the input line.
import { insertIntoInput } from '../help/command';
import { useSessions, useUi } from '../state/stores';

export function activateLink(kind: 'send' | 'prompt', text: string): void {
  if (kind === 'prompt') {
    insertIntoInput(text);
    return;
  }
  const engine = useUi.getState().engine;
  const session = useSessions.getState().fg;
  if (!engine || !session) return;
  void engine.sendLink(session, text).catch((e: unknown) => useUi.getState().toast('error', String(e)));
}
