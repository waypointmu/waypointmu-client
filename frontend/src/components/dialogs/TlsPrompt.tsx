import { useEffect, useState } from 'react';
import type { TlsQuestion } from '../../api/types';
import { useUi } from '../../state/stores';
import { showConnected } from '../../state/controller';
import { Dialog } from './Dialog';

/**
 * The refused-certificate dialog (event `tls-refused`, internal/engine/tlscheck.go). TinyFugue never checks a
 * certificate; this client does. Many games use a self-signed certificate, so a refusal shows the certificate's
 * SHA-256 fingerprint and offers: pin it and connect (trust on first use: a different certificate later is
 * refused), connect without checking, or not connect. A saved world keeps the choice (World Manager, Certificate).
 */
export function TlsPromptHost() {
  const engine = useUi((s) => s.engine);
  const [queue, setQueue] = useState<TlsQuestion[]>([]);

  useEffect(() => {
    if (!engine) return;
    return engine.on('tls-refused', (q) => setQueue((cur) => [...cur.filter((c) => c.world !== q.world), q]));
  }, [engine]);

  const q = queue[0];
  if (!q || !engine) return null;

  const drop = (): void => setQueue((cur) => cur.filter((x) => x !== q));
  const trust = (mode: 'pin' | 'insecure'): void => {
    drop();
    void engine
      .trustCertificate(q.world, q.worldId ?? '', mode)
      .then(() => (q.worldId ? engine.connect({ worldId: q.worldId }) : engine.reconnect(q.session)))
      .then((info) => showConnected(engine, info)) // you chose to connect: that world comes to the front
      .catch((e: unknown) =>
        useUi
          .getState()
          .toast('warn', `Could not connect to ${q.world}: ${e instanceof Error ? e.message : String(e)}`),
      );
  };

  const changed = q.reason === 'changed';
  return (
    <Dialog
      key={q.session + q.fingerprint}
      title={changed ? 'Certificate changed' : 'Untrusted certificate'}
      onClose={drop}
      footer={
        <>
          <button type="button" data-autofocus onClick={drop}>
            Cancel
          </button>
          <button type="button" onClick={() => trust('insecure')}>
            Connect insecurely
          </button>
          <button type="button" className="primary" onClick={() => trust('pin')}>
            {changed ? 'Pin the new certificate and connect' : 'Pin and connect'}
          </button>
        </>
      }
    >
      {changed ? (
        <p>
          <strong>Warning:</strong> the TLS certificate of <strong>{q.world}</strong> is not the one you
          pinned. Someone may be intercepting the connection, or the game renewed its certificate. Ask the
          game's staff before you trust the new one.
        </p>
      ) : (
        <p>
          The TLS certificate of <strong>{q.world}</strong> could not be verified
          {q.why ? <> ({q.why})</> : null}. Many games use a self-signed certificate: if this fingerprint is
          the game's, pin it.
        </p>
      )}
      <dl className="perm-facts">
        <dt>World</dt>
        <dd>
          {q.world} ({q.host} {q.port})
        </dd>
        {q.subject && (
          <>
            <dt>Certificate</dt>
            <dd>{q.subject}</dd>
          </>
        )}
        <dt>SHA-256</dt>
        <dd>
          <code className="fingerprint">{q.fingerprint}</code>
        </dd>
        {changed && q.pinned && (
          <>
            <dt>Pinned</dt>
            <dd>
              <code className="fingerprint">{q.pinned}</code>
            </dd>
          </>
        )}
      </dl>
      <p className="hint">
        Pin: this certificate is remembered and a different one is refused. Insecure: no certificate is
        checked for this world (not recommended). Change it later in the World Manager (Certificate).
      </p>
    </Dialog>
  );
}
