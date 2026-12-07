import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useUi } from '../../state/stores';
import { showConnected } from '../../state/controller';
import { Dialog, Field } from './Dialog';

/** An address of this computer itself: on a relay it would mean the relay's own machine. */
export function isLoopback(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h);
}

export function QuickConnect() {
  const engine = useUi((s) => s.engine);
  const squatters = useUi((s) => s.squatters);
  const relays = squatters.filter((q) => q.paired);
  const close = (): void => {
    useUi.setState({ quickPrefill: null });
    useUi.getState().openDialog(null);
  };
  const prefill = useUi.getState().quickPrefill;
  const [host, setHost] = useState(prefill?.host ?? '');
  const [port, setPort] = useState(prefill ? String(prefill.port) : '4201');
  const [tls, setTls] = useState(false);
  const [character, setCharacter] = useState('');
  const [password, setPassword] = useState('');
  // where the world opens: '' = this computer, else a relay's id: the default its relay group sets ("Open new
  // worlds on" in the World manager); relays are not configured here (waypointmu docs/design/27)
  const [relayDefault, setOn] = useState('');
  // localhost and 127.x always open here, whatever the default relay is
  const here = isLoopback(host);
  const on = here ? '' : relayDefault;
  const [err, setErr] = useState('');
  const portNum = Number(port);
  const valid = host.trim() !== '' && Number.isInteger(portNum) && portNum > 0 && portNum < 65536;

  useEffect(() => {
    if (!engine) return;
    let live = true;
    void engine
      .connectSettings()
      .then((cs) => {
        if (live && cs.via && useUi.getState().squatters.some((q) => q.id === cs.via && q.paired))
          setOn(cs.via);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [engine]);

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!engine || !valid) return;
    try {
      // with a character, TinyFugue's login hook logs in (and logs in again on Reconnect)
      const info = await engine.connect({
        host: host.trim(),
        port: portNum,
        tls,
        ...(on ? { via: on } : {}),
        ...(!on && character.trim() ? { character: character.trim(), password } : {}),
      });
      close();
      showConnected(engine, info); // the world you connected to is the one in front
    } catch (x) {
      setErr(String(x));
    }
  };

  return (
    <Dialog title="Quick connect" onClose={close}>
      <form onSubmit={(e) => void submit(e)} className="form">
        <Field label="Host">
          <input
            data-autofocus
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder="mush.example.com"
          />
        </Field>
        <Field label="Port">
          <input value={port} inputMode="numeric" onChange={(e) => setPort(e.target.value)} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={tls} onChange={(e) => setTls(e.target.checked)} /> Use TLS
        </label>
        {relays.length > 0 && (
          <p className="hint" data-testid="quick-where">
            {here && relayDefault ? 'This address is this computer, so it ' : ''}
            {here && relayDefault ? 'opens on' : 'Opens on'}{' '}
            {on ? <strong>{relays.find((q) => q.id === on)?.name ?? 'a relay'}</strong> : 'this computer'}.{' '}
            <button
              type="button"
              className="link"
              onClick={() => {
                useUi.setState({ quickPrefill: null });
                useUi.getState().openRelays(on || undefined);
              }}
            >
              Change in the World manager
            </button>
          </p>
        )}
        {on ? (
          <p className="hint">
            The relay holds the connection and keeps it while this computer sleeps. To log in there, define
            the world on the relay (its group in the World manager).
          </p>
        ) : (
          <>
            <Field label="Character (optional)">
              <input value={character} autoComplete="off" onChange={(e) => setCharacter(e.target.value)} />
            </Field>
            <Field label="Password (optional)">
              <input
                type="password"
                value={password}
                autoComplete="off"
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          </>
        )}
        {err && (
          <p role="alert" className="err">
            {err}
          </p>
        )}
        <div className="actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!valid}>
            Connect
          </button>
        </div>
      </form>
    </Dialog>
  );
}
