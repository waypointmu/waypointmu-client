import { useEffect, useMemo, useState } from 'react';
import { Dialog } from './Dialog';
import { ScreenshotEditor } from './ScreenshotEditor';
import { useSessions, useSettings, useUi } from '../../state/stores';
import { buildReport, gatherDiagnostics } from '../../lib/diagnostics';
import {
  CAPTURE_FILE,
  SHOT_TARGETS,
  bugIssueFields,
  bugIssueUrl,
  cropImage,
  describeComplete,
  extrasDefaults,
  fileSize,
  frameInImage,
  loadImage,
  reportFiles,
  useBugDraft,
} from '../../lib/bugreport';
import type { ShotTarget } from '../../lib/bugreport';
import type { BugReportExtras, BugReportInfo, EngineAPI } from '../../api/types';
import { privateDeliveryText } from '../../lib/diaglog';
import { openExternal } from '../../api/wails';
import { useHelp } from '../../help/store';
import './bugreport.css';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const frames = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/**
 * Takes the screenshot: the report closes so it is not in the picture, the chosen dialog (if any) opens,
 * the window is captured (App.CaptureWindow) and, for a dialog, cropped to its frame; then the report
 * comes back with the picture to edit. Runs outside the dialog component, which is unmounted meanwhile.
 */
async function captureFor(engine: EngineAPI, target: ShotTarget): Promise<void> {
  const ui = useUi.getState();
  const draft = useBugDraft.getState();
  draft.set({ capturing: true });
  let error = '';
  try {
    ui.openDialog(target === 'window' ? null : target);
    await frames();
    await sleep(450); // the dialog's first paint and its opening transition
    let frame: DOMRect | null = null;
    if (target !== 'window') {
      frame = document.querySelector('.dialog')?.getBoundingClientRect() ?? null;
      if (!frame) throw new Error('that dialog did not open (it may need a connection first)');
    }
    let url = `data:image/png;base64,${await engine.captureWindow()}`;
    if (frame) {
      const img = await loadImage(url);
      const r = frameInImage(
        { x: frame.left, y: frame.top, w: frame.width, h: frame.height },
        window.innerWidth,
        window.innerHeight,
        img.naturalWidth,
        img.naturalHeight,
      );
      url = await cropImage(url, r);
    }
    useBugDraft.getState().set({ shot: url, shotHistory: [], includeShot: true });
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  } finally {
    useBugDraft.getState().set({ capturing: false, step: 'attach' });
    useUi.getState().openDialog('bugreport');
    if (error) captureError = error;
  }
}

/** The last capture's failure, shown when the dialog comes back (the dialog was closed while it happened). */
let captureError = '';

