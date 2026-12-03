import type { SessionInfo } from '../../api/types';
import { useSessions, useUi } from '../../state/stores';
import { useControllerRef } from '../../state/controller-context';
import { formatTime, humanizeReason } from '../../lib/humanize';

export function EndedBanner({ session }: { session: SessionInfo }) {
  const engine = useUi((s) => s.engine);
  const worlds = useUi((s) => s.worlds);
  const controller = useControllerRef();

  const reconnect = async (): Promise<void> => {
    if (!engine) return;
    const world = session.worldId ? worlds.find((w) => w.id === session.worldId) : undefined;
    try {
      // a saved world connects as saved now (edits and the keychain password apply); anything else
      // (a quick connect, a /addworld world) reconnects as the world it was, so it logs in again
      const via = session.via || 'direct';
      const fresh = world ? await engine.connect({ worldId: world.id, via }) : await engine.reconnect(session.id);
      // show the world just reconnected BEFORE the ended tab is closed: closing the tab you were on picks whatever sat beside it,
      // and that choice would then be pushed to the engine and win
      useUi.getState().showConsole(false);
      useSessions.getState().setFg(fresh.id);
      if (fresh.id !== session.id) await controller?.dismiss(session.id); // the same tab when the world name is the same
    } catch (e) {
      useUi.getState().toast('error', String(e));
    }
  };

  return (
    <div className="endbar" role="alert" data-testid="ended-banner">
      <div className="msg">
        <strong>{humanizeReason(session.endReason)}.</strong>
        {session.endedAt !== undefined && <span className="dim"> Ended {formatTime(session.endedAt)}.</span>}
        {session.endDetail && <span className="dim"> {session.endDetail}</span>}
        {session.lastText && <div className="last dim">Last text: {session.lastText}</div>}
      </div>
      <div className="actions">
        <button type="button" className="primary" onClick={() => void reconnect()}>
          Reconnect
        </button>
        <button type="button" onClick={() => void controller?.dismiss(session.id)}>
          Dismiss
        </button>
      </div>
    </div>
  );
}
