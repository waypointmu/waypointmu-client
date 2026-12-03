import { useEffect } from 'react';
import { Dialog } from '../dialogs/Dialog';
import { answerConsent, listeningAnywhere, useSpeech } from '../../state/speech';
import { useUi } from '../../state/stores';

/** The one-time question before the microphone opens for the first time (docs/design/18 B2). */
export function SpeechConsentHost() {
  const asking = useSpeech((s) => s.asking);
  const engine = useUi((s) => s.engine);
  if (!asking) return null;
  return (
    <Dialog
      title="Use the microphone?"
      onClose={() => answerConsent(engine, false)}
      footer={
        <>
          <button type="button" onClick={() => answerConsent(engine, false)}>
            Not now
          </button>
          <button type="button" className="primary" onClick={() => answerConsent(engine, true)} autoFocus>
            Allow
          </button>
        </>
      }
    >
      <p>
        WaypointMU will listen to your microphone and turn what you say into text on this computer. Nothing
        you say is sent anywhere.
      </p>
      <p className="hint">You can change this later in Preferences, Input &amp; editor, Speech.</p>
    </Dialog>
  );
}

/** Keeps " (listening)" at the end of the window title while the microphone is open (B2). */
export function useListeningTitle(base: string): void {
  const on = useSpeech(listeningAnywhere);
  useEffect(() => {
    document.title = on ? `${base} (listening)` : base;
  }, [base, on]);
}
