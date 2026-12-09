import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Dialog } from './Dialog';
import { useSessions, useUi } from '../../state/stores';
import { showConnected } from '../../state/controller';
import { GAME_TYPES } from '../../lib/modules';
import { squatterLabel } from '../../lib/tfcontrol';
import type { LayoutInfo, RelayBook, WorldConfig } from '../../api/types';
import { isGameTypeChoice } from '../../api/types';
import { detectedLabel } from './WorldManager';
import { BUILTIN_LAYOUTS } from '../../layout/builtin';

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="sset-row">
    <span className="sset-label">{label}</span>
    <span className="sset-value">{children}</span>
  </div>
);

/**
 * Settings of ONE connection (the tab's): what it is connected to, the game type, saving a quick
 * connect as a world, and, once it has ended, the route to reconnect through. The connection
 * itself (host, port, TLS, encoding and the squatter route) is locked while it is live: change it
 * in Worlds, or disconnect first. The application's own settings are in Settings.
 */
export function SessionSettings() {
  const engine = useUi((s) => s.engine);
  const sid = useUi((s) => s.sessionDialog);
  const squatters = useUi((s) => s.squatters);
  const worlds = useUi((s) => s.worlds);
  const s = useSessions((st) => (sid ? st.sessions[sid] : undefined));
  const [name, setName] = useState(s?.name ?? '');
  const [route, setRoute] = useState(s?.via ?? 'direct');
  const [msg, setMsg] = useState('');
  const [userLayouts, setUserLayouts] = useState<LayoutInfo[]>([]);
  const layoutHere = useUi((st) => (sid ? st.sessionLayouts[sid] : undefined)) ?? '';
  useEffect(() => {
    void engine
      ?.listLayouts()
      .then(setUserLayouts)
      .catch(() => undefined);
  }, [engine]);
  // a relay's world: its record on the relay is what a game type chosen here is saved in
  const via = s?.via && s.via !== 'direct' ? s.via : '';
  const [book, setBook] = useState<RelayBook | null>(null);
  useEffect(() => {
    if (!via) return;
    void engine
      ?.relayWorlds(via)
      .then(setBook)
      .catch(() => setBook(null));
    return engine?.on('relay-worlds', (b) => {
      if (b.relay === via) setBook(b);
    });
  }, [engine, via, s?.gameType]);
  const close = (): void => useUi.getState().openDialog(null);

  if (!s || !engine) {
    return (
      <Dialog title="Connection settings" onClose={close}>
        <p>This connection is gone.</p>
      </Dialog>
    );
  }
  const live = s.state !== 'ended';
  const routeName = (via: string): string => {
    if (via === 'direct') return 'Direct';
    const q = squatters.find((x) => x.id === via);
    return q ? squatterLabel(q) : `Relay: ${via}`;
  };
  const world = s.worldId ? worlds.find((w) => w.id === s.worldId) : undefined;
  const fail = (e: unknown): void => setMsg(e instanceof Error ? e.message : String(e));
  const record = book?.worlds.find((w) => w.host === s.host && w.port === String(s.port));
  const relayName = squatters.find((x) => x.id === via)?.name ?? via;
  const canEdit = book?.role === 'admin';
  const chooseGameType = (gameType: string): void => {
    if (!record) return void engine.setGameType(s.id, gameType).catch(fail);
    void engine
      .putRelayWorld(via, { world: { ...record, gameType }, baseRev: record.rev ?? 0, save: true })
      .then(() => setMsg(''))
      .catch(fail);
  };

  const saveAsWorld = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const nm = name.trim();
    if (!nm) return setMsg('Give the world a name.');
    try {
      const w: WorldConfig = {
        id: '',
        name: nm,
        host: s.host,
        port: s.port,
        tls: s.tls,
        tlsVerify: s.tlsVerify === 'insecure' || s.tlsVerify === 'pin' ? s.tlsVerify : 'strict',
        encoding: s.encoding === 'latin1' ? 'latin1' : 'utf-8',
        via: s.via || 'direct',
        ...(layoutHere ? { layout: layoutHere } : {}),
        ...(s.gameType && isGameTypeChoice(s.gameTypeSource) ? { gameType: s.gameType } : {}),
      };
      const saved = await engine.saveWorld(w);
      await engine.setSessionWorld(s.id, saved.id);
      useUi.getState().setWorlds(await engine.listWorlds());
      useUi.getState().toast('info', `Saved ${saved.name} to your worlds.`);
      setMsg('');
    } catch (x) {
      fail(x);
    }
  };

  const reconnect = async (): Promise<void> => {
    try {
      const info = s.worldId
        ? await engine.connect({ worldId: s.worldId, via: route }) // the route chosen here, not the world's saved one
        : await engine.reconnect(s.id); // as the world it was: its character logs in again
      close();
      showConnected(engine, info);
    } catch (x) {
      fail(x);
    }
  };

  const lock = (
    <span className="sset-lock" title="Locked while connected" aria-label="locked">
      &#128274;
    </span>
  );

  return (
    <Dialog title="Connection settings" onClose={close}>
      <div className="sset">
        <h3>{s.name}</h3>
        <fieldset>
          <legend>Connection {live && lock}</legend>
          <Row label="Host">
            {s.host}:{s.port}
          </Row>
          <Row label="TLS">
            {s.tls
              ? s.tlsVerify === 'insecure'
                ? 'on, certificate not verified'
                : s.tlsVerify === 'pin'
                  ? 'on, certificate pinned'
                  : 'on'
              : 'off'}
          </Row>
          <Row label="Encoding">
            {via ? (s.charset ?? 'UTF-8') : s.encoding === 'latin1' ? 'Latin-1' : 'UTF-8'}
          </Row>
          <Row label="Route">
            {live || s.worldId ? (
              routeName(s.via || 'direct')
            ) : (
              <select aria-label="Route" value={route} onChange={(e) => setRoute(e.target.value)}>
                <option value="direct">Direct</option>
                {squatters.map((q) => (
                  <option key={q.id} value={q.id}>
                    {squatterLabel(q)}
                  </option>
                ))}
              </select>
            )}
          </Row>
          {live ? (
            <p className="dim">
              The connection is fixed while it is open, including how it reaches the game (direct or through a
              relay). To change it, {s.worldId ? 'edit the world' : 'save it as a world'} and reconnect, or
              disconnect this tab first.
            </p>
          ) : s.worldId ? (
            <p className="dim">This connection belongs to a world: its route is part of the world.</p>
          ) : (
            <p className="dim">This connection has ended. Pick a route and reconnect.</p>
          )}
        </fieldset>

        <fieldset>
          <legend>Layout</legend>
          <Row label="For this connection">
            <select
              aria-label="Layout for this connection"
              value={layoutHere}
              onChange={(e) => useUi.getState().setSessionLayout(s.id, e.target.value)}
            >
              <option value="">{world?.layout ? "The world's layout" : 'The default layout'}</option>
              {BUILTIN_LAYOUTS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
              {userLayouts.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Row>
          {world && layoutHere !== (world.layout ?? '') && layoutHere !== '' && (
            <button
              type="button"
              onClick={() =>
                void engine
                  .saveWorld({ ...world, layout: layoutHere })
                  .then(() => setMsg(`"${world.name}" will use this layout every time.`))
                  .catch(fail)
              }
            >
              Use it for the world "{world.name}" from now on
            </button>
          )}
          <p className="dim">
            {world
              ? 'Chosen here for this tab only, until you remember it for the world (or set it in Worlds).'
              : 'Chosen here for this tab only. Save the connection as a world to keep a layout with it.'}
          </p>
        </fieldset>

        <fieldset>
          <legend>Game</legend>
          <Row label="Game type">
            <select
              aria-label="Game type"
              value={
                record
                  ? (record.gameType ?? '')
                  : s.gameTypeSource === 'user' || s.gameTypeSource === 'world'
                    ? (s.gameType ?? '')
                    : ''
              }
              disabled={!!record && !canEdit}
              onChange={(e) => chooseGameType(e.target.value)}
            >
              <option value="">{detectedLabel(s)}</option>
              {GAME_TYPES.map((g) => (
                <option key={g.type} value={g.type}>
                  {g.name}
                </option>
              ))}
              <option value="other">Something else</option>
            </select>
          </Row>
          <p className="dim">
            Decides which tools apply (the Object Editor is for MU* games).{' '}
            {record
              ? canEdit
                ? `Saved in the world on ${relayName}, for every device and ${relayName} itself.`
                : `Set in the world on ${relayName}; only an admin device may change it.`
              : "Changing it affects this connection only; a world's own setting is in Worlds."}
          </p>
        </fieldset>

        {record && (
          <p>
            <button
              type="button"
              onClick={() => {
                useUi.getState().setEditRelayWorld({ relay: via, name: record.name });
                useUi.getState().openDialog('worlds');
              }}
            >
              Edit world {record.name} on {relayName}...
            </button>
          </p>
        )}

        {!s.worldId && !record && (
          <form onSubmit={(e) => void saveAsWorld(e)}>
            <fieldset>
              <legend>Save as world</legend>
              <p className="dim">
                Keeps this connection in your world list so you can open it again by name.
              </p>
              <label>
                Name <input aria-label="World name" value={name} onChange={(e) => setName(e.target.value)} />
              </label>{' '}
              <button type="submit" className="primary">
                Save as world
              </button>
            </fieldset>
          </form>
        )}
        {world && (
          <p>
            <button
              type="button"
              onClick={() => {
                useUi.getState().setEditWorld(world.id);
                useUi.getState().openDialog('worlds');
              }}
            >
              Edit world {world.name}...
            </button>
          </p>
        )}
        {msg && (
          <p role="alert" className="err">
            {msg}
          </p>
        )}
        <div className="actions">
          {!live && (
            <button type="button" className="primary" onClick={() => void reconnect()}>
              Reconnect
            </button>
          )}
          <button type="button" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </Dialog>
  );
}
