import { useState } from 'react';
import type { FormEvent } from 'react';
import { useUi } from '../../state/stores';
import { showConnected } from '../../state/controller';
import { Dialog, Field } from './Dialog';

export function QuickConnect() {
  const engine = useUi((s) => s.engine);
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
  const [err, setErr] = useState('');
  const portNum = Number(port);
  const valid = host.trim() !== '' && Number.isInteger(portNum) && portNum > 0 && portNum < 65536;

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!engine || !valid) return;
    try {
      // with a character, TinyFugue's login hook logs in (and logs in again on Reconnect)
      const info = await engine.connect({
        host: host.trim(),
        port: portNum,
        tls,
        ...(character.trim() ? { character: character.trim(), password } : {}),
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
        <Field label="Character (optional)">
          <input value={character} autoComplete="off" onChange={(e) => setCharacter(e.target.value)} />
        </Field>
        <Field label="Password (optional)">
          <input type="password" value={password} autoComplete="off" onChange={(e) => setPassword(e.target.value)} />
        </Field>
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
