import { useEffect, useState } from 'react';
import type { SessionInfo } from '../../api/types';
import { useSessions, useUi } from '../../state/stores';
import { showConnected } from '../../state/controller';
import { useControllerRef } from '../../state/controller-context';
import { formatTime, humanizeReason } from '../../lib/humanize';
import { isLoopback } from '../../lib/loopback';
import { hostSupport } from '../../lib/host';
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
  const [busy, setBusy] = useState(false);
  const endedCount = useSessions((s) => s.order.filter((id) => s.sessions[id]?.state === 'ended').length);
  // a relay's "localhost" is the relay's own computer: offer this one too (a browser cannot dial
  // raw TCP itself, so the web host has no 'direct' feature)
  const hereToo = !!session.via && isLoopback(session.host) && hostSupport('direct');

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

  const open = async (connect: () => Promise<SessionInfo>): Promise<void> => {
    if (!engine || busy) return;
    setBusy(true);
    setWhy('');
    try {
      const fresh = await connect();
      showConnected(engine, fresh);
      if (fresh.id !== session.id) await controller?.closeEnded(session.id); // the same tab when the world name is the same
    } catch (e) {
      setWhy(String(e).replace(/^Error: /, ''));
    } finally {
      setBusy(false);
    }
  };

  const reconnect = (): Promise<void> =>
    open(() => {
      // a saved world connects as saved now (edits and the keychain password apply); anything else
      // (a quick connect, a /addworld world) reconnects as the world it was, so it logs in again
      const world = session.worldId ? worlds.find((w) => w.id === session.worldId) : undefined;
      return world
        ? engine!.connect({ worldId: world.id, via: session.via || 'direct' })
        : engine!.reconnect(session.id);
    });

  const connectHere = (): Promise<void> =>
    open(() => engine!.connect({ host: session.host, port: session.port, tls: session.tls, via: 'direct' }));

  if (hidden) return null;
  return (
    <div className="endstrip" role="status" data-testid="ended-banner">
      <StatusGlyph status={session.link === 'unreachable' ? 'unreachable' : 'detached'} />
      <span className="what">{humanizeReason(session.endReason)}</span>
      {session.endedAt !== undefined && <span className="dim"> · {formatTime(session.endedAt)}</span>}
      {session.endDetail && <span className="dim detail"> · {session.endDetail}</span>}
      {why && (
        <span className="err why" role="alert" data-testid="reconnect-error">
          {' · '}
          {why}
        </span>
      )}
      <span className="actions">
        <button type="button" disabled={busy} onClick={() => void reconnect()}>
          {busy ? 'Connecting...' : 'Reconnect'}
        </button>
        {hereToo && (
          <button
            type="button"
            disabled={busy}
            title={`Connect to ${session.host}:${session.port} on this computer, without ${session.viaName ?? 'the relay'}`}
            onClick={() => void connectHere()}
          >
            Connect from this computer
          </button>
        )}
        <button type="button" onClick={() => void controller?.closeEnded(session.id)}>
          Close tab
        </button>
        {endedCount > 1 && (
          <button type="button" onClick={() => void controller?.dismissEnded()}>
            Close all ended ({endedCount})
          </button>
        )}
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
