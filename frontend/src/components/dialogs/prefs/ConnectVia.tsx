import { useEffect, useState } from 'react';
import { useUi } from '../../../state/stores';

/**
 * Preferences > Connections > "Open new worlds on": this computer (the default) or a paired relay. A plain
 * /connect and Quick connect follow it; /connect -r and -L choose for one connection (waypointmu
 * docs/design/05-forwarding.md, "Relays"). Kept in state.json's gui section.
 */
export function ConnectVia({ id }: { id: string }) {
  const engine = useUi((s) => s.engine);
  const relays = useUi((s) => s.squatters).filter((q) => q.paired);
  const [via, setVia] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!engine) return;
    let live = true;
    void engine
      .connectSettings()
      .then((cs) => live && setVia(cs.via ?? ''))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [engine]);
  const pick = (v: string): void => {
    setVia(v);
    setErr('');
    void engine?.setConnectVia(v).catch((e: unknown) => setErr(String(e)));
  };
  const known = via === '' || relays.some((q) => q.id === via);
  return (
    <span>
      <select id={id} value={via} onChange={(e) => pick(e.target.value)}>
        <option value="">This computer</option>
        {relays.map((q) => (
          <option key={q.id} value={q.id}>
            {q.name} (relay)
          </option>
        ))}
        {!known && <option value={via}>A relay no longer paired</option>}
      </select>
      {err && (
        <span role="alert" className="err">
          {' '}
          {err}
        </span>
      )}
    </span>
  );
}
