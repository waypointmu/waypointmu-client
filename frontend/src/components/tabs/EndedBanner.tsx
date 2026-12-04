import { useEffect, useState } from 'react';
import type { SessionInfo } from '../../api/types';
import { useUi } from '../../state/stores';
import { showConnected } from '../../state/controller';
import { useControllerRef } from '../../state/controller-context';
import { formatTime, humanizeReason } from '../../lib/humanize';
import { StatusGlyph } from '../brand/Brand';

/**
 * The slim strip across the top of an ended world's output: "Disconnected · 10:51 PM · [Reconnect] [Close tab]".
 * The command window below stays usable, as in TinyFugue: `/connect` (or any command) runs there in the world's
 * context, and a reconnect continues in the same tab with its scrollback. Esc hides the strip.
 */
export function EndedBanner({ session }: { session: SessionInfo }) {
  const engine = useUi((s) => s.engine);
  const worlds = useUi((s) => s.worlds);
  const controller = useControllerRef();
  const [hidden, setHidden] = useState(false);
  // why the last Reconnect failed, shown in the strip (a relay too old to reconnect from here says so)
  const [why, setWhy] = useState('');

  // a new disconnect shows the strip again
  useEffect(() => {
    setHidden(false);
    setWhy('');
  }, [session.endedAt]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented && useUi.getState().dialog === null) setHidden(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const reconnect = async (): Promise<void> => {
    if (!engine) return;
    const world = session.worldId ? worlds.find((w) => w.id === session.worldId) : undefined;
    try {
      // a saved world connects as saved now (edits and the keychain password apply); anything else
      // (a quick connect, a /addworld world) reconnects as the world it was, so it logs in again
      const via = session.via || 'direct';
      const fresh = world
        ? await engine.connect({ worldId: world.id, via })
        : await engine.reconnect(session.id);
      showConnected(engine, fresh);
      if (fresh.id !== session.id) await controller?.dismiss(session.id); // the same tab when the world name is the same
    } catch (e) {
      setWhy(String(e).replace(/^Error: /, ''));
    }
  };

  if (hidden) return null;
  return (
    <div className="endstrip" role="status" data-testid="ended-banner">
      <StatusGlyph status={session.link === 'unreachable' ? 'unreachable' : 'detached'} />
      <span className="what">{humanizeReason(session.endReason)}</span>
      {session.endedAt !== undefined && <span className="dim"> · {formatTime(session.endedAt)}</span>}
      {session.endDetail && <span className="dim detail"> · {session.endDetail}</span>}
      {why && (
        <span className="err detail" role="alert" data-testid="reconnect-error">
          {' · '}
          {why}
        </span>
      )}
      <span className="actions">
        <button type="button" onClick={() => void reconnect()}>
          Reconnect
        </button>
        <button type="button" onClick={() => void controller?.dismiss(session.id)}>
          Close tab
        </button>
        <button
          type="button"
          className="x"
          aria-label="Hide (Esc)"
          title="Hide (Esc)"
          onClick={() => setHidden(true)}
        >
          &times;
        </button>
      </span>
    </div>
  );
}