/** Tools > Report a Bug: describe, choose attachments, review exactly what goes out, then save the zip and open the issue form. */
export function BugReportDialog() {
  const engine = useUi((s) => s.engine);
  const draft = useBugDraft((s) => s.draft);
  const set = useBugDraft((s) => s.set);
  const [info, setInfo] = useState<BugReportInfo | null>(null);
  const [extras, setExtras] = useState<BugReportExtras | null>(null);
  const [diag, setDiag] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState(captureError);
  const [saved, setSaved] = useState<{ path: string; url: string } | null>(null);
  const close = (): void => useUi.getState().openDialog(null);

  useEffect(() => {
    captureError = '';
    void engine
      ?.bugReportInfo()
      .then(setInfo)
      .catch((e: unknown) => setNote(`Could not read the build information: ${e instanceof Error ? e.message : String(e)}`));
  }, [engine]);

  // the optional attachments: the diagnostics log's last day and the DevTools capture
  useEffect(() => {
    let live = true;
    void engine
      ?.bugReportExtras()
      .then((x) => {
        if (!live) return;
        setExtras(x);
        if (!useBugDraft.getState().draft.extrasDefaulted) useBugDraft.getState().set(extrasDefaults(x));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [engine]);

  // the diagnostics report, as Help > Diagnostics shows it, hostnames left out
  useEffect(() => {
    let live = true;
    void (async () => {
      const ui = useUi.getState();
      const sessions = useSessions.getState();
      const d = await gatherDiagnostics({
        engine,
        settings: useSettings.getState().settings,
        squatters: ui.squatters,
        sessions: sessions.order.map((id) => sessions.sessions[id]).filter(Boolean),
        appVersion: await engine?.appVersion().catch(() => ''),
      });
      if (live) setDiag(buildReport(d, { includeHostnames: false }));
    })();
    return () => {
      live = false;
    };
  }, [engine]);

  // anything changed after the review was confirmed needs confirming again
  useEffect(() => setConfirmed(false), [draft]);

  const files = useMemo(() => (info ? reportFiles(draft, info, diag, extras) : []), [draft, info, diag, extras]);
  const fields = useMemo(() => (info ? bugIssueFields(draft, info) : null), [draft, info]);

  if (draft.capturing) return null;

  const save = async (openForm: boolean): Promise<void> => {
    if (!engine || !info) return;
    setNote('Saving...');
    try {
      const path = await engine.saveBugReport(files, true);
      const url = bugIssueUrl(draft, info);
      setSaved({ path, url });
      if (openForm) openExternal(url);
      setNote(
        openForm
          ? `Saved ${path}. The issue form is open in your browser: drag the zip into it.`
          : `Saved ${path}.`,
      );
    } catch (e) {
      setNote(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const help = (): void => {
    useHelp.getState().go({ kind: 'topic', id: 'bugreport-window' });
    useUi.getState().openDialog('help');
  };

  const shotRemove = (): void => set({ shot: null, shotHistory: [], includeShot: false });

  const step = draft.step;
  const footer = (
    <div className="actions bug-actions">
      <span className="bug-note" role="status" aria-live="polite">
        {note}
      </span>
      <button type="button" onClick={help}>
        Help
      </button>
      {step !== 'describe' && (
        <button type="button" onClick={() => set({ step: step === 'review' ? 'attach' : 'describe' })}>
          Back
        </button>
      )}
      {step === 'describe' && (
        <button type="button" className="primary" disabled={!describeComplete(draft)} onClick={() => set({ step: 'attach' })}>
          Next
        </button>
      )}
      {step === 'attach' && (
        <button type="button" className="primary" onClick={() => set({ step: 'review' })}>
          Review
        </button>
      )}
      {step === 'review' && (
        <>
          <button type="button" disabled={!confirmed || !info} onClick={() => void save(false)}>
            Save the zip only
          </button>
          <button type="button" className="primary" disabled={!confirmed || !info} onClick={() => void save(true)}>
            Save and open the issue form
          </button>
        </>
      )}
      <button
        type="button"
        onClick={() => {
          if (saved) useBugDraft.getState().reset();
          close();
        }}
      >
        {saved ? 'Done' : 'Cancel'}
      </button>
    </div>
  );

  return (
    <Dialog title="Report a Bug" onClose={close} wide footer={footer}>
      <ol className="bug-steps" aria-label="Steps">
        <li className={step === 'describe' ? 'on' : ''}>1. Describe</li>
        <li className={step === 'attach' ? 'on' : ''}>2. Attach</li>
        <li className={step === 'review' ? 'on' : ''}>3. Review and send</li>
      </ol>

      {step === 'describe' && (
        <div className="bug-describe">
          <label className="field">
            <span className="lbl">Summary (one line)</span>
            <input
              value={draft.summary}
              onChange={(e) => set({ summary: e.target.value })}
              maxLength={200}
              data-autofocus
              aria-required="true"
            />
          </label>
          <label className="field">
            <span className="lbl">What happened?</span>
            <textarea rows={4} value={draft.what} onChange={(e) => set({ what: e.target.value })} aria-required="true" />
          </label>
          <label className="field">
            <span className="lbl">Steps to reproduce</span>
            <textarea
              rows={4}
              value={draft.steps}
              placeholder={'1. Connect to ...\n2. ...'}
              onChange={(e) => set({ steps: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="lbl">What did you expect?</span>
            <textarea rows={2} value={draft.expected} onChange={(e) => set({ expected: e.target.value })} />
          </label>
          <p className="dim">
            Do not type passwords here. The report is posted on GitHub, where anyone can read it.
          </p>
        </div>
      )}

      {step === 'attach' && (
        <div className="bug-attach">
          <fieldset>
            <legend>
              <label>
                <input type="checkbox" checked={draft.includeDiag} onChange={(e) => set({ includeDiag: e.target.checked })} />{' '}
                Diagnostics report
              </label>
            </legend>
            <p className="dim">
              The same report as Help &gt; Diagnostics: version, system, display, settings with secrets replaced, recent
              problems. No passwords, keys or hostnames. You can read all of it in the next step.
            </p>
          </fieldset>
          <fieldset>
            <legend>
              <label>
                <input
                  type="checkbox"
                  checked={draft.includeDiagLog && !!extras?.diagLog}
                  disabled={!extras?.diagLog}
                  onChange={(e) => set({ includeDiagLog: e.target.checked })}
                />{' '}
                Diagnostics log
              </label>
            </legend>
            <p className="dim">
              {extras?.diagLog
                ? 'The last day of the diagnostics log: errors, warnings, connections, library events and crashes, with passwords, login lines and keys removed. It never holds what you typed or what a game sent. You can read all of it in the next step.'
                : (extras?.diagLogNo ?? 'Looking for the diagnostics log...')}
            </p>
          </fieldset>
          <fieldset>
            <legend>
              <label>
                <input
                  type="checkbox"
                  checked={draft.includeCapture && !!extras?.capture}
                  disabled={!extras?.capture}
                  onChange={(e) => set({ includeCapture: e.target.checked })}
                />{' '}
                DevTools capture
              </label>
            </legend>
            <p className="dim">
              {extras?.capture
                ? `What the game and the client said to each other, as Developer Tools recorded it (${extras.captureFrames.toLocaleString()} frames${extras.recording ? ', recording is on' : ''}). It holds the game's text. Passwords in login lines and GMCP logins are replaced, and what you typed while the game hid your typing was never recorded. You can read the list of frames in the next step.`
                : (extras?.captureNo ?? 'Looking for a DevTools capture...')}
            </p>
          </fieldset>
          <fieldset>
            <legend>
              <label>
                <input
                  type="checkbox"
                  checked={draft.includeShot && !!draft.shot}
                  disabled={!draft.shot}
                  onChange={(e) => set({ includeShot: e.target.checked })}
                />{' '}
                Screenshot
              </label>
            </legend>
            {info && !info.canCapture ? (
              <p className="dim">
                Screenshots of the window are not available on this system yet. You can add a picture in the issue form
                instead.
              </p>
            ) : (
              <>
                <p className="dim">
                  Only if you want one. The report closes for a moment, the window (or the dialog you choose) is
                  captured, and you can crop it and black out anything private before it is saved.
                </p>
                <div className="bug-shot-take">
                  <label>
                    Of{' '}
                    <select
                      value={draft.shotTarget}
                      onChange={(e) => set({ shotTarget: e.target.value as ShotTarget })}
                      aria-label="What to capture"
                    >
                      {SHOT_TARGETS.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="button" disabled={!engine} onClick={() => engine && void captureFor(engine, draft.shotTarget)}>
                    {draft.shot ? 'Take again' : 'Take screenshot'}
                  </button>
                  {draft.shot && (
                    <button type="button" onClick={shotRemove}>
                      Remove screenshot
                    </button>
                  )}
                </div>
                {draft.shot && (
                  <ScreenshotEditor
                    src={draft.shot}
                    canUndo={draft.shotHistory.length > 0}
                    onChange={(next) => set({ shotHistory: [...draft.shotHistory, draft.shot as string], shot: next })}
                    onUndo={() => {
                      const h = draft.shotHistory;
                      if (h.length) set({ shot: h[h.length - 1], shotHistory: h.slice(0, -1) });
                    }}
                  />
                )}
              </>
            )}
          </fieldset>
        </div>
      )}

      {step === 'review' && (
        <div className="bug-review">
          <p>
            Nothing has been saved or sent yet. This is everything the report holds. The zip goes to{' '}
            <code>{info?.folder ?? 'Downloads'}</code>; the issue form opens in your browser, on{' '}
            <code>github.com/{info?.repo}</code>, where you drag the zip in and submit it yourself.
          </p>
          <h4>The issue form, filled in</h4>
          {fields && (
            <table className="bug-fields">
              <tbody>
                {(
                  [
                    ['Title', fields.title],
                    ['Version', fields.version],
                    ['Operating system', fields.os],
                    ['What happened', fields.what],
                    ['Steps', fields.steps],
                    ['Expected', fields.expected],
                  ] as const
                ).map(([k, v]) => (
                  <tr key={k}>
                    <th scope="row">{k}</th>
                    <td>{v || <span className="dim">(empty)</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h4>The zip</h4>
          <ul className="bug-files">
            {files.map((f) => (
              <li key={f.name}>
                <code>{f.name}</code> <span className="dim">{fileSize(f).toLocaleString()} bytes</span>
                {f.text !== undefined ? (
                  <textarea readOnly wrap="off" spellCheck={false} value={f.text} aria-label={f.name} />
                ) : f.name === CAPTURE_FILE ? (
                  <textarea
                    readOnly
                    wrap="off"
                    spellCheck={false}
                    value={extras?.captureList ?? ''}
                    aria-label={`${f.name}: its frames`}
                  />
                ) : (
                  draft.shot && <img className="bug-shot-final" src={draft.shot} alt="The screenshot, as it will be saved" />
                )}
              </li>
            ))}
          </ul>
          {!draft.includeShot && <p className="dim">No screenshot.</p>}
          <p className="bug-public" role="note">
            <strong>The issue is public:</strong> anyone can read it and the files attached to it.{' '}
            {info && privateDeliveryText(info)}
          </p>
          <label className="bug-confirm">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> I have read what
            will be included
          </label>
          {saved && (
            <p>
              <button type="button" onClick={() => openExternal(saved.url)}>
                Open the issue form again
              </button>
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
