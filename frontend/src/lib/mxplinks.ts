// MXP and Pueblo links (waypointmu docs/design/10-mxp-pueblo.md). A send link sends its text to the
// world as the player would type it (App.SendLink: through the send boundary, never TinyFugue, so a
// link cannot run a client command); a prompt link puts its text on the input line.
import { insertIntoInput } from '../help/command';
import { useSessions, useUi } from '../state/stores';

export function activateLink(kind: 'send' | 'prompt' | 'mudlet', text: string): void {
  if (kind === 'prompt') {
    insertIntoInput(text);
    return;
  }
  const engine = useUi.getState().engine;
  const session = useSessions.getState().fg;
  if (!engine || !session) return;
  // a Mudlet link (echoLink, insertLink: "mudlet:<n>") runs its code in the world's Mudlet layer
  const sent = kind === 'mudlet' ? engine.mudletLink(session, text, 0) : engine.sendLink(session, text);
  void sent.catch((e: unknown) => useUi.getState().toast('error', String(e)));
}
