import { WorldPackagesSection } from './WorldPackagesSection';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { GAME_TYPES } from '../../lib/modules';
import { LIMITS, limitText, parseLimit } from '../../lib/scriptLimits';
import type { LimitName } from '../../lib/scriptLimits';
import type {
  ScriptLimits,
  SessionInfo,
  WorldConfig,
  WorldField,
  WorldFileInfo,
  WorldPin,
  WorldTypes,
} from '../../api/types';
import { useSessions, useUi } from '../../state/stores';
import { showConnected } from '../../state/controller';
import { squatterLabel } from '../../lib/tfcontrol';
import { Dialog, Field } from './Dialog';
import { fieldValue, selectOptions, withFieldValue } from '../../lib/worldFields';
import { host, hostSupport, isWebApp } from '../../lib/host';
import { SHOW_MUDLET } from '../../lib/features';
import { EmptyArt } from '../brand/Brand';
import { useShape } from '../../gplus/shape';
import { uiOverrides } from '../../lib/ui';
import type { LockableWorldField, WorldManagerContext } from '../../lib/ui';
import {
  Card,
  CompactCtx,
  GroupHead,
  PlainSections,
  WorldCard,
  WorldMenu,
  useCoarse,
  useLandscape,
  useVisibleHeight,
} from './WorldCompact';
import type { CardItem, WorldsMode } from './WorldCompact';
import {
  RELAY_NO_GROUP,
  RelayGroupEditor,
  RelayPairForm,
  RelayWorldEditor,
  canEdit,
  groupRelayWorlds,
  openRelayWorld,
} from './RelayGroups';
import type { RelayWorld } from '../../api/types';

/** What the right side shows besides a local world: a relay group, one of its worlds (name null: a new one), or pairing a relay. */
type RelaySel =
  | { kind: 'group'; relay: string }
  // seq: which opening of the editor this is (a save that renames the world keeps the editor open)
  | { kind: 'world'; relay: string; name: string | null; group?: string; seq?: number }
  | { kind: 'pair' };

const DRAG_RELAY_WORLD = 'text/x-relay-world';

const DEFAULT_TEMPLATE = 'connect {name} {password}';

const blank = (): WorldConfig => ({
  id: '',
  name: '',
  host: '',
  port: 4201,
  tls: false,
  tlsVerify: 'strict',
  encoding: 'utf-8',
  via: 'direct',
  login: { template: DEFAULT_TEMPLATE, charName: '', hasPassword: false },
});

/** The group a world is in when it has not been put in another one (the engine applies the same default). */
export const DEFAULT_GROUP = 'My Worlds';

/** The menu name of a game type ('' = detect). */
export const gameTypeName = (t: string | undefined): string =>
  !t ? '' : t === 'other' ? 'Something else' : (GAME_TYPES.find((g) => g.type === t)?.name ?? t);

/** Worlds by group, the default group first. `extra` are empty groups made in this dialog (shown as drop targets, never filtered out). */
export function groupWorlds(
  worlds: readonly WorldConfig[],
  filter: string,
  extra: readonly string[] = [],
): [string, WorldConfig[]][] {
  const f = filter.trim().toLowerCase();
  const groups = new Map<string, WorldConfig[]>();
  if (!f) for (const g of [DEFAULT_GROUP, ...extra]) groups.set(g, []);
  for (const w of worlds) {
    const g = w.group || DEFAULT_GROUP;
    const hay = `${w.name} ${w.host} ${g} ${w.notes ?? ''} ${w.gameType ?? ''} ${gameTypeName(w.gameType)}`;
    if (f && !hay.toLowerCase().includes(f)) continue;
    groups.set(g, [...(groups.get(g) ?? []), w]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === DEFAULT_GROUP ? -1 : b === DEFAULT_GROUP ? 1 : a.localeCompare(b)))
    .map(([g, ws]) => [g, ws.sort((x, y) => x.name.localeCompare(y.name))]);
}

/** The TinyFugue name a world gets (internal/config TFWorldName): two worlds with the same one collide. */
const tfName = (n: string): string =>
  n
    .trim()
    .replace(/[\s%$\\;"'`]/g, '_')
    .toLowerCase();

/** What is wrong with a world before it is saved ('' = nothing); the engine checks again. */
export function validateWorld(w: WorldConfig, others: readonly WorldConfig[]): string {
  const name = w.name.trim();
  if (!name) return 'Give the world a name.';
  if (name.toLowerCase() === 'default')
    return '"default" is the name TinyFugue keeps for the defaults of every world; choose another name.';
  if (name.startsWith('(')) return 'A world name cannot start with "(".';
  const clash = others.find((o) => o.id !== w.id && tfName(o.name) === tfName(name));
  if (clash) return `A world named "${clash.name}" exists already.`;
  const host = w.host.trim();
  if (!host) return "Give the game's host name or address.";
  if (/\s/.test(host)) return 'The host cannot contain spaces.';
  if (host.includes('://')) return 'Give the host name only, without telnet:// or another scheme.';
  if (!Number.isInteger(w.port) || w.port < 1 || w.port > 65535)
    return 'The port is a whole number from 1 to 65535.';
  const delay = w.login?.delayMs ?? 0;
  if (!Number.isInteger(delay) || delay < 0 || delay > 60000)
    return 'The login delay is 0 to 60000 milliseconds.';
  if (w.macrosFile && /[\r\n]/.test(w.macrosFile)) return 'The macro file is one file name.';
  return '';
}

/** A warning about the login that does not stop a save ('' = none). */
export function loginWarning(w: WorldConfig, typedPassword: boolean): string {
  const l = w.login;
  if (!l || !l.template.trim()) return '';
  const missing: string[] = [];
  if (l.template.includes('{name}') && !l.charName?.trim()) missing.push('a character name');
  if (l.template.includes('{password}') && !l.hasPassword && !typedPassword) missing.push('a password');
  return missing.length
    ? `The login uses ${missing.join(' and ')} that this world does not have, so no login is sent.`
    : '';
}

/** A section of the editor: a titled group of fields that spans both columns. */
function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  const compact = useContext(CompactCtx);
  const plain = useContext(PlainSections);
  if (compact && !plain)
    return (
      <Card title={title} hint={hint} open={title === 'Connection'}>
        <div className="form grid">{children}</div>
      </Card>
    );
  if (compact)
    return (
      <div className="wm-sub wide">
        <h4>{title}</h4>
        {hint && <p className="hint">{hint}</p>}
        <div className="form grid">{children}</div>
      </div>
    );
  return (
    <fieldset className="wm-sec wide">
      <legend>{title}</legend>
      {hint && <p className="hint">{hint}</p>}
      <div className="form grid">{children}</div>
    </fieldset>
  );
}

/** The settings used less: one card on a phone or tablet, plain sections in the wide window. */
function Advanced({ children }: { children: ReactNode }) {
  return useContext(CompactCtx) ? <Card title="Advanced">{children}</Card> : <>{children}</>;
}

/** A choice for a per-world override ('' follows the global setting). */
function Choice<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T | '' | undefined;
  options: readonly (readonly [T | '', string])[];
  onChange: (v: T | '') => void;
}) {
  return (
    <Field label={label} hint={hint}>
      <select aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value as T | '')}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** One field an extension added to the editor: a select, a text or a toggle, over WorldConfig.ext. */
