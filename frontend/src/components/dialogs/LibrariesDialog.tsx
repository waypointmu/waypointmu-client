import { useEffect, useState } from 'react';
import { Dialog } from './Dialog';
import { useUi } from '../../state/stores';
import type { EngineAPI, LibStatus } from '../../api/types';
import { isWebApp } from '../../lib/host';
import { BeaconLoader, BrandArt } from '../brand/Brand';

/** What each library is for, in a line. */
const PURPOSE: Record<string, string> = {
  'cairn-tf': "WaypointMU's own TF library: the client's start-up (it offers tf-lib with it)",
  'tf-lib': "TinyFugue's own library: its standard macros, key bindings and help",
  // the on-demand ones (waypointmu 25 4.5) are offered when a feature first needs them, never at start
  'mudlet-lua': "Mudlet's Lua library, for Mudlet packages (offered when one chooses it)",
};

const size = (n: number): string =>
  n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MiB` : n >= 1024 ? `${Math.round(n / 1024)} KiB` : `${n} bytes`;

/**
 * The libraries the client needs but does not contain (waypointmu ruling R6): a notice of what would be
 * downloaded and from where, with consent to download. Not a licence agreement: each library's licence is
 * named so the player knows what they get. The same prompt as wpmu's first run, and the same folder.
 */
export function LibrariesDialog() {
  const engine = useUi((s) => s.engine);
  const [st, setSt] = useState<LibStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    void engine
      ?.libraryStatus()
      .then(setSt)
      .catch((e: unknown) => setErr(String(e)));
  }, [engine]);
  const close = (): void => useUi.getState().openDialog(null);
  const later = (): void => {
    void engine?.declineLibraries().catch(() => undefined);
    close();
  };
  const fetch = async (): Promise<void> => {
    if (!engine) return;
    setBusy(true);
    setErr('');
    try {
      setDone(await engine.fetchLibraries());
    } catch (e) {
      setErr(String(e).replace(/^Error: /, ''));
    } finally {
      setBusy(false);
    }
  };
  const missing = st?.missing ?? [];
  return (
    <Dialog title="Libraries" onClose={close} size="medium">
      <div className="form libraries">
        <BrandArt art="libraries" className="libraries-header" width={640} height={160} />
        {!st && !err && (
          <p aria-busy="true" className="brand-busy">
            <BeaconLoader size={28} label="" /> Looking for the libraries…
          </p>
        )}
        {st && missing.length === 0 && st.absent.length === 0 && !done && <p>Every library is installed.</p>}
        {st && missing.length > 0 && !done && (
          <>
            <p>
              {isWebApp() ? (
                <>WaypointMU needs these libraries, which are not part of the page. They are kept in this browser.</>
              ) : (
                <>
                  WaypointMU needs these libraries, which are not part of the program. They are shared with wpmu
                  and installed under <code>~/.wpmu/libs</code>.
                </>
              )}
            </p>
            <ul className="liblist">
              {missing.map((m) => (
                <li key={m.id}>
                  <strong>
                    {m.id} {m.version}
                  </strong>{' '}
                  <span className="dim">
                    {size(m.size)} · licence {m.licence}
                  </span>
                  <div>{PURPOSE[m.id] ?? ''}</div>
                  <div className="dim small">from {m.url}</div>
                </li>
              ))}
            </ul>
            <p className="dim">
              Each download is checked against the WaypointMU registry&apos;s signature and its SHA-256 before it is
              installed. You can also download them later from{' '}
              {isWebApp() ? (
                <>Scripts &amp; Packages &gt; Libraries</>
              ) : (
                <>
                  Tools &gt; Libraries or with <code>/fetch_libs</code>
                </>
              )}
              .
            </p>
          </>
        )}
        {st && st.absent.length > missing.length && !done && (
          <p className="dim">
            Not in the registry yet: {st.absent.filter((a) => !missing.some((m) => m.id === a)).join(', ')}.
          </p>
        )}
        {done && done.length === 0 && <p>Every library is installed.</p>}
        {done && done.length > 0 && (
          <ul className="liblist">
            {done.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        )}
        {(err || st?.error) && (
          <p role="alert" className="err">
            {err || st?.error}
          </p>
        )}
        <div className="actions">
          {missing.length > 0 && !done ? (
            <>
              <button type="button" onClick={later} disabled={busy}>
                Not now
              </button>
              <button type="button" className="primary" onClick={() => void fetch()} disabled={busy} data-autofocus>
                {busy ? (
                  <>
                    <BeaconLoader size={12} label="" /> Downloading…
                  </>
                ) : (
                  'Download'
                )}
              </button>
            </>
          ) : (
            <button type="button" className="primary" onClick={close} data-autofocus>
              Close
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * At start: open the dialog when cairn-tf, the start-up library, is missing and the player has not said
 * "Not now". With cairn-tf installed, the start-up itself asks about the other libraries (AskPrompt).
 */
export async function checkLibrariesAtStart(engine: EngineAPI): Promise<void> {
  try {
    const st = await engine.libraryStatus();
    if (st.cairn && !st.declined && useUi.getState().dialog === null) useUi.getState().openDialog('libraries');
  } catch {
    /* the registry is out of reach: the output says how to fetch later */
  }
}
