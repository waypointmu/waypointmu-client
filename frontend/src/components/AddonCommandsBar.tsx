import { useCallback, useEffect, useState } from 'react';
import type { MouseEvent } from 'react';
import type { AddonCommand } from '../api/types';
import { useSessions, useUi } from '../state/stores';

/**
 * The toolbar strip of the foreground world's addon commands (Mudlet's addCommand and the same in
 * every language; waypointmu 16-standard-library.md 4.8): one button per command placed on the
 * toolbar, its tooltip and owner in the title. A click runs it; a right-click offers to remove it,
 * whoever added it. Commands that wait for your permission are not listed by the engine.
 */
export function AddonCommandsBar() {
  const engine = useUi((s) => s.engine);
  const session = useSessions((s) => s.fg);
  const [cmds, setCmds] = useState<AddonCommand[]>([]);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    if (!engine || !session) {
      setCmds([]);
      return;
    }
    void engine
      .addonCommands(session)
      .then(setCmds)
      .catch(() => setCmds([]));
  }, [engine, session]);

  useEffect(() => {
    load();
    if (!engine) return undefined;
    return engine.on('addon-commands', (p) => {
      if (p.session === session) load();
    });
  }, [engine, session, load]);

  const shown = cmds.filter((c) => c.toolbar);
  if (!session || shown.length === 0) return null;

  const run = (c: AddonCommand): void => {
    setErr('');
    void engine?.runAddonCommand(session, c.id).catch((e: unknown) => setErr(String(e instanceof Error ? e.message : e)));
  };
  const remove = (e: MouseEvent, c: AddonCommand): void => {
    e.preventDefault();
    const from = c.package ? `the package ${c.package}` : 'your scripts';
    if (!window.confirm(`Remove the command "${c.name}" (from ${from})?`)) return;
    void engine?.removeAddonCommand(session, c.id).then(load);
  };

  return (
    <div className="addon-commands" role="toolbar" aria-label="Commands added by scripts and packages">
      {shown.map((c) => (
        <button
          key={c.id}
          type="button"
          className={`addon-cmd${c.checked ? ' checked' : ''}${c.pulse ? ' pulse' : ''}`}
          disabled={!c.enabled}
          aria-pressed={c.checked ? true : undefined}
          title={`${c.tooltip ? c.tooltip.replace(/<[^>]*>/g, '') + ' — ' : ''}from ${c.package ? `package ${c.package}` : 'your scripts'}${c.shortcut ? ` (${c.shortcut})` : ''}. Right-click to remove.`}
          onClick={() => run(c)}
          onContextMenu={(e) => remove(e, c)}
        >
          {c.name}
        </button>
      ))}
      {err && (
        <span role="alert" className="err">
          {err}
        </span>
      )}
    </div>
  );
}