export function ExtensionField({
  field,
  world,
  onChange,
}: {
  field: WorldField;
  world: WorldConfig;
  onChange: (v: string | boolean) => void;
}) {
  const v = fieldValue(world, field);
  const label = field.label;
  if (field.type === 'toggle')
    return (
      <Field label={label} hint={field.help}>
        <label className="check">
          <input type="checkbox" aria-label={label} checked={v === true} onChange={(e) => onChange(e.target.checked)} />
        </label>
      </Field>
    );
  if (field.type === 'text')
    return (
      <Field label={label} hint={field.help}>
        <input aria-label={label} value={String(v)} maxLength={4096} onChange={(e) => onChange(e.target.value)} />
      </Field>
    );
  const opts = selectOptions(field, String(v));
  return (
    <Field label={label} hint={field.help}>
      <select aria-label={label} value={String(v)} onChange={(e) => onChange(e.target.value)}>
        {!opts.some((o) => o.value === '') && <option value="">None</option>}
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label || 'None'}
          </option>
        ))}
      </select>
    </Field>
  );
}

const FOLLOW_ON_OFF = [
  ['', 'Follow preferences'],
  ['on', 'On'],
  ['off', 'Off'],
] as const;
const PROTO = [
  ['', 'Follow preferences'],
  ['auto', 'Automatic (when the game offers it)'],
  ['on', 'On'],
  ['off', 'Off'],
] as const;

/** The live (not ended) session of a saved world, if any. */
const liveSession = (sessions: Record<string, SessionInfo>, worldId: string): SessionInfo | undefined =>
  Object.values(sessions).find((s) => s.worldId === worldId && s.state !== 'ended');

/** The game type menu's first entry: "Detect automatically: CobraMUSH (MSSP, 95%)" for a connected world. */
export function detectedLabel(s: SessionInfo | undefined): string {
  if (!s) return 'Detect automatically';
  const chosen = s.gameTypeSource === 'world' || s.gameTypeSource === 'user';
  const t = chosen ? s.gameTypeDetected : s.gameType;
  if (!t) return 'Detect automatically (not detected yet)';
  const src = chosen ? '' : (s.gameTypeSource ?? '');
  const how = src
    ? ` (${src === 'mssp' || src === 'gmcp' ? src.toUpperCase() : src}${
        s.gameTypeConfidence ? `, ${Math.round(s.gameTypeConfidence * 100)}%` : ''
      })`
    : '';
  return `Detect automatically: ${gameTypeName(t)}${how}`;
}

/** The script limit fields as stored values, or the first error. */
function limitsOf(texts: Partial<Record<LimitName, string>>): { value?: ScriptLimits; error?: string } {
  const out: Record<string, string | number> = {};
  for (const d of LIMITS) {
    const r = parseLimit(d, texts[d.name] ?? '');
    if (r.error) return { error: `${d.label}: ${r.error}` };
    if (r.value !== undefined) out[d.name] = r.value;
  }
  return { value: Object.keys(out).length ? (out as ScriptLimits) : undefined };
}

const limitTexts = (l: ScriptLimits | undefined): Partial<Record<LimitName, string>> =>
  Object.fromEntries(Object.entries(l ?? {}).map(([k, v]) => [k, limitText(v as string | number)]));

type Ask = { text: string; yes: string; run: () => void };

const OTHER_TYPE = '\u0000other';

/**
 * The world's TinyFugue type (/addworld -T): a fixed list of the types tf-lib knows, with what the
 * chosen one does, and Other... for a type of one's own (TinyFugue allows any).
 */
function TypeField({
  types,
  value,
  other,
  onChange,
}: {
  types: WorldTypes;
  value: string;
  other: boolean;
  onChange: (type: string, other: boolean) => void;
}) {
  const listed = types.types.find((t) => t.type.toLowerCase() === value.toLowerCase());
  const custom = other || !listed;
  const summary = custom
    ? "A type of your own: tf-lib's hooks match it as a pattern, so tiny.anything is a tiny world."
    : listed.summary;
  return (
    <Field label="Type" hint={summary}>
      <select
        aria-label="Type"
        value={custom ? OTHER_TYPE : listed.type}
        onChange={(e) =>
          e.target.value === OTHER_TYPE
            ? onChange(listed ? '' : value, true)
            : onChange(e.target.value, false)
        }
      >
        {types.types.map((t) => (
          <option key={t.type || '-'} value={t.type}>
            {t.label}
          </option>
        ))}
        <option value={OTHER_TYPE}>Other…</option>
      </select>
      {custom && (
        <input
          aria-label="Other type"
          placeholder="e.g. tiny.mush.mine"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\s/g, ''), true)}
        />
      )}
    </Field>
  );
}

const WEB_TLS_TITLE =
  "The relay connects to the game with TLS. Your browser to the relay is always secure.";
const WEB_TLS_HINT =
  "Your browser always reaches the relay over a secure connection. This sets whether the relay connects to the game with TLS; turn it on when the game's port is a TLS port.";

