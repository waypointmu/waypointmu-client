import { useEffect, useState } from 'react';
import type { PackagePrompt } from '../../api/types';
import { useUi } from '../../state/stores';
import { Dialog } from './Dialog';

/** Text prompts from packages (wpmu.dialog.prompt). One at a time; closing the dialog is Cancel. */
export function PackagePromptHost() {
  const engine = useUi((s) => s.engine);
  const [queue, setQueue] = useState<PackagePrompt[]>([]);
  const [text, setText] = useState('');

  useEffect(() => {
    if (!engine) return;
    let live = true;
    const add = (qs: PackagePrompt[]): void =>
      setQueue((cur) => [...cur, ...qs.filter((q) => !cur.some((c) => c.id === q.id))]);
    const offAsk = engine.on('wp-prompt', (q) => add([q]));
    const offDone = engine.on('wp-prompt-answered', (p) => setQueue((cur) => cur.filter((q) => q.id !== p.id)));
    void engine
      .pendingPrompts()
      .then((qs) => live && add(qs))
      .catch(() => undefined);
    return () => {
      live = false;
      offAsk();
      offDone();
    };
  }, [engine]);

  const q = queue[0];
  const id = q?.id;
  const initial = q?.value;
  useEffect(() => {
    setText(initial ?? '');
  }, [id, initial]);
  if (!q) return null;

  const answer = (ok: boolean): void => {
    setQueue((cur) => cur.filter((x) => x.id !== q.id));
    void engine?.answerPrompt(q.id, ok, ok ? text : '').catch(() => undefined); // already answered elsewhere
  };

  return (
    <Dialog
      key={q.id}
      title={q.title || 'Enter text'}
      onClose={() => answer(false)}
      footer={
        <>
          <button type="button" onClick={() => answer(false)}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={() => answer(true)}>
            OK
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          answer(true);
        }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {q.label && <span>{q.label}</span>}
          <input type="text" value={text} onChange={(e) => setText(e.target.value)} data-autofocus aria-label={q.label || q.title} />
        </label>
      </form>
      <p className="hint">Asked by {q.package}</p>
    </Dialog>
  );
}
