import type { SessionInfo } from '../../api/types';
import { getBuffer, useSessions } from '../../state/stores';
import { humanizeReason } from '../../lib/humanize';
import { isLoopback } from '../../lib/loopback';

/** Says why an ended world's output is empty, instead of showing a blank pane. */
export function EndedNote({ session: s }: { session: SessionInfo }) {
  useSessions((st) => st.versions[s.id]); // lines that arrive later (a relay's replay) take the note away
  if (getBuffer(s.id).last > 0) return null;
  const relay = s.via ? (s.viaName ?? 'the relay') : '';
  const address = `${s.host}:${s.port}`;
  return (
    <div className="endnote" data-testid="ended-note">
      <p>
        {s.endReason === 'connect_failed'
          ? `Nothing was received: the connection to ${address} was never made.`
          : `There is no text to show for this connection. ${humanizeReason(s.endReason)}.`}
      </p>
      {s.endDetail && <p className="dim">{s.endDetail}</p>}
      {relay && isLoopback(s.host) && (
        <p>
          {relay} holds this world, so {s.host} means {relay}'s own computer, not this one.
        </p>
      )}
    </div>
  );
}
