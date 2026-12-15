import { useEffect, useState } from 'react';
import type { PermAnswer, PermQuestion } from '../../api/types';
import { useUi } from '../../state/stores';
import { Dialog } from './Dialog';
import { isWebApp } from '../../lib/host';

/** What a permission lets a package do, in words (docs/design/06 "Permissions"). */
export function describeCap(cap: string): string {
  const [head, ...rest] = cap.split(':');
  const arg = rest.join(':');
  switch (head) {
    case 'net':
      return `connect to ${arg || 'the network'} (web requests and websockets)`;
    case 'fs':
      return rest[0] === 'write'
        ? `write files in ${rest.slice(1).join(':') || (isWebApp() ? 'files you pick in this browser' : 'a folder you pick')}`
        : `read files in ${rest.slice(1).join(':') || (isWebApp() ? 'files you pick in this browser' : 'a folder you pick')}`;
    case 'notify':
      return isWebApp() ? 'show notifications' : 'show desktop notifications';
    case 'media':
      return 'play sound';
    case 'clipboard':
      return 'put text on the clipboard';
    case 'session':
      return arg === 'send'
        ? 'send commands to the game'
        : arg === 'lines'
          ? 'read the text the game sends'
          : arg === 'capture'
            ? 'send commands to the game quietly and read their answers (neither is shown)'
            : cap;
    case 'input':
      return 'see everything you type, passwords included, and change it, drop it or send something else in its place';
    case 'gmcp':
      return arg === 'supports'
        ? 'add to the GMCP packages the client supports'
        : `read and send GMCP ${arg}`;
    case 'ui':
      return arg === 'client'
        ? 'add menus, toolbars and panes to the client'
        : 'open its own full-screen workspaces';
    case 'store':
      return 'keep its own stored data';
    case 'worlds':
      return 'see and act in every world';
    case 'process':
      return isWebApp() ? 'run a program (not available in the browser)' : 'run a program on this computer';
  }
  return cap;
}

/** The world's name when the question names a saved world by id. */
function worldName(world: string): string {
  const w = useUi.getState().worlds.find((x) => x.id === world || x.name === world);
  return w?.name ?? (world || 'no world');
}

/**
 * The permission prompt (docs/design/06 "How a grant is asked"): one question at a time, naming
 * the world, the package or extension, its signer or "unsigned", the permission and why. Questions
 * queue; one answered elsewhere (another window, /grant) is dropped. Questions already waiting
 * when the window loads are fetched with pendingPermissions.
 */
export function PermissionPromptHost() {
  const engine = useUi((s) => s.engine);
  const [queue, setQueue] = useState<PermQuestion[]>([]);

  useEffect(() => {
    if (!engine) return;
    let live = true;
    const add = (qs: PermQuestion[]): void =>
      setQueue((cur) => [...cur, ...qs.filter((q) => !cur.some((c) => c.id === q.id))]);
    const offAsk = engine.on('perm-ask', (q) => add([q]));
    const offDone = engine.on('perm-answered', (p) => setQueue((cur) => cur.filter((q) => q.id !== p.id)));
    void engine
      .pendingPermissions()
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

  const answer = (a: PermAnswer): void => {
    void engine
      ?.answerPermission(q.id, a)
      .then(() => setQueue((cur) => cur.filter((x) => x.id !== q.id)))
      .catch((e: unknown) => {
        // already answered or gone: drop it rather than ask again
        useUi
          .getState()
          .toast('warn', `Permission answer failed: ${e instanceof Error ? e.message : String(e)}`);
        setQueue((cur) => cur.filter((x) => x.id !== q.id));
      });
  };

  const what = q.kind === 'extension' ? 'extension' : 'package';
  return (
    <Dialog
      key={q.id}
      title="Permission request"
      onClose={() => answer('deny')}
      footer={
        <>
          <button type="button" data-autofocus onClick={() => answer('deny')}>
            Deny
          </button>
          <button type="button" onClick={() => answer('once')}>
            Allow once
          </button>
          <button type="button" className="primary" onClick={() => answer('always')}>
            Always allow in this world
          </button>
          {q.everyWorld && (
            <button type="button" onClick={() => answer('everyworld')}>
              Allow in every world
            </button>
          )}
        </>
      }
    >
      <p>
        The {what} <strong>{q.subject}</strong> in <strong>{worldName(q.world)}</strong> asks to{' '}
        <strong>{q.wording || describeCap(q.cap)}</strong>.
      </p>
      <dl className="perm-facts">
        <dt>World</dt>
        <dd>{worldName(q.world)}</dd>
        <dt>{what === 'extension' ? 'Extension' : 'Package'}</dt>
        <dd>{q.subject}</dd>
        <dt>Signed by</dt>
        <dd>{q.signer ? <code>{q.signer}</code> : 'unsigned'}</dd>
        <dt>Permission</dt>
        <dd>
          <code>{q.cap}</code>
        </dd>
        {q.why && (
          <>
            <dt>Why</dt>
            <dd>{q.why}</dd>
          </>
        )}
      </dl>
      <p className="hint">
        Allow once: until it stops. Always: remembered for this world and this signer (revoke it in
        Preferences, Security). Deny: for this session; it may ask once more next time.
        {queue.length > 1 ? ` ${queue.length - 1} more waiting.` : ''}
      </p>
    </Dialog>
  );
}
