// View > Script Log...: the Lua and JavaScript errors and warnings the engine sent to the Script log
// (Preferences > Scripting > Errors: "In the Script log window" or "In both"), newest last, live.
import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';
import { useSettings, useUi } from '../../state/stores';
import type { ScriptLogEntry } from '../../api/scripting';
import './prefs/scripting.css';

export function ScriptLogDialog() {
  const engine = useUi((s) => s.engine);
  const where = useSettings((s) => s.settings.scriptErrors ?? 'output');
  const [log, setLog] = useState<ScriptLogEntry[] | null>(null);
  const [err, setErr] = useState('');
  const end = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (!engine) return;
    void engine
      .scriptLog()
      .then(setLog)
      .catch((e: unknown) => setErr(String(e)));
    return engine.on('script-log', (e) =>
      setLog((cur) => (cur ?? []).filter((x) => x.seq !== e.seq).concat(e)),
    );
  }, [engine]);
  useEffect(() => end.current?.scrollIntoView?.({ block: 'end' }), [log]);
  const close = (): void => useUi.getState().openDialog(null);
  const clear = (): void => {
    void engine
      ?.clearScriptLog()
      .then(() => setLog([]))
      .catch((e: unknown) => setErr(String(e)));
  };
  return (
    <Dialog title="Script log" onClose={close} wide>
      <div className="form">
        {where === 'output' && (
          <p className="hint">
            Script errors show in the output now; choose “In the Script log window” or “In both” under{' '}
            <button type="button" onClick={() => useUi.getState().openPrefs('scripting/errors-where')}>
              Preferences &gt; Scripting
            </button>{' '}
            to collect them here.
          </p>
        )}
        {log && log.length === 0 && <p className="hint">No script errors.</p>}
        <ul className="slog-list" aria-label="Script errors">
          {(log ?? []).map((e) => (
            <li key={e.seq} className={e.level === 'warn' ? 'slog-warn' : 'slog-error'}>
              <span className="slog-meta">
                {e.time.slice(11, 19)} {e.world || 'console'} · {e.lang === 'js' ? 'JavaScript' : 'Lua'}
                {e.source ? ` · ${e.source}` : ''} ·{' '}
              </span>
              <span className="slog-level">{e.level === 'warn' ? 'warning' : 'error'}</span>
              {'\n'}
              {e.text}
            </li>
          ))}
          <li ref={end} aria-hidden="true" style={{ border: 0, padding: 0 }} />
        </ul>
        {err && (
          <p role="alert" className="err">
            {err}
          </p>
        )}
        <div className="actions">
          <button type="button" onClick={clear} disabled={!log || log.length === 0}>
            Clear
          </button>
          <button type="button" onClick={close} data-autofocus>
            Close
          </button>
        </div>
      </div>
    </Dialog>
  );
}
