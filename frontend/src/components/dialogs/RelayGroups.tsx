import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { GAME_TYPES } from '../../lib/modules';
import type { RelayBook, RelayWorld, SquatterConfig, SquatterKind, WorldConfig } from '../../api/types';
import { useSettings, useUi } from '../../state/stores';
import { showConnected } from '../../state/controller';
import { Field } from './Dialog';

/*
 * The World manager's relay groups (waypointmu docs/design/27): every paired relay is a group whose worlds are
 * the ones defined on the relay, live. The group's editor holds the relay's settings and its pairing (they used
 * to be the Relays dialog, Preferences > Relays and Quick connect's relay picker); a relay world's editor edits
 * the relay's own record when this device is the relay's admin, and is read-only (connect only) otherwise.
 */

const errText = (x: unknown): string => (x instanceof Error ? x.message : String(x));

/** The group a relay world without one is listed under. */
export const RELAY_NO_GROUP = 'Ungrouped';

/** A relay's worlds by its groups (worlds without one last); `filter` as the local list's search. */
export function groupRelayWorlds(book: RelayBook | undefined, filter: string): [string, RelayWorld[]][] {
  if (!book) return [];
  const f = filter.trim().toLowerCase();
  const groups = new Map<string, RelayWorld[]>();
  if (!f) for (const g of book.groups) groups.set(g, []);
  for (const w of book.worlds) {
    if (w.temp) continue;
    const g = w.group || RELAY_NO_GROUP;
    if (f && !`${w.name} ${w.host} ${g} ${w.gameType ?? ''}`.toLowerCase().includes(f)) continue;
    groups.set(g, [...(groups.get(g) ?? []), w]);
  }
  return [...groups.entries()].sort(([a], [b]) =>
    a === RELAY_NO_GROUP ? 1 : b === RELAY_NO_GROUP ? -1 : a.localeCompare(b),
  );
}

/** What the relay group says about this device's right to change the relay's worlds. */
export const canEdit = (book: RelayBook | undefined): boolean =>
  !!book && !book.error && book.role === 'admin';

const roleText = (role: RelayBook['role']): string =>
  role === 'admin'
    ? "This device is paired as the relay's admin: it can add, change, rename and delete the relay's worlds."
    : role === 'operator'
      ? "This device is paired as an operator: it connects and uses the relay's worlds, but cannot change them."
      : role === 'viewer'
        ? "This device is paired as a viewer: it watches the relay's worlds, but cannot connect or change them."
        : '';

/** Opens a relay's world in the window (its tab when the relay holds it connected) and closes the dialog. */
export async function openRelayWorld(relay: string, name: string): Promise<void> {
  const engine = useUi.getState().engine;
  if (!engine) return;
  const info = await engine.openRelayWorld(relay, name);
  useUi.getState().openDialog(null);
  showConnected(engine, info);
}

// ---------------------------------------------------------------- pairing

/** What the user picks in "Type": wpmu (the default) is what the WaypointMU Client attaches to; gtf is a tf-squatterd with its own wording. */
type SquatterChoice = SquatterKind | 'gtf';

const defaultPort = (k: SquatterChoice): string => (k === 'squatterd' ? '10327' : '10328');

/**
 * Pairing a relay: "New group... > Relay", or pairing a relay again from its group (`again`: a new code,
 * address or name; the relay keeps its place). Step 1 reads the relay's fingerprint, step 2 trusts it.
 */
