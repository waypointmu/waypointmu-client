import { useEffect, useState } from 'react';
import type { AskQuestion } from '../../api/types';
import { useUi } from '../../state/stores';
import { Dialog } from './Dialog';

/**
 * Yes/no questions from the start-up and from scripts (/lib offer, /wpask: waypointmu lang/tf/boot;
 * docs/design/08 "Startup: TF is the boot layer"). One at a time; they queue. Closing the dialog
 * answers no. Questions already waiting when the window loads are fetched with pendingQuestions.
 */
export function AskPromptHost() {
  const engine = useUi((s) => s.engine);
  const [queue, setQueue] = useState<AskQuestion[]>([]);

  useEffect(() => {
    if (!engine) return;
    let live = true;
    const add = (qs: AskQuestion[]): void =>
      setQueue((cur) => [...cur, ...qs.filter((q) => !cur.some((c) => c.id === q.id))]);
    const offAsk = engine.on('wp-ask', (q) => add([q]));
    const offDone = engine.on('wp-answered', (p) => setQueue((cur) => cur.filter((q) => q.id !== p.id)));
    void engine
      .pendingQuestions()
      .then((qs) => live && add(qs))
      .catch(() => undefined);
    return () => {
      live = false;
      offAsk();
      offDone();
    };
  }, [engine]);

  const q = queue[0];
  if (!q) return null;

  const answer = (yes: boolean): void => {
    setQueue((cur) => cur.filter((x) => x.id !== q.id));
    void engine?.answerQuestion(q.id, yes).catch(() => undefined); // already answered elsewhere
  };

  return (
    <Dialog
      key={q.id}
      title={q.title || 'Question'}
      onClose={() => answer(false)}
      footer={
        <>
          <button type="button" onClick={() => answer(false)} data-autofocus={!q.default || undefined}>
            No
          </button>
          <button type="button" className="primary" onClick={() => answer(true)} data-autofocus={q.default || undefined}>
            Yes
          </button>
        </>
      }
    >
      <p>{q.text}</p>
      {(q.details?.length ?? 0) > 0 && (
        <ul className="liblist">
          {q.details!.map((d, i) => (
            <li key={i}>
              <code>{d.trim()}</code>
            </li>
          ))}
        </ul>
      )}
      {queue.length > 1 && <p className="hint">{queue.length - 1} more waiting.</p>}
    </Dialog>
  );
}
