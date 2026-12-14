import type { SessionInfo } from '../../api/types';
import { getBuffer, useSessions } from '../../state/stores';
import { humanizeReason } from '../../lib/humanize';
import { isLoopback } from '../../lib/loopback';
import { host } from '../../lib/host';

/** Says why an ended world's output is empty, instead of showing a blank pane. */
export function EndedNote({ session: s }: { session: SessionInfo }) {
  useSessions((st) => st.versions[s.id]); // lines that arrive later (a relay's replay) take the note away
  if (getBuffer(s.id).last > 0) return null;
  const relay = s.via ? (s.viaName ?? 'the relay') : '';
  const address = `${s.host}:${s.port}`;
  // With a relay on this computer, 127.0.0.1 is this machine; otherwise it is the relay's machine.
  let localRelay = false;
  try {
    const h = new URL(host()?.relay ?? '').hostname;
    localRelay = h === 'localhost' || h === '127.0.0.1' || h === '::1';
  } catch {
    localRelay = false;
  }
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
          {relay} holds this world, so {s.host} means{' '}
          {localRelay ? 'this computer (your local relay)' : `${relay}'s own computer, not this one`}.
        </p>
      )}
    </div>
  );
}
