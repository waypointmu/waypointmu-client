import { useEffect, useRef, useState } from 'react';
import { getBuffer, useSessions, useUi } from '../../state/stores';
import { connectLine, loginFailed, loginScreen } from '../../lib/logincard';
import type { WorldConfig } from '../../api/types';

type SecretSender = { sendSecret?: (session: string, text: string) => Promise<void> };

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const tail = (session: string) =>
  getBuffer(session)
    .lines.slice(-60)
    .map((l) => ({ seq: l.seq, kind: l.kind, text: l.spans.map((s) => s.s).join('') }));

/**
 * A phone's way in at a connect screen it recognises: character, password, Connect. It stands where the
 * input row is (mobile.css hides the row while it is up). What it sends is neither echoed nor kept in history.
 */
export function LoginCard({ session }: { session: string }) {
  const engine = useUi((s) => s.engine);
  const sender = engine as unknown as SecretSender | null;
  useSessions((s) => s.versions[session] ?? 0);
  const info = useSessions((s) => s.sessions[session]);
  const prompt = useSessions((s) => s.prompts[session] ?? '');
  const [phone, setPhone] = useState(() => document.documentElement.dataset.wpmuForm === 'phone');
  const [handled, setHandled] = useState(-1); // the screen typed at, or answered
  const [tried, setTried] = useState<{ screen: number; after: number } | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [world, setWorld] = useState<WorldConfig | null>(null);
  const self = useRef<HTMLFormElement>(null);
  const promptNow = useRef(prompt);
  promptNow.current = prompt;

  useEffect(() => {
    const root = document.documentElement;
    const read = (): void => setPhone(root.dataset.wpmuForm === 'phone');
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { attributes: true, attributeFilter: ['data-wpmu-form'] });
    return () => mo.disconnect();
  }, []);
  const worldName = info?.name;
  useEffect(() => {
    if (!phone || !engine || !worldName) return;
    let live = true;
    void engine.listWorlds().then(
      (all) => live && setWorld(all.find((w) => w.name === worldName || w.name.replace(/ /g, '_') === worldName) ?? null),
      () => undefined,
    );
    return () => void (live = false);
  }, [phone, engine, worldName]);

  const lines = phone ? tail(session) : [];
  const screen = phone && sender?.sendSecret && info?.state === 'connected' ? loginScreen(lines) : null;
  const refused = !!tried && loginFailed(lines, tried.after);
  const saved = !!world?.login?.hasPassword && !refused;
  const show = !!screen && screen.seq !== handled && (tried?.screen !== screen.seq || refused) && !(saved && !tried);
  useEffect(() => {
    const dock = self.current?.closest('.inputdock');
    if (!show || !dock) return;
    dock.classList.add('phone-login');
    return () => dock.classList.remove('phone-login');
  }, [show]);
  if (!show || !screen || !sender?.sendSecret) return null;

  const say = (text: string): Promise<void> => sender.sendSecret!(session, text);
  const go = async (guest: boolean): Promise<void> => {
    const after = lines.length ? lines[lines.length - 1].seq : 0;
    const who = name.trim();
    const pw = password;
    if (!guest && (!who || !pw)) return;
    setTried({ screen: screen.seq, after });
    setPassword('');
    try {
      if (guest) return await say('connect guest');
      if (screen.kind === 'mush') await say(connectLine(who, pw));
      else {
        await say(who);
        // the password goes only when the game asks for one
        for (let i = 0; ; i++) {
          if (i === 40) return void useUi.getState().toast('error', 'The game did not ask for a password.');
          await wait(250);
          const last = tail(session).filter((l) => l.seq > after);
          if (useSessions.getState().sessions[session]?.remoteEcho || /password/i.test(promptNow.current) || last.some((l) => /password/i.test(l.text))) break;
        }
        await say(pw);
      }
      if (remember && world && engine) {
        await wait(4000);
        if (loginFailed(tail(session), after) || useSessions.getState().sessions[session]?.state !== 'connected') return;
        await engine.saveWorld({ ...world, password: pw, login: { ...world.login, template: world.login?.template || 'connect {name} {password}', charName: who, hasPassword: true } } as WorldConfig);
      }
    } catch (e) {
      setTried(null);
      useUi.getState().toast('error', String(e));
    }
  };

  return (
    <form
      className="phone-login-card"
      ref={self}
      aria-label="Log in"
      onSubmit={(e) => {
        e.preventDefault();
        void go(false);
      }}
    >
      {refused && <p role="alert">That name or password was not accepted.</p>}
      <input name="username" autoComplete="username" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="Character" aria-label="Character" value={name} onChange={(e) => setName(e.target.value)} />
      <input name="password" type="password" autoComplete="current-password" placeholder="Password" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
      {world && (
        <label>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember me
        </label>
      )}
      <div>
        <button type="submit" className="go">Connect</button>
        {screen.kind === 'mush' && (
          <button type="button" onClick={() => void go(true)}>Guest</button>
        )}
        <button type="button" onClick={() => setHandled(screen.seq)}>Type it</button>
      </div>
    </form>
  );
}