export function RelayPairForm({
  again,
  onDone,
  onCancel,
}: {
  again?: SquatterConfig;
  onDone: (id: string) => void;
  onCancel: () => void;
}) {
  const engine = useUi((s) => s.engine);
  const [kind, setKind] = useState<SquatterChoice>(
    again ? (again.flavor === 'gtf' ? 'gtf' : (again.kind ?? 'wpmu')) : 'wpmu',
  );
  const [host, setHost] = useState(again?.host ?? '');
  const [port, setPort] = useState(again ? String(again.port) : '10328');
  const [name, setName] = useState(again?.name ?? '');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<{ id: string; fingerprint: string } | null>(null);
  const [err, setErr] = useState('');

  const pickKind = (k: SquatterChoice): void => {
    // keep a port the user typed; only swap the default of the other kind
    if (port === defaultPort(kind)) setPort(defaultPort(k));
    if ((k === 'gtf' || k === 'wpmu') && host.trim() === '') setHost('localhost');
    setKind(k);
  };
  const pair = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!engine) return;
    try {
      setPending(
        await engine.pairSquatter(
          host.trim(),
          Number(port),
          name.trim() || host.trim(),
          code.trim(),
          kind,
          again?.id ?? '',
        ),
      );
      setErr('');
    } catch (x) {
      setErr(errText(x));
    }
  };
  const confirm = async (accept: boolean): Promise<void> => {
    if (!engine || !pending) return;
    try {
      await engine.confirmSquatter(pending.id, accept);
      const id = pending.id;
      setPending(null);
      useUi.getState().setSquatters(await engine.listSquatters());
      if (accept) onDone(id);
    } catch (x) {
      setErr(errText(x));
    }
  };

  return (
    <div
      className="form grid relaypair"
      aria-label={again ? `Pair ${again.name} again` : 'Pair a relay'}
      role="group"
    >
      <h3 className="wide">{again ? `Pair ${again.name} again` : 'A new relay group: pair a relay'}</h3>
      {!again && (
        <p className="hint wide">
          A relay is a wpmu that keeps your worlds connected while this window is closed:{' '}
          <code>wpmu --headless</code> on a server or this machine. Once paired it is a group here, showing
          the worlds defined on it, and its sessions open as tabs.
        </p>
      )}
      {pending ? (
        <div role="group" aria-label="Confirm fingerprint" className="wide">
          <p>
            {kind === 'wpmu'
              ? 'Compare this with the TLS fingerprint wpmu printed with the pairing code (/pair, or wpmu --pair). Trust it only if they are identical:'
              : kind === 'gtf'
                ? 'Compare this with the TLS fingerprint gtf printed with the pairing code (/pair, or /squatter fingerprint). Trust it only if they are identical:'
                : 'Confirm this is the fingerprint shown by your relay (trust on first use):'}
          </p>
          <code className="fp big" data-testid="fingerprint">
            {pending.fingerprint}
          </code>
          <div className="actions">
            <button type="button" onClick={() => void confirm(false)}>
              Reject
            </button>
            <button type="button" className="primary" data-autofocus onClick={() => void confirm(true)}>
              Trust and pair
            </button>
          </div>
        </div>
      ) : (
        <form className="form grid wide" onSubmit={(e) => void pair(e)} aria-label="Pairing">
          {!again && (
            <Field label="Type">
              <select
                aria-label="Type"
                value={kind}
                onChange={(e) => pickKind(e.target.value as SquatterChoice)}
              >
                <option value="wpmu">wpmu (headless, or with squatter=on)</option>
                <option value="squatterd">squatterd (stand-alone daemon)</option>
                <option value="gtf">gtf (GoTinyFugue)</option>
                <option value="tf-squatterd">TinyFugue (/squat pair)</option>
              </select>
            </Field>
          )}
          <p className="hint wide">
            {kind === 'wpmu'
              ? 'On the machine running wpmu: headless, run wpmu --pair there (it prints a one-time code and the fingerprint); in a wpmu terminal, run /pair (squatter=on). Enter the code. Port 10328 unless you changed squatter_port.'
              : kind === 'gtf'
                ? 'In gtf put /set squatter=on in your .tfrc (or type it), then run /pair and enter the code it shows. You then see all of gtf\u2019s connections and can type and run commands in them. Port 10328 unless you changed squatter_port.'
                : kind === 'tf-squatterd'
                  ? 'In TinyFugue run /squat pair and enter the code it shows. You then see and control all of its connections.'
                  : 'On the machine running squatterd, run squatterd pair and enter the code it shows.'}
          </p>
          <Field label="Name">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={kind === 'gtf' ? 'My gtf' : kind === 'wpmu' ? 'My wpmu' : 'Home server'}
            />
          </Field>
          <Field label="Host">
            <input required value={host} onChange={(e) => setHost(e.target.value)} />
          </Field>
          <Field label="Port">
            <input
              required
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(e.target.value)}
            />
          </Field>
          <Field
            label="Pair code"
            hint={
              again ? 'Only when the relay no longer knows this device (it was unpaired there).' : undefined
            }
          >
            <input
              required={!again}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <div className="actions wide">
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="primary">
              Pair
            </button>
          </div>
        </form>
      )}
      {err && (
        <p role="alert" className="err wide">
          {err}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the relay group's editor

/** A setting every relay shares (kept in Preferences' settings file), shown in each relay group. */
function SharedCheck({
  name,
  label,
  hint,
}: {
  name: 'autoReconnectSquatters' | 'showGagged' | 'tfHideQueries';
  label: string;
  hint: string;
}) {
  const settings = useSettings((s) => s.settings);
  const on = !!settings[name];
  return (
    <label className="check wide" title={hint}>
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          const next = { ...settings, [name]: e.target.checked };
          useSettings.getState().set(next);
          void useUi
            .getState()
            .engine?.saveSettings(next)
            .catch(() => undefined);
        }}
      />{' '}
      {label}
    </label>
  );
}