export function WorldManager() {
  const hidden = (id: string): boolean => host()?.hideWorldField?.(id) ?? false;
  const relayConfig = hostSupport('relay-config');
  const engine = useUi((s) => s.engine);
  const worlds = useUi((s) => s.worlds);
  const squatters = useUi((s) => s.squatters);
  const sessions = useSessions((s) => s.sessions);
  const [filter, setFilter] = useState('');
  const [draft, setDraft] = useState<WorldConfig | null>(null);
  const [orig, setOrig] = useState<WorldConfig | null>(null);
  const [password, setPassword] = useState('');
  const [limits, setLimits] = useState<Partial<Record<LimitName, string>>>({});
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [pin, setPin] = useState<WorldPin | null>(null);
  const [extFields, setExtFields] = useState<WorldField[]>([]);
  const editingId = draft?.id ?? null;
  const editingName = useRef('');
  editingName.current = draft?.name ?? '';
  useEffect(() => {
    if (editingId === null) return;
    void engine
      ?.worldFields(editingName.current)
      .then(setExtFields)
      .catch(() => setExtFields([]));
  }, [engine, editingId]);
  // TinyFugue's world file, when it is not the world list's own worlds.tf: "Save to <file>" (as wpmu's form)
  const [worldFile, setWorldFile] = useState<WorldFileInfo | null>(null);
  const [saveToFile, setSaveToFile] = useState(true);
  useEffect(() => {
    void engine
      ?.worldFile()
      .then(setWorldFile)
      .catch(() => undefined);
  }, [engine]);
  const offerWorldFile = !!worldFile?.path && !worldFile.shared;
  // TinyFugue's world types (the Type field): the engine's list, and a new world's type by game type
  const [worldTypes, setWorldTypes] = useState<WorldTypes | null>(null);
  useEffect(() => {
    void engine
      ?.worldTypes()
      .then(setWorldTypes)
      .catch(() => undefined);
  }, [engine]);
  // Other...: a type of one's own (TinyFugue allows any); typeTouched: a new world's type no longer follows its game type
  const [otherType, setOtherType] = useState(false);
  const [typeTouched, setTypeTouched] = useState(false);
  const [extraGroups, setExtraGroups] = useState<string[]>([]);
  const [newGroup, setNewGroup] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [qcHost, setQcHost] = useState('');
  const [qcPort, setQcPort] = useState('');
  const [qcTls, setQcTls] = useState(false);
  const [qcErr, setQcErr] = useState('');
  // phone and tablet (the browser build only): cards, a sheet for one world, a menu on a long press
  const shape = useShape(isWebApp());
  const landscape = useLandscape(shape === 'tablet');
  const finger = useCoarse(shape === 'wide' && isWebApp());
  const mode: WorldsMode | null =
    shape === 'wide' ? (finger ? 'split' : null) : shape === 'phone' ? 'phone' : landscape ? 'split' : 'portrait';
  const compact = mode !== null;
  useVisibleHeight(compact);
  const [qcOpen, setQcOpen] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<{ title: string; items: { label: string; danger?: boolean; run(): void }[] } | null>(null);
  const groups = useMemo(() => groupWorlds(worlds, filter, extraGroups), [worlds, filter, extraGroups]);
  const groupNames = useMemo(() => groups.map(([g]) => g), [groups]);
  const close = (): void => useUi.getState().openDialog(null);
  // what a host build adds to this dialog (the override is set before the app renders, so the hook is stable)
  const extension = uiOverrides().worldManager;
  const extensionScreen = extension?.useScreen() ?? false;
  const editWorldId = useUi((s) => s.editWorldId);
  const worldsAdd = useUi((s) => s.worldsAdd);
  const worldsRelay = useUi((s) => s.worldsRelay);
  const relayBooks = useUi((s) => s.relayBooks);
  const relays = useMemo(() => squatters.filter((q) => q.paired), [squatters]);
  const [relaySel, setRelaySel] = useState<RelaySel | null>(null);
  const relayOpens = useRef(0);
  // Local or Relay, after "New group..."
  const [groupKind, setGroupKind] = useState(false);

  // each paired relay's worlds (kept current by the relay-worlds event afterwards)
  const relayIds = relays.map((q) => q.id).join(',');
  useEffect(() => {
    if (!engine) return;
    for (const q of relays)
      void engine
        .relayWorlds(q.id)
        .then((b) => useUi.getState().setRelayBook(b))
        .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per set of relays
  }, [engine, relayIds]);
  // the Relays menu item, the cloud button: open on a relay group ('' pairs a new one).
  // The browser build has no relay configuration (its relay is start config), so it ignores this.
  useEffect(() => {
    if (worldsRelay === null) return;
    useUi.getState().setWorldsRelay(null);
    if (!relayConfig) return;
    setDraft(null);
    setRelaySel(worldsRelay ? { kind: 'group', relay: worldsRelay } : { kind: 'pair' });
  }, [worldsRelay, relayConfig]);
  // a relay renamed the world being shown: follow it
  useEffect(
    () =>
      engine?.on('relay-world-renamed', ({ relay, from, to }) =>
        setRelaySel((r) =>
          r?.kind === 'world' && r.relay === relay && r.name?.toLowerCase() === from.toLowerCase()
            ? { ...r, name: to }
            : r,
        ),
      ),
    [engine],
  );

  /** Puts w in the editor (orig is what Save compares with: null for a world not saved yet). */
  const open = (w: WorldConfig | null, from: WorldConfig | null = w): void => {
    if (w) setRelaySel(null);
    setDraft(w);
    setTypeTouched(false);
    setOtherType(false);
    setOrig(from);
    setPassword('');
    setErr('');
    setNote('');
    setAsk(null);
    setLimits(limitTexts(w?.scriptLimits));
  };
  const dirty =
    !!draft &&
    (orig === null ||
      password !== '' ||
      JSON.stringify(draft) !== JSON.stringify(orig) ||
      JSON.stringify(limitsOf(limits).value ?? {}) !== JSON.stringify(orig.scriptLimits ?? {}));
  /** Runs go, first asking when the editor has changes that would be lost. */
  const leave = (what: string, go: () => void): void => {
    if (!dirty || (orig === null && !draft?.name && !draft?.host)) return go();
    setAsk({
      text: `Discard your changes to ${draft?.name || 'the new world'} and ${what}?`,
      yes: 'Discard',
      run: go,
    });
  };
  /** Shows a relay item on the right (asking first when a local world has unsaved changes). */
  const pickRelay = (sel: RelaySel, what: string): void =>
    leave(what, () => {
      open(null);
      setRelaySel(sel.kind === 'world' ? { ...sel, seq: ++relayOpens.current } : sel);
    });

  useEffect(() => {
    // "Edit world..." from a tab: select that world when the dialog opens
    if (!editWorldId) return;
    const w = worlds.find((x) => x.id === editWorldId);
    if (w) open(w);
    useUi.getState().setEditWorld(null);
  }, [editWorldId, worlds]);
  const editRelayWorld = useUi((s) => s.editRelayWorld);
  useEffect(() => {
    if (!editRelayWorld) return;
    setRelaySel({ kind: 'world', ...editRelayWorld, seq: ++relayOpens.current });
    useUi.getState().setEditRelayWorld(null);
  }, [editRelayWorld]);

  // /addworld with no arguments: a new world in the editor (asking first when the editor has changes)
  const addWorld = (): void =>
    leave('add a new world', () => open({ ...blank(), group: DEFAULT_GROUP }, null));
  useEffect(() => {
    if (!worldsAdd) return;
    useUi.getState().setWorldsAdd(false);
    addWorld();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per request
  }, [worldsAdd]);

  // the pinned certificate of the world being edited
  const draftId = draft?.id ?? '';
  const pinMode = !!draft?.tls && draft.tlsVerify === 'pin';
  useEffect(() => {
    setPin(null);
    if (!engine || !draftId || !pinMode) return;
    let live = true;
    void engine
      .worldPin(draftId)
      .then((p) => {
        if (live) setPin(p);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [engine, draftId, pinMode]);

  const refresh = async (): Promise<void> => {
    if (engine) useUi.getState().setWorlds(await engine.listWorlds());
  };
  const fail = (e: unknown): void => setErr(e instanceof Error ? e.message : String(e));

  const save = async (e: FormEvent | null, thenConnect = false): Promise<void> => {
    e?.preventDefault();
    if (!engine || !draft) return;
    const lim = limitsOf(limits);
    if (lim.error) return setErr(lim.error);
    const w: WorldConfig = {
      ...draft,
      name: draft.name.trim(),
      host: draft.host.trim(),
      scriptLimits: lim.value,
    };
    const bad = validateWorld(w, worlds);
    if (bad) return setErr(bad);
    try {
      const saved = await engine.saveWorld(w);
      if (password) await engine.setWorldPassword(saved.id, password);
      await refresh();
      const now =
        password && saved.login ? { ...saved, login: { ...saved.login, hasPassword: true } } : saved;
      open(now);
      if (offerWorldFile && saveToFile) {
        try {
          const path = await engine.saveWorldToWorldFile(saved.id, orig?.name ?? '');
          setNote(`Saved ${saved.name} and saved it to ${path}.`);
        } catch (x) {
          setErr(
            `Saved ${saved.name}, but not to ${worldFile?.name}: ${x instanceof Error ? x.message : String(x)}`,
          );
          return;
        }
      } else setNote(`Saved ${saved.name}.`);
      if (thenConnect) await connect(saved);
    } catch (x) {
      fail(x);
    }
  };

  // a relay world dropped on a local group: a shortcut to it there
  const shortcutTo = async (relay: string, name: string, group: string): Promise<void> => {
    const rw = relayBooks[relay]?.worlds.find((x) => x.name === name);
    if (!engine || !rw) return;
    const port = Number(rw.port);
    try {
      await engine.saveWorld({
        ...blank(),
        name: rw.name,
        group,
        host: rw.host,
        port: Number.isInteger(port) && port > 0 ? port : 23,
        tls: !!rw.tls,
        via: relay,
        relayWorld: rw.name,
      });
      await refresh();
      setErr('');
    } catch (x) {
      fail(x);
    }
  };
  // a relay world dropped on another of the relay's groups: the relay regroups it (admin)
  const regroup = async (relay: string, name: string, group: string): Promise<void> => {
    const rw = relayBooks[relay]?.worlds.find((x) => x.name === name);
    const g = group === RELAY_NO_GROUP ? undefined : group;
    if (!engine || !rw || (rw.group || undefined) === g) return;
    try {
      await engine.putRelayWorld(relay, { world: { ...rw, group: g }, baseRev: rw.rev ?? 0 });
      setErr('');
    } catch (x) {
      fail(x);
    }
  };

  // drag a world onto a group's heading or list to move it there
  const moveTo = async (id: string, group: string): Promise<void> => {
    const w = worlds.find((x) => x.id === id);
    if (!engine || !w || (w.group || DEFAULT_GROUP) === group) return;
    try {
      await engine.saveWorld({ ...w, group });
      await refresh();
      setDraft((d) => (d && d.id === id ? { ...d, group } : d));
      setOrig((d) => (d && d.id === id ? { ...d, group } : d));
      setErr('');
    } catch (x) {
      fail(x);
    }
  };

  const remove = (target: WorldConfig | null = draft): void => {
    if (!engine || !target?.id) return;
    const id = target.id;
    setAsk({
      text: liveSession(sessions, id)
        ? `${target.name} is connected. Delete it from your worlds anyway? The connection stays open until you close it.`
        : `Delete ${target.name} from your worlds? Its stored password goes too.`,
      yes: 'Delete',
      run: () =>
        void (async () => {
          try {
            await engine.deleteWorld(id);
            if (draft?.id === id || !draft) open(null);
            await refresh();
          } catch (x) {
            fail(x);
          }
        })(),
    });
  };

  const removePassword = async (): Promise<void> => {
    if (!engine || !draft?.id) return;
    try {
      await engine.setWorldPassword(draft.id, '');
      await refresh();
      const login = { ...(draft.login ?? { template: DEFAULT_TEMPLATE }), hasPassword: false };
      setDraft({ ...draft, login });
      setOrig((o) => (o ? { ...o, login } : o));
      setNote('The stored password is removed.');
    } catch (x) {
      fail(x);
    }
  };

  const forgetPin = async (): Promise<void> => {
    if (!engine || !draft?.id) return;
    try {
      await engine.forgetWorldPin(draft.id);
      setPin(null);
      setNote('The pinned certificate is forgotten: the next connection pins the one the game shows.');
    } catch (x) {
      fail(x);
    }
  };

  const duplicate = (src: WorldConfig | null = draft): void => {
    if (!src) return;
    const copy: WorldConfig = {
      ...src,
      id: '',
      name: `Copy of ${src.name}`,
      autoConnect: false,
      login: src.login ? { ...src.login, hasPassword: false } : undefined,
    };
    const lim = src === draft ? limits : limitTexts(src.scriptLimits);
    leave('copy it', () => {
      open(copy, null);
      setLimits(lim);
      setNote('A copy: change what differs and save it. The password is not copied.');
    });
  };

  const quickConnect = async (): Promise<void> => {
    if (!engine) return;
    const h = qcHost.trim();
    const p = Number(qcPort);
    if (!h || !p) {
      setQcErr('A host and a port are required.');
      return;
    }
    try {
      const info = await engine.connect({ host: h, port: p, tls: qcTls });
      close();
      showConnected(engine, info);
    } catch (x) {
      setQcErr(x instanceof Error ? x.message : String(x));
    }
  };

  const connect = async (w: WorldConfig): Promise<void> => {
    if (!engine || !w.id) return;
    try {
      const info = await engine.connect({ worldId: w.id });
      close();
      showConnected(engine, info); // the world you connected to is the one in front
    } catch (x) {
      fail(x);
    }
  };

  const update = async (id: string, patch: Partial<WorldConfig>): Promise<void> => {
    if (!engine) return;
    const w = (await engine.listWorlds()).find((x) => x.id === id);
    if (!w) return;
    await engine.saveWorld({ ...w, ...patch });
    await refresh();
    setDraft((d) => (d && d.id === id ? { ...d, ...patch } : d));
    setOrig((d) => (d && d.id === id ? { ...d, ...patch } : d));
  };
  const extensionCtx: WorldManagerContext = {
    groups: groupNames,
    close,
    edit: (w) => leave(`open ${w.name}`, () => open(w)),
    update,
  };
  const locked = (f: LockableWorldField): boolean =>
    !!draft && !!extension?.lockedFields(draft).includes(f);

  const set = <K extends keyof WorldConfig>(k: K, v: WorldConfig[K]): void =>
    setDraft((d) => (d ? { ...d, [k]: v } : d));
  const login = draft?.login ?? { template: DEFAULT_TEMPLATE, hasPassword: false };
  const setLogin = (p: Partial<NonNullable<WorldConfig['login']>>): void => set('login', { ...login, ...p });
  const live = draft?.id ? liveSession(sessions, draft.id) : undefined;
  const warn = draft ? loginWarning(draft, password !== '') : '';
  const limitErr = (n: LimitName): string => {
    const def = LIMITS.find((d) => d.name === n);
    return def ? (parseLimit(def, limits[n] ?? '').error ?? '') : '';
  };

  // the parts both the wide window and the compact one show
  const qcFields = (
    <>
        <input
          aria-label="Quick connect host"
          placeholder="host"
          value={qcHost}
          onChange={(e) => setQcHost(e.target.value)}
        />
        <input
          aria-label="Quick connect port"
          placeholder="port"
          inputMode="numeric"
          value={qcPort}
          onChange={(e) => setQcPort(e.target.value.replace(/\D/g, ''))}
        />
        <label className="check">
          <input type="checkbox" checked={qcTls} onChange={(e) => setQcTls(e.target.checked)} />{' '}
          <span title={isWebApp() ? WEB_TLS_TITLE : undefined}>{isWebApp() ? 'TLS to game' : 'TLS'}</span>
        </label>
        <button type="button" className="primary" onClick={() => void quickConnect()}>
          Connect now
        </button>
        {qcErr && (
          <span role="alert" className="err">
            {qcErr}
          </span>
        )}
    </>
  );
  const newGroupUi = (
    <>
          {groupKind ? (
            <div className="newgroup" role="group" aria-label="New group">
              <span className="hint">A new group: </span>
              <button
                type="button"
                title="A group of this computer's worlds"
                onClick={() => {
                  setGroupKind(false);
                  setNewGroup('');
                }}
              >
                Local
              </button>{' '}
              {relayConfig && (
                <button
                  type="button"
                  title="Pair a relay: its worlds are a group here"
                  onClick={() => {
                    setGroupKind(false);
                    pickRelay({ kind: 'pair' }, 'pair a relay');
                  }}
                >
                  Relay
                </button>
              )}{' '}
              <button type="button" onClick={() => setGroupKind(false)}>
                Cancel
              </button>
            </div>
          ) : newGroup === null ? (
            <button
              type="button"
              title={isWebApp() ? 'A group of your worlds' : undefined}
              onClick={() => (relayConfig ? setGroupKind(true) : setNewGroup(''))}
            >
              + New group...
            </button>
          ) : (
            <form
              className="newgroup"
              onSubmit={(e) => {
                e.preventDefault();
                const n = newGroup.trim();
                if (n && !groupNames.includes(n)) setExtraGroups((g) => [...g, n]);
                setNewGroup(null);
              }}
            >
              <input
                aria-label="New group name"
                placeholder="Group name"
                value={newGroup}
                autoFocus
                onChange={(e) => setNewGroup(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setNewGroup(null))}
              />
            </form>
          )}
    </>
  );
  const askUi = (
    <>
          {ask && (
            <div className="wm-ask" role="alertdialog" aria-label={ask.yes}>
              <p>{ask.text}</p>
              <div className="actions">
                <button type="button" onClick={() => setAsk(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    const run = ask.run;
                    setAsk(null);
                    run();
                  }}
                >
                  {ask.yes}
                </button>
              </div>
            </div>
          )}
    </>
  );
  const editorUi = (
    <>
          {relaySel ? (
            relaySel.kind === 'pair' ? (
              <RelayPairForm
                onCancel={() => setRelaySel(null)}
                onDone={(id) => setRelaySel({ kind: 'group', relay: id })}
              />
            ) : !relays.some((q) => q.id === relaySel.relay) ? (
              <p className="hint">That relay is no longer paired.</p>
            ) : relaySel.kind === 'group' ? (
              <RelayGroupEditor
                key={relaySel.relay}
                relay={relays.find((q) => q.id === relaySel.relay)!}
                onForgotten={() => setRelaySel(null)}
                onAddWorld={() =>
                  setRelaySel({ kind: 'world', relay: relaySel.relay, name: null, seq: ++relayOpens.current })
                }
              />
            ) : (
              <RelayWorldEditor
                key={`${relaySel.relay}/${relaySel.seq ?? 0}`}
                relay={relays.find((q) => q.id === relaySel.relay)!}
                name={relaySel.name}
                group={relaySel.group}
                localGroups={groupNames}
                onSaved={(name) => setRelaySel({ ...relaySel, name })}
                onDeleted={() => setRelaySel({ kind: 'group', relay: relaySel.relay })}
              />
            )
          ) : draft ? (
            <form
              className={compact ? 'form wm-sheetform' : 'form grid'}
              onSubmit={(e) => void save(e)}
              aria-label="Edit world"
              noValidate
            >
              {extension && <extension.EditorTop ctx={extensionCtx} world={draft} />}
              <Section title="Connection">
                <Field label="Name">
                  <input required value={draft.name} onChange={(e) => set('name', e.target.value)} />
                </Field>
                <Field label="Group">
                  <input
                    list="world-groups"
                    value={draft.group ?? ''}
                    placeholder={DEFAULT_GROUP}
                    onChange={(e) => set('group', e.target.value || undefined)}
                  />
                  <datalist id="world-groups">
                    {groupNames.map((g) => (
                      <option key={g} value={g} />
                    ))}
                  </datalist>
                </Field>
                <Field label="Host">
                  <input
                    required
                    value={draft.host}
                    disabled={locked('host')}
                    spellCheck={false}
                    onChange={(e) => set('host', e.target.value)}
                  />
                </Field>
                <Field label="Port">
                  <input
                    required
                    type="number"
                    min={1}
                    max={65535}
                    value={draft.port}
                    disabled={locked('port')}
                    onChange={(e) => set('port', Number(e.target.value))}
                  />
                </Field>
                {!hidden('via') && (
                  <Field
                    label="Connect via"
                    hint="Direct, or through a relay (a relay group in this list, paired with New group... then Relay): the relay keeps the world connected while this window is closed."
                  >
                    <select
                      aria-label="Connect via"
                      value={draft.via}
                      onChange={(e) => set('via', e.target.value)}
                    >
                      <option value="direct">Direct</option>
                      {squatters.map((s) => (
                        <option key={s.id} value={s.id}>
                          {squatterLabel(s)}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field
                  label="Encoding"
                  hint="How the game's text is decoded, unless the game says otherwise."
                >
                  <select
                    value={draft.encoding}
                    disabled={locked('encoding')}
                    onChange={(e) => set('encoding', e.target.value as WorldConfig['encoding'])}
                  >
                    <option value="utf-8">UTF-8</option>
                    <option value="latin1">Latin-1</option>
                  </select>
                </Field>
                {isWebApp() && (
                  <Choice
                    label="Compression"
                    value={draft.compression ?? ''}
                    options={[
                      ['', 'Use default'],
                      ['on', 'On'],
                      ['off', 'Off'],
                    ]}
                    onChange={(v) => set('compression', v)}
                    hint="Whether the relay compresses what it sends your browser. Turn it off if this game's text arrives late or garbled."
                  />
                )}
                <div className="checks">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.tls}
                      disabled={locked('tls')}
                      onChange={(e) => set('tls', e.target.checked)}
                    />{' '}
                    {isWebApp() ? (
                      <span title={WEB_TLS_HINT}>Use TLS to the game</span>
                    ) : (
                      'TLS (an encrypted connection)'
                    )}
                  </label>
                  {isWebApp() && <span className="hint">{WEB_TLS_HINT}</span>}
                  {!hidden('tlsVerify') && (
                    <label className="check">
                      Certificate{' '}
                      <select
                        aria-label="Certificate"
                        disabled={!draft.tls}
                        value={
                          draft.tlsVerify === 'pin' || draft.tlsVerify === 'insecure'
                            ? draft.tlsVerify
                            : 'strict'
                        }
                        onChange={(e) => set('tlsVerify', e.target.value as WorldConfig['tlsVerify'])}
                        title="verify: the certificate must be valid for the host; pin: remember the first certificate and refuse a different one; insecure: no check"
                      >
                        <option value="strict">verify</option>
                        <option value="pin">pin (trust on first use)</option>
                        <option value="insecure">insecure (no check)</option>
                      </select>
                    </label>
                  )}
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!!draft.autoConnect}
                      onChange={(e) => set('autoConnect', e.target.checked)}
                    />{' '}
                    {isWebApp() ? 'Connect when the page opens' : 'Auto-connect at startup'}
                  </label>
                </div>
                {!hidden('tlsVerify') && pinMode && (
                  <p className="hint wide" aria-label="Pinned certificate">
                    {pin ? (
                      <>
                        Pinned certificate: <code className="fp">{pin.fingerprint}</code>
                        {pin.added ? ` (since ${new Date(pin.added).toLocaleDateString()})` : ''}{' '}
                        <button type="button" onClick={() => void forgetPin()}>
                          Forget pin
                        </button>
                      </>
                    ) : (
                      'No certificate pinned yet: the next connection pins the one the game shows.'
                    )}
                  </p>
                )}
                {!hidden('tlsVerify') && draft.tls && draft.tlsVerify === 'insecure' && (
                  <p className="hint wide warn">
                    The certificate is not checked: anyone between you and the game could read what you send.
                  </p>
                )}
              </Section>

              <Section title="Packages">
                {draft.id ? (
                  <>
                    {extension?.PackagesTop && <extension.PackagesTop world={draft} />}
                    <WorldPackagesSection worldId={draft.id} />
                  </>
                ) : (
                  <p className="hint wide">Save the world first: then add packages from your library here.</p>
                )}
              </Section>

              <Section title="Login">
                <Field
                  label="Login template"
                  hint="Sent when the connection opens; {name} and {password} are filled in. Empty: no automatic login."
                >
                  <input value={login.template} onChange={(e) => setLogin({ template: e.target.value })} />
                </Field>
                <Field label="Character name">
                  <input
                    value={login.charName ?? ''}
                    onChange={(e) => setLogin({ charName: e.target.value })}
                  />
                </Field>
                <Field
                  label="Password"
                  hint={
                    login.hasPassword
                      ? 'A password is stored. Type to replace it.'
                      : (host()?.passwordHint ?? 'Stored in the OS keychain.')
                  }
                >
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </Field>
                <Field
                  label="Login delay (ms)"
                  hint="Wait between the lines of a login, for games that need it."
                >
                  <input
                    type="number"
                    min={0}
                    max={60000}
                    step={100}
                    value={login.delayMs ?? 0}
                    onChange={(e) => setLogin({ delayMs: Number(e.target.value) || undefined })}
                  />
                </Field>
                {draft.id && login.hasPassword && (
                  <div className="wide">
                    <button type="button" onClick={() => void removePassword()}>
                      Remove stored password
                    </button>
                  </div>
                )}
                {warn && <p className="hint wide warn">{warn}</p>}
              </Section>

              <Section title="Game">
                <Field
                  label="Game type"
                  hint="Decides which tools apply: the Object Editor and softcode tools are for MU* games. Detection reads what the game says about itself (MSSP, GMCP, its version, its welcome text); a type chosen here always wins."
                >
                  <select
                    aria-label="Game type"
                    value={draft.gameType ?? ''}
                    disabled={locked('gameType')}
                    onChange={(e) => {
                      const gt = e.target.value || undefined;
                      set('gameType', gt);
                      // a new world's TinyFugue type follows its game type until one is chosen
                      if (!draft.id && !typeTouched && worldTypes)
                        set('type', worldTypes.byGameType[gt ?? ''] ?? '');
                    }}
                  >
                    <option value="">{detectedLabel(live)}</option>
                    {GAME_TYPES.map((g) => (
                      <option key={g.type} value={g.type}>
                        {g.name}
                      </option>
                    ))}
                    <option value="other">Something else</option>
                  </select>
                </Field>
                {worldTypes && (
                  <TypeField
                    types={worldTypes}
                    value={draft.type ?? ''}
                    other={otherType}
                    onChange={(t, other) => {
                      setTypeTouched(true);
                      setOtherType(other);
                      set('type', t || undefined);
                    }}
                  />
                )}
                
                <Choice
                  label="MXP"
                  value={draft.mxp}
                  options={PROTO}
                  onChange={(v) => set('mxp', v || undefined)}
                  hint="Links, menus and sounds the game marks up."
                />
                <Choice
                  label="Pueblo"
                  value={draft.pueblo}
                  options={PROTO}
                  onChange={(v) => set('pueblo', v || undefined)}
                  hint="The older HTML-like markup some MU*s send."
                />
                {!hidden('devHttp') && (
                <Field
                  label="Local development game"
                  hint="For a game on this computer (localhost / 127.0.0.1) whose packages download over plain http. Only works when the host is local."
                >
                  <label className="check">
                    <input
                      type="checkbox"
                      aria-label="Local development game"
                      checked={!!draft.devHttp}
                      onChange={(e) => set('devHttp', e.target.checked || undefined)}
                    />{' '}
                    Allow plain http from this game&apos;s own local server
                  </label>
                </Field>
                )}
              </Section>

              <Advanced>
              <Section title="Display and sound">
                <Choice
                  label="Local echo"
                  value={draft.localEcho}
                  options={[
                    ['', 'Follow the setting'],
                    ['on', 'On'],
                    ['off', 'Off'],
                  ]}
                  onChange={(v) => set('localEcho', v)}
                  hint="Show what you type in this world's output."
                />
                <Field label="Sound" hint="Sounds off in all worlds still mutes this one.">
                  <label className="check">
                    <input
                      type="checkbox"
                      aria-label="Sounds off in this world"
                      checked={!!draft.soundMuted}
                      onChange={(e) => set('soundMuted', e.target.checked || undefined)}
                    />{' '}
                    Sounds off in this world
                  </label>
                </Field>
                <Choice
                  label="Emoji"
                  value={draft.emoji}
                  options={FOLLOW_ON_OFF}
                  onChange={(v) => set('emoji', v)}
                  hint="Shortcodes (:tada:) and the picker; only when the world's text is UTF-8."
                />
                <Choice
                  label="Typed emoticons"
                  value={draft.emojiType}
                  options={FOLLOW_ON_OFF}
                  onChange={(v) => set('emojiType', v)}
                  hint="Turn faces such as :) into emoji as you type."
                />
              </Section>

              <Section title="Scripting">
                {SHOW_MUDLET && !hidden('luaMode') && (<>
                <Choice
                  label="Lua mode"
                  value={draft.luaMode}
                  options={[
                    ['', 'Automatic (Mudlet once a Mudlet package is installed)'],
                    ['native', 'Native (the WaypointMU Lua API)'],
                    ['mudlet', 'Mudlet (Mudlet scripts and packages)'],
                  ]}
                  onChange={(v) => set('luaMode', v)}
                />
                <Field
                  label="Mudlet's own modules"
                  hint="Library modules (Geyser, DB, ...) or all that always use Mudlet's own code here, whatever the compatibility table says. Empty follows %lua_force_mudlet."
                >
                  <input
                    aria-label="Mudlet's own modules"
                    placeholder="Geyser, DB  or  all"
                    value={draft.luaForceMudlet ?? ''}
                    onChange={(e) => set('luaForceMudlet', e.target.value)}
                  />
                </Field>
                </>)}
                <Choice
                  label="Lua"
                  value={draft.lua}
                  options={FOLLOW_ON_OFF}
                  onChange={(v) => set('lua', v)}
                  hint="TinyFugue scripts always run."
                />
                {!isWebApp() && (
                  <Choice
                    label="JavaScript"
                    value={draft.js}
                    options={FOLLOW_ON_OFF}
                    onChange={(v) => set('js', v)}
                  />
                )}
                {SHOW_MUDLET && !hidden('mudletPush') && (
                <Choice
                  label="Mudlet interfaces from the game"
                  value={draft.mudletPush}
                  options={[
                    ['', 'Follow preferences'],
                    ['never', 'Never install'],
                    ['ask', 'Ask'],
                    ['automatic', 'Install automatically'],
                  ]}
                  onChange={(v) => set('mudletPush', v)}
                />
                )}
                <Choice
                  label="New panels from the game"
                  value={draft.uiPlace}
                  options={[
                    ['', 'Follow preferences'],
                    ['allow', 'Place them'],
                    ['ask', 'Ask'],
                    ['deny', 'Do not place them'],
                  ]}
                  onChange={(v) => set('uiPlace', v)}
                />
                {!hidden('macrosFile') && (
                <Field
                  label="Macro file"
                  hint="A TinyFugue file kept with the world (its /addworld file). Not loaded by itself: a CONNECT hook can /load it."
                >
                  <input
                    value={draft.macrosFile ?? ''}
                    spellCheck={false}
                    placeholder="~/games/cave.tf"
                    onChange={(e) => set('macrosFile', e.target.value || undefined)}
                  />
                </Field>
                )}
                <details className="wide wm-limits">
                  <summary>Script limits for this world</summary>
                  <p className="hint">Blank follows the limits in Preferences &gt; Scripting.</p>
                  <div className="form grid">
                    {LIMITS.map((d) => (
                      <Field key={d.name} label={d.label} hint={limitErr(d.name) || d.hint}>
                        <input
                          aria-label={d.label}
                          aria-invalid={!!limitErr(d.name)}
                          value={limits[d.name] ?? ''}
                          placeholder={d.shown}
                          spellCheck={false}
                          onChange={(e) => setLimits((l) => ({ ...l, [d.name]: e.target.value }))}
                        />
                      </Field>
                    ))}
                  </div>
                </details>
              </Section>

              <Section title="Notes">
                <Field label="Notes" hint="Shown when you point at the world in the list.">
                  <textarea
                    rows={3}
                    value={draft.notes ?? ''}
                    onChange={(e) => set('notes', e.target.value || undefined)}
                  />
                </Field>
              </Section>
              </Advanced>

              {extFields.length > 0 && (
                <Section title="Extensions" hint="Added by the extensions you run.">
                  {extFields.map((f) => (
                    <ExtensionField
                      key={f.key}
                      field={f}
                      world={draft}
                      onChange={(v) => setDraft((d) => (d ? withFieldValue(d, f, v) : d))}
                    />
                  ))}
                </Section>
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
              {compact ? (
                <div className="actions wide wm-bar">
                  {offerWorldFile && worldFile && (
                    <label className="check wm-savefile" title={`Also write this world into ${worldFile.path}.`}>
                      <input
                        type="checkbox"
                        checked={saveToFile}
                        disabled={worldFile.restricted}
                        onChange={(e) => setSaveToFile(e.target.checked)}
                      />{' '}
                      Save to {worldFile.name}
                    </label>
                  )}
                  <button type="submit">Save</button>
                  <button type="button" className="primary" onClick={() => void save(null, true)}>
                    Save &amp; Connect
                  </button>
                </div>
              ) : (
              <div className="actions wide">
                {draft.id && (
                  <button type="button" className="danger" onClick={() => remove()}>
                    Delete
                  </button>
                )}
                {draft.id && (
                  <button type="button" onClick={() => duplicate()}>
                    Duplicate
                  </button>
                )}
                <span className="grow" />
                {offerWorldFile && worldFile && (
                  <label
                    className="check"
                    title={`Also write this world into ${worldFile.path}, TinyFugue's world file (WORLDFILE), as /saveworld does: its line there is replaced or added, the rest of the file stays. No password is written.`}
                  >
                    <input
                      type="checkbox"
                      checked={saveToFile}
                      disabled={worldFile.restricted}
                      onChange={(e) => setSaveToFile(e.target.checked)}
                    />{' '}
                    Save to {worldFile.name}
                  </label>
                )}
                {draft.id && (
                  <button type="button" onClick={() => void connect(draft)}>
                    {live ? 'Show' : 'Connect'}
                  </button>
                )}
                <button type="submit" className="primary">
                  Save
                </button>
              </div>
              )}
            </form>
          ) : worlds.length === 0 ? (
            <EmptyArt art="worlds">
              <p className="hint">No worlds yet: add one, or use Quick connect.</p>
            </EmptyArt>
          ) : (
            <p className="hint">
              {compact
                ? 'Select a world to see its settings.'
                : 'Select a world to edit, double-click to connect, or add a new one.'}
            </p>
          )}
    </>
  );

  // ---- compact: cards, a sheet, a menu ----
  const sheetOpen = !!draft || !!relaySel;
  const toggleGroup = (g: string): void =>
    setFolded((f) => {
      const n = new Set(f);
      if (!n.delete(g)) n.add(g);
      return n;
    });
  const back = (): void =>
    leave('go back', () => {
      open(null);
      setRelaySel(null);
    });
  const worldItem = (w: WorldConfig): CardItem => {
    const on = liveSession(sessions, w.id);
    const shortcut = w.relayWorld && w.via && w.via !== 'direct';
    return {
      key: w.id,
      name: w.name,
      sub: shortcut
        ? `↗ ${w.relayWorld} @${squatters.find((q) => q.id === w.via)?.name ?? 'a relay'}`
        : `${w.host}:${w.port}${w.tls ? ' TLS' : ''}`,
      kind: on?.gameTypeName || gameTypeName(w.gameType),
      live: !!on,
      unread: on?.unread,
      selected: draft?.id === w.id,
      note: w.notes || undefined,
      connectLabel: on ? 'Show' : 'Connect',
    };
  };
  const worldMenu = (w: WorldConfig): void =>
    setMenu({
      title: w.name,
      items: [
        { label: 'Connect', run: () => void connect(w) },
        { label: 'Edit', run: () => leave(`open ${w.name}`, () => open(w)) },
        { label: 'Duplicate', run: () => leave('copy it', () => duplicate(w)) },
        { label: 'Delete', danger: true, run: () => remove(w) },
      ],
    });
  const draftMenu = (): void => {
    if (!draft?.id) return;
    const d = draft;
    setMenu({
      title: d.name || 'World',
      items: [
        { label: live ? 'Show' : 'Connect', run: () => void connect(d) },
        { label: 'Duplicate', run: () => duplicate(d) },
        { label: 'Delete', danger: true, run: () => remove(d) },
      ],
    });
  };
  const cardList = (
    <div className="wm-cards">
      {groups.map(([g, ws]) => {
        const open_ = !!filter.trim() || !folded.has(g);
        return (
          <section key={g} aria-label={g} className="wm-group">
            <GroupHead name={g} count={ws.length} open={open_} onToggle={() => toggleGroup(g)} />
            {open_ && (
              <ul className="wm-wlist">
                {ws.length === 0 && <li className="hint wm-empty">No worlds in this group</li>}
                {ws.map((w) => (
                  <WorldCard
                    key={w.id}
                    item={worldItem(w)}
                    act={{
                      open: () => leave(`open ${w.name}`, () => open(w)),
                      connect: () => void connect(w),
                      menu: () => worldMenu(w),
                    }}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {extension && <extension.ListSection ctx={extensionCtx} />}
      {relays.map((q) => {
        const book = relayBooks[q.id];
        const tree = groupRelayWorlds(book, filter);
        const key = `relay:${q.id}`;
        const shown = !!filter.trim() || !folded.has(key);
        return (
          <section key={q.id} className="wm-group" aria-label={`Relay ${q.name}`}>
            <GroupHead
              name={q.name}
              count={tree.reduce((n, [, ws]) => n + ws.length, 0)}
              open={shown}
              onToggle={() => toggleGroup(key)}
            />
            {shown && (
              <>
                {book?.error && <p className="hint">{book.error}</p>}
                <ul className="wm-wlist">
                  <li className="wm-relaybar">
                    <button
                      type="button"
                      onClick={() => pickRelay({ kind: 'group', relay: q.id }, `open ${q.name}`)}
                    >
                      Relay settings
                    </button>
                  </li>
                  {tree.flatMap(([, ws]) =>
                    ws.map((w: RelayWorld) => (
                      <WorldCard
                        key={`${q.id}/${w.name}`}
                        item={{
                          key: w.name,
                          name: w.name,
                          sub: `${w.host}:${w.port}${w.tls ? ' TLS' : ''}`,
                          kind: w.gameType ? gameTypeName(w.gameType) : undefined,
                          live: !!w.session,
                          selected:
                            relaySel?.kind === 'world' && relaySel.relay === q.id && relaySel.name === w.name,
                        }}
                        act={{
                          open: () =>
                            pickRelay({ kind: 'world', relay: q.id, name: w.name }, `open ${w.name}`),
                          connect: () => void openRelayWorld(q.id, w.name).catch(fail),
                          menu: () =>
                            setMenu({
                              title: w.name,
                              items: [
                                { label: 'Connect', run: () => void openRelayWorld(q.id, w.name).catch(fail) },
                                {
                                  label: 'Edit',
                                  run: () =>
                                    pickRelay({ kind: 'world', relay: q.id, name: w.name }, `open ${w.name}`),
                                },
                              ],
                            }),
                        }}
                      />
                    )),
                  )}
                </ul>
              </>
            )}
          </section>
        );
      })}
      {groups.length === 0 &&
        (filter ? (
          <p className="hint">No worlds match.</p>
        ) : (
          <EmptyArt art="worlds">
            <p className="hint">No worlds yet. Tap + to add one.</p>
          </EmptyArt>
        ))}
      <div className="wm-newgroup">{newGroupUi}</div>
    </div>
  );
  const listPane = (
    <div className="wm-listpane">
      <div className="wm-listtop">
        <div className="wm-quick">
          <button
            type="button"
            className="wm-quick-toggle"
            data-autofocus
            aria-expanded={qcOpen}
            onClick={() => setQcOpen(!qcOpen)}
          >
            <span>Connect to a host…</span>
            <span aria-hidden="true" className="wm-chev" />
          </button>
          {qcOpen && (
            <div className="wm-quick-form" role="group" aria-label="Quick Connect">
              {qcFields}
            </div>
          )}
        </div>
        <input
          type="search"
          aria-label="Search worlds"
          placeholder="Search worlds"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <nav aria-label="World list" className="wm-listscroll">
        {cardList}
      </nav>
      <button type="button" className="wm-fab" aria-label="Add world" title="Add world" onClick={addWorld}>
        +
      </button>
    </div>
  );
  const sheetTitle = relaySel
    ? relaySel.kind === 'pair'
      ? 'Pair a relay'
      : (relays.find((q) => q.id === relaySel.relay)?.name ?? 'Relay')
    : draft?.id
      ? draft.name || 'World'
      : 'New world';
  const detailPane = (
    <div
      className={`wm-detail${sheetOpen ? ' on' : ''}`}
      role={mode === 'split' ? undefined : 'region'}
      aria-label="World settings"
      onFocusCapture={(e) => {
        // the on-screen keyboard rises after the focus: bring the field into view once it is up
        const t = e.target as HTMLElement;
        if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName))
          setTimeout(() => t.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 300);
      }}
    >
      {sheetOpen ? (
        <>
          <div className="wm-sheethead">
            {mode !== 'split' && (
              <button type="button" className="wm-back" aria-label="Back to worlds" onClick={back}>
                <span aria-hidden="true">&#8592;</span>
              </button>
            )}
            <h2 className="wm-sheettitle">{sheetTitle}</h2>
            {draft?.id && (
              <button type="button" className="wm-more" aria-label="More actions" onClick={draftMenu}>
                <span aria-hidden="true">&#8943;</span>
              </button>
            )}
          </div>
          <div className="wm-sheetbody">{editorUi}</div>
        </>
      ) : (
        <div className="wm-placeholder">{editorUi}</div>
      )}
    </div>
  );
  const compactUi = (
    <CompactCtx.Provider value={true}>
      <div className={`wm-screen wm-${mode}${sheetOpen ? ' sheet-open' : ''}`}>
        {listPane}
        {(mode === 'split' || sheetOpen) && detailPane}
        {ask && (
          <div className="wm-ask-back">
            <div className="wm-ask" role="alertdialog" aria-label={ask.yes}>
              <p>{ask.text}</p>
              <div className="actions">
                <button type="button" onClick={() => setAsk(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    const run = ask.run;
                    setAsk(null);
                    run();
                  }}
                >
                  {ask.yes}
                </button>
              </div>
            </div>
          </div>
        )}
        {menu && <WorldMenu title={menu.title} items={menu.items} onClose={() => setMenu(null)} />}
      </div>
    </CompactCtx.Provider>
  );
  if (compact)
    return (
      <Dialog title="Worlds" onClose={close} wide resizable={false} className={`wm-compact wm-m-${mode}`}>
        {extension && extensionScreen ? <extension.Screen ctx={extensionCtx} /> : compactUi}
      </Dialog>
    );

  if (extension && extensionScreen)
    return (
      <Dialog title="Worlds" onClose={close} wide>
        <extension.Screen ctx={extensionCtx} />
      </Dialog>
    );

  return (
    <Dialog title="Worlds" onClose={close} wide>
      <div className="wm-quickbar" role="group" aria-label="Quick Connect">
        <span className="wm-quickbar-title">Quick Connect</span>
        {qcFields}
      </div>
      <div className="worlds">
        <nav aria-label="World list" className="worldlist">
          <input
            type="search"
            aria-label="Search worlds"
            placeholder="Search worlds"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            data-autofocus
          />
          {(!isWebApp() || relays.length > 0) && <h2 className="wm-tree">{isWebApp() ? 'Your worlds' : 'Local'}</h2>}
          {groups.map(([g, ws]) => (
            <section
              key={g}
              aria-label={g}
              className={dragOver === g ? 'dropping' : ''}
              onDragOver={(e) => {
                const t = e.dataTransfer.types;
                if (!t.includes('text/x-squat-world') && !t.includes(DRAG_RELAY_WORLD)) return;
                e.preventDefault();
                setDragOver(g);
              }}
              onDragLeave={() => setDragOver((d) => (d === g ? null : d))}
              onDrop={(e) => {
                const id = e.dataTransfer.getData('text/x-squat-world');
                const rw = e.dataTransfer.getData(DRAG_RELAY_WORLD);
                setDragOver(null);
                if (!id && !rw) return;
                e.preventDefault();
                if (id) void moveTo(id, g);
                else {
                  const { relay, name } = JSON.parse(rw) as { relay: string; name: string };
                  void shortcutTo(relay, name, g);
                }
              }}
            >
              <h3>{g}</h3>
              <ul>
                {ws.length === 0 && <li className="hint dropHint">Drag a world here</li>}
                {ws.map((w) => {
                  const on = liveSession(sessions, w.id);
                  const kind = on?.gameTypeName || gameTypeName(w.gameType);
                  return (
                    <li key={w.id}>
                      <button
                        type="button"
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/x-squat-world', w.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        className={draft?.id === w.id ? 'sel' : ''}
                        title={w.notes || undefined}
                        onClick={() => leave(`open ${w.name}`, () => open(w))}
                        onDoubleClick={() => void connect(w)}
                      >
                        {on && (
                          <span className="wm-live" role="img" aria-label="connected" title="Connected" />
                        )}
                        {w.name}{' '}
                        <span className="dim">
                          {w.relayWorld && w.via && w.via !== 'direct' ? (
                            <span data-testid={`shortcut-${w.id}`}>
                              {'\u2197 '}
                              {w.relayWorld} @{squatters.find((q) => q.id === w.via)?.name ?? 'a relay'}
                            </span>
                          ) : (
                            <>
                              {w.host}:{w.port}
                              {w.tls ? ' TLS' : ''}
                              {w.via && w.via !== 'direct' && !isWebApp() ? ' relay' : ''}
                            </>
                          )}
                        </span>
                        {kind && <span className="wm-kind">{kind}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {extension && <extension.ListSection ctx={extensionCtx} />}
          {relays.map((q) => {
            const book = relayBooks[q.id];
            const admin = canEdit(book);
            const tree = groupRelayWorlds(book, filter);
            return (
              <div key={q.id} className="wm-relay" role="group" aria-label={`Relay ${q.name}`}>
                <h2 className="wm-tree">
                  <button
                    type="button"
                    className={relaySel?.kind === 'group' && relaySel.relay === q.id ? 'sel' : ''}
                    onClick={() => pickRelay({ kind: 'group', relay: q.id }, `open ${q.name}`)}
                  >
                    {q.name}
                  </button>{' '}
                  {q.state && <span className={`badge sqstate ${q.state}`}>{q.state}</span>}
                </h2>
                {book?.error && <p className="hint">{book.error}</p>}
                {tree.map(([g, ws]) => (
                  <section
                    key={g}
                    aria-label={`${g} on ${q.name}`}
                    className={dragOver === `${q.id}/${g}` ? 'dropping' : ''}
                    onDragOver={(e) => {
                      if (!admin || !e.dataTransfer.types.includes(DRAG_RELAY_WORLD)) return;
                      e.preventDefault();
                      setDragOver(`${q.id}/${g}`);
                    }}
                    onDragLeave={() => setDragOver(null)}
                    onDrop={(e) => {
                      const rw = e.dataTransfer.getData(DRAG_RELAY_WORLD);
                      setDragOver(null);
                      if (!rw) return;
                      const { relay, name } = JSON.parse(rw) as { relay: string; name: string };
                      if (relay !== q.id) return;
                      e.preventDefault();
                      void regroup(relay, name, g);
                    }}
                  >
                    <h3>{g}</h3>
                    <ul>
                      {ws.length === 0 && <li className="hint dropHint">No worlds</li>}
                      {ws.map((w: RelayWorld) => (
                        <li key={w.name}>
                          <button
                            type="button"
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData(
                                DRAG_RELAY_WORLD,
                                JSON.stringify({ relay: q.id, name: w.name }),
                              );
                              e.dataTransfer.effectAllowed = 'copyMove';
                            }}
                            className={
                              relaySel?.kind === 'world' &&
                              relaySel.relay === q.id &&
                              relaySel.name === w.name
                                ? 'sel'
                                : ''
                            }
                            onClick={() =>
                              pickRelay({ kind: 'world', relay: q.id, name: w.name }, `open ${w.name}`)
                            }
                            onDoubleClick={() => void openRelayWorld(q.id, w.name).catch(fail)}
                          >
                            {w.session && (
                              <span
                                className="wm-live"
                                role="img"
                                aria-label="connected on the relay"
                                title="Connected on the relay"
                              />
                            )}
                            {w.name}{' '}
                            <span className="dim">
                              {w.host}:{w.port}
                              {w.tls ? ' TLS' : ''}
                            </span>
                            {w.gameType && <span className="wm-kind">{gameTypeName(w.gameType)}</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            );
          })}
          {groups.length === 0 &&
            (filter ? (
              <p className="hint">No worlds match.</p>
            ) : (
              <EmptyArt art="worlds">
                <p className="hint">No worlds yet.</p>
              </EmptyArt>
            ))}
          {newGroupUi}
          <button type="button" onClick={addWorld}>
            + Add world
          </button>
        </nav>
        <div className="worldedit">
          {askUi}
          {editorUi}
        </div>
      </div>
    </Dialog>
  );
}