/** The relay group's settings: where it is, its pairing, this device's role, forget it, open new worlds on it. */
export function RelayGroupEditor({
  relay,
  onForgotten,
  onAddWorld,
}: {
  relay: SquatterConfig;
  onForgotten: () => void;
  onAddWorld: () => void;
}) {
  const engine = useUi((s) => s.engine);
  const book = useUi((s) => s.relayBooks[relay.id]);
  const [via, setVia] = useState('');
  const [again, setAgain] = useState(false);
  const [ask, setAsk] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!engine) return;
    let live = true;
    void engine
      .connectSettings()
      .then((cs) => live && setVia(cs.via ?? ''))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [engine]);
  const refresh = async (): Promise<void> => {
    if (engine) useUi.getState().setSquatters(await engine.listSquatters());
  };
  const setDefault = (on: boolean): void => {
    const v = on ? relay.id : '';
    setVia(v);
    void engine?.setConnectVia(v).catch((x: unknown) => setErr(errText(x)));
  };
  const tf = relay.kind === 'tf-squatterd';

  if (again)
    return (
      <RelayPairForm
        again={relay}
        onCancel={() => setAgain(false)}
        onDone={() => {
          setAgain(false);
          void refresh();
        }}
      />
    );
  return (
    <div className="form grid relaygroup" role="group" aria-label={`${relay.name} settings`}>
      <h3 className="wide">
        {relay.name}{' '}
        <span className="dim">
          {relay.host}:{relay.port}
        </span>{' '}
        {relay.state && (
          <span className={`badge sqstate ${relay.state}`} data-testid={`sqstate-${relay.id}`}>
            {relay.state}
          </span>
        )}
        {tf && (
          <span className="badge" data-testid={`sqkind-${relay.id}`}>
            {relay.flavor === 'gtf' ? 'gtf' : 'TinyFugue'}
            {relay.role ? ` · ${relay.role}` : ''}
          </span>
        )}
      </h3>
      {relay.message && relay.state !== 'connected' && <p className="err wide">{relay.message}</p>}
      {book?.role && <p className="hint wide">{roleText(book.role)}</p>}
      {book?.error && <p className="hint wide">{book.error}</p>}
      {relay.fingerprint && (
        <p className="hint wide">
          Certificate: <code className="fp">{relay.fingerprint}</code>
        </p>
      )}
      <label className="check wide">
        <input
          type="checkbox"
          aria-label={`Open new worlds on ${relay.name}`}
          checked={via === relay.id}
          onChange={(e) => setDefault(e.target.checked)}
        />{' '}
        Open new worlds on {relay.name}
        <span className="hint">
          {' '}
          A plain /connect and Quick connect open worlds here instead of on this computer; /connect -r and -L
          choose for one connection.
        </span>
      </label>
      {tf && relay.flavor !== 'gtf' && relay.paired && (
        <Field label="Triggers run in">
          <select
            aria-label={`Automation for ${relay.name}`}
            value={relay.automation ?? 'tf'}
            onChange={(e) =>
              void engine
                ?.setSquatterAutomation(relay.id, e.target.value as 'tf' | 'client')
                .then(refresh)
                .catch((x: unknown) => setErr(errText(x)))
            }
          >
            <option value="tf">TinyFugue (this app only shows)</option>
            <option value="client">this app (while connected)</option>
          </select>
        </Field>
      )}
      <fieldset className="wm-sec wide">
        <legend>Every relay</legend>
        <SharedCheck
          name="autoReconnectSquatters"
          label="Reconnect to relays automatically"
          hint="After sleep or a network drop."
        />
        <SharedCheck
          name="showGagged"
          label="Show lines TinyFugue gagged"
          hint="Relays that run TinyFugue; the lines are marked, not removed."
        />
        <SharedCheck
          name="tfHideQueries"
          label="Keep the client's own queries off TinyFugue's screen"
          hint="Sends TinyFugue a small script when an admin device connects (needs squat_scripts)."
        />
      </fieldset>
      {ask && (
        <div className="wm-ask wide" role="alertdialog" aria-label="Forget">
          <p>
            Forget {relay.name} on this device? Its worlds keep running there; pair it again to see them here.
          </p>
          <div className="actions">
            <button type="button" onClick={() => setAsk(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="danger"
              onClick={() =>
                void engine
                  ?.removeSquatter(relay.id)
                  .then(async () => {
                    setAsk(false);
                    await refresh();
                    onForgotten();
                  })
                  .catch((x: unknown) => setErr(errText(x)))
              }
            >
              Forget
            </button>
          </div>
        </div>
      )}
      {err && (
        <p role="alert" className="err wide">
          {err}
        </p>
      )}
      <div className="actions wide">
        <button
          type="button"
          className="danger"
          aria-label={`Forget ${relay.name}`}
          onClick={() => setAsk(true)}
        >
          Forget this relay
        </button>
        <button type="button" onClick={() => setAgain(true)}>
          Pair again...
        </button>
        <span className="grow" />
        {relay.paired &&
          relay.state !== 'connected' &&
          relay.state !== 'connecting' &&
          relay.state !== 'refused' && (
            <button
              type="button"
              aria-label={`Reconnect ${relay.name}`}
              onClick={() =>
                void engine
                  ?.reconnectSquatter(relay.id)
                  .then(refresh)
                  .catch((x: unknown) => setErr(errText(x)))
              }
            >
              Reconnect
            </button>
          )}
        {canEdit(book) && (
          <button type="button" className="primary" onClick={onAddWorld}>
            Add a world on {relay.name}
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- a relay world's editor

const blankRelayWorld = (group?: string): RelayWorld => ({
  name: '',
  host: '',
  port: '4201',
  passSet: false,
  group: group && group !== RELAY_NO_GROUP ? group : undefined,
});

/** What is wrong with a relay world before it is sent ('' = nothing); the relay checks again. */
export function validateRelayWorld(w: RelayWorld, others: readonly RelayWorld[], was: string): string {
  const name = w.name.trim();
  if (!name) return 'Give the world a name.';
  if (/[\s"'\\;%]/.test(name) || name.startsWith('(') || name.startsWith('/'))
    return 'A relay world name has no spaces, quotes, ; % \\ and does not start with ( or /.';
  if (name.toLowerCase() === 'default')
    return '"default" is the name TinyFugue keeps for the defaults of every world.';
  if (
    others.some(
      (o) => o.name.toLowerCase() === name.toLowerCase() && o.name.toLowerCase() !== was.toLowerCase(),
    )
  )
    return `A world named "${name}" exists on the relay already.`;
  if (!w.host.trim()) return "Give the game's host name or address.";
  if (/\s/.test(w.host.trim())) return 'The host cannot contain spaces.';
  const p = Number(w.port);
  if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(w.port) && (!Number.isInteger(p) || p < 1 || p > 65535))
    return 'The port is a number from 1 to 65535 (or a service name).';
  if (/["\\]/.test(w.group ?? '')) return 'The group cannot contain quotes or backslashes.';
  return '';
}

/**
 * A relay's world: the relay's own record, edited there (admin), or read-only with Connect. `name` null is
 * a new world. Saving a renamed world renames it live on the relay first, then saves the rest.
 */
export function RelayWorldEditor({
  relay,
  name,
  group,
  localGroups,
  onSaved,
  onDeleted,
}: {
  relay: SquatterConfig;
  name: string | null;
  group?: string;
  localGroups: readonly string[];
  onSaved: (name: string) => void;
  onDeleted: () => void;
}) {
  const engine = useUi((s) => s.engine);
  const book = useUi((s) => s.relayBooks[relay.id]);
  const current =
    name === null ? undefined : book?.worlds.find((w) => w.name.toLowerCase() === name.toLowerCase());
  const [draft, setDraft] = useState<RelayWorld>(() => current ?? blankRelayWorld(group));
  const [orig, setOrig] = useState<RelayWorld | undefined>(current);
  const [password, setPassword] = useState('');
  const [save, setSave] = useState(true);
  const [shortcutGroup, setShortcutGroup] = useState(localGroups[0] ?? '');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [ask, setAsk] = useState(false);
  const editable = canEdit(book);
  const dirty = JSON.stringify(draft) !== JSON.stringify(orig ?? blankRelayWorld(group)) || password !== '';

  // the relay changed the world (another window, its terminal): follow it unless the editor has changes
  useEffect(() => {
    if (!current || (orig && current.rev === orig.rev && current.name === orig.name)) return;
    if (!dirty || !orig) {
      setDraft(current);
      setOrig(current);
    } else {
      setNote(
        `${current.name} was changed on ${relay.name} meanwhile: saving would be refused, so reopen it to see it.`,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the relay's record only
  }, [current?.rev, current?.name]);

  const set = <K extends keyof RelayWorld>(k: K, v: RelayWorld[K]): void =>
    setDraft((d) => ({ ...d, [k]: v }));

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!engine || !editable) return;
    const w: RelayWorld = {
      ...draft,
      name: draft.name.trim(),
      host: draft.host.trim(),
      group: draft.group?.trim() || undefined,
    };
    const bad = validateRelayWorld(w, book?.worlds ?? [], orig?.name ?? '');
    if (bad) return setErr(bad);
    try {
      let base = orig?.rev ?? 0;
      if (orig && orig.name !== w.name) {
        const ch = await engine.renameRelayWorld(relay.id, {
          name: orig.name,
          newName: w.name,
          baseRev: base,
          save,
        });
        base = ch.world?.rev ?? base;
      }
      const ch = await engine.putRelayWorld(relay.id, {
        world: w,
        baseRev: base,
        ...(password ? { password } : {}),
        save,
      });
      setErr('');
      setPassword('');
      const now = ch.world ?? w;
      setDraft(now);
      setOrig(now);
      setNote(`Saved ${now.name} on ${relay.name}.`);
      onSaved(now.name);
    } catch (x) {
      setErr(errText(x));
    }
  };
  const remove = async (): Promise<void> => {
    if (!engine || !orig) return;
    try {
      await engine.deleteRelayWorld(relay.id, { name: orig.name, baseRev: orig.rev ?? 0, save });
      onDeleted();
    } catch (x) {
      setErr(errText(x));
    }
  };
  const connect = (): void => {
    if (!orig) return;
    void openRelayWorld(relay.id, orig.name).catch((x: unknown) => setErr(errText(x)));
  };
  const shortcut = async (): Promise<void> => {
    if (!engine || !orig) return;
    const port = Number(orig.port);
    const w: WorldConfig = {
      id: '',
      name: orig.name,
      group: shortcutGroup || undefined,
      host: orig.host,
      port: Number.isInteger(port) && port > 0 ? port : 23,
      tls: !!orig.tls,
      tlsVerify: 'strict',
      encoding: 'utf-8',
      via: relay.id,
      relayWorld: orig.name,
    };
    try {
      await engine.saveWorld(w);
      useUi.getState().setWorlds(await engine.listWorlds());
      setNote(`A shortcut to ${orig.name} on ${relay.name} is in ${shortcutGroup || 'your worlds'}.`);
    } catch (x) {
      setErr(errText(x));
    }
  };

  return (
    <form className="form grid" onSubmit={(e) => void submit(e)} aria-label="Edit relay world" noValidate>
      <h3 className="wide">
        {name === null ? `A new world on ${relay.name}` : `${orig?.name ?? name} on ${relay.name}`}
        {orig?.session && (
          <span
            className="wm-live"
            role="img"
            aria-label="connected on the relay"
            title="Connected on the relay"
          />
        )}
      </h3>
      {!editable && (
        <p className="hint wide" data-testid="relay-readonly">
          Read-only: {book?.error ? book.error : `this device is not ${relay.name}'s admin.`} Change it on the
          relay, or pair this device as its admin.
        </p>
      )}
      <fieldset className="wm-sec wide" disabled={!editable}>
        <legend>On {relay.name}</legend>
        <div className="form grid">
          <Field label="Name">
            <input required value={draft.name} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field label="Group">
            <input
              list="relay-groups"
              value={draft.group ?? ''}
              placeholder={RELAY_NO_GROUP}
              onChange={(e) => set('group', e.target.value || undefined)}
            />
            <datalist id="relay-groups">
              {(book?.groups ?? []).map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </Field>
          <Field label="Host">
            <input
              required
              value={draft.host}
              spellCheck={false}
              onChange={(e) => set('host', e.target.value)}
            />
          </Field>
          <Field label="Port">
            <input required value={draft.port} onChange={(e) => set('port', e.target.value.trim())} />
          </Field>
          <Field label="Character">
            <input value={draft.char ?? ''} onChange={(e) => set('char', e.target.value || undefined)} />
          </Field>
          <Field
            label="Password"
            hint={
              draft.passSet
                ? 'A password is stored on the relay. Type to replace it.'
                : 'Stored on the relay; never shown.'
            }
          >
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Field label="Type" hint="TinyFugue's world type (/addworld -T), as the relay keeps it.">
            <input
              value={draft.type ?? ''}
              spellCheck={false}
              onChange={(e) => set('type', e.target.value.replace(/\s/g, '') || undefined)}
            />
          </Field>
          <Field label="Game type">
            <select
              aria-label="Game type"
              value={draft.gameType ?? ''}
              onChange={(e) => set('gameType', e.target.value || undefined)}
            >
              <option value="">Detect automatically</option>
              {GAME_TYPES.map((g) => (
                <option key={g.type} value={g.type}>
                  {g.name}
                </option>
              ))}
              <option value="other">Something else</option>
            </select>
          </Field>
          <label className="check">
            <input
              type="checkbox"
              checked={!!draft.tls}
              onChange={(e) => set('tls', e.target.checked || undefined)}
            />{' '}
            TLS (an encrypted connection)
          </label>
        </div>
      </fieldset>
      {orig && localGroups.length > 0 && (
        <div className="wide wm-shortcut">
          <label>
            Shortcut in{' '}
            <select
              aria-label="Shortcut group"
              value={shortcutGroup}
              onChange={(e) => setShortcutGroup(e.target.value)}
            >
              {localGroups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>{' '}
          <button type="button" onClick={() => void shortcut()}>
            Add a shortcut
          </button>
          <span className="hint"> The world stays on {relay.name}; the shortcut opens it there.</span>
        </div>
      )}
      {ask && orig && (
        <div className="wm-ask wide" role="alertdialog" aria-label="Delete">
          <p>
            Delete {orig.name} from {relay.name}? Every window paired with it loses it too.
          </p>
          <div className="actions">
            <button type="button" onClick={() => setAsk(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => {
                setAsk(false);
                void remove();
              }}
            >
              Delete
            </button>
          </div>
        </div>
      )}
      {err && (
        <p role="alert" className="err wide">
          {err}
        </p>
      )}
      {note && !err && (
        <p role="status" className="hint wide">
          {note}
        </p>
      )}
      <div className="actions wide">
        {editable && orig && (
          <button type="button" className="danger" onClick={() => setAsk(true)}>
            Delete
          </button>
        )}
        <span className="grow" />
        {editable && (
          <label
            className="check"
            title={`Also write this world's line in ${relay.name}'s world file, as its own world form does.`}
          >
            <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} /> Save to the
            relay&apos;s world file
          </label>
        )}
        {orig && (
          <button type="button" onClick={connect}>
            {orig.session ? 'Show' : 'Connect'}
          </button>
        )}
        {editable && (
          <button type="submit" className="primary">
            Save
          </button>
        )}
      </div>
    </form>
  );
}
