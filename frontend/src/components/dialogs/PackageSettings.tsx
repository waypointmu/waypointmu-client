import { useCallback, useEffect, useState } from 'react';
import type { LibraryItem, PkgSettingField, PkgSettingsView } from '../../api/mudlet';
import { useUi } from '../../state/stores';

/** A value as the input shows it. */
const shown = (v: PkgSettingField['value']): string => (v === undefined || v === null ? '' : String(v));

const errText = (e: unknown): string => String(e instanceof Error ? e.message : e).replace(/^Error: /, '');

/**
 * A package's Settings section (waypointmu 25 5.1, phase H): its declared settings with the value
 * in force, each with its label, help, range or choices, whether it is the default, and where it
 * is kept (this world, or client-wide). Booleans, choices and colours apply at once; text and
 * numbers when the field is left or Enter is pressed. A secret is a password field that is never
 * filled in: the window is never told its value, only whether one is set.
 */
export function PackageSettingsSection({ p, worlds }: { p: LibraryItem; worlds: string[] }) {
  const engine = useUi((s) => s.engine);
  const global = p.scope === 'global';
  const active = p.worlds.filter((w) => w.state !== 'inactive').map((w) => w.world);
  const places = global ? ['', ...worlds] : [...active, ...worlds.filter((w) => !active.includes(w))];
  const [world, setWorld] = useState(places[0] ?? '');
  const [view, setView] = useState<PkgSettingsView | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(() => {
    if (!engine) return;
    void engine
      .packageSettings(world, p.id)
      .then((v) => {
        setView(v);
        setErr('');
      })
      .catch((e: unknown) => setErr(errText(e)));
  }, [engine, world, p.id]);
  useEffect(() => load(), [load]);

  if (!engine || (!global && places.length === 0)) return null;

  const done = (v: PkgSettingsView, text: string): void => {
    setView(v);
    setErr('');
    setMsg(text);
  };
  const set = (f: PkgSettingField, value: string): void => {
    setDrafts((d) => {
      const { [f.key]: _, ...rest } = d;
      return rest;
    });
    void engine
      .setPackageSetting(world, p.id, f.key, value)
      .then((v) => done(v, f.secret ? `${f.label || f.key} is set.` : `${f.label || f.key}: ${value}`))
      .catch((e: unknown) => setErr(errText(e)));
  };
  const reset = (keys: string[]): void =>
    void engine
      .resetPackageSettings(world, p.id, keys)
      .then((v) =>
        done(
          v,
          keys.length ? `${keys.join(', ')} back to the default.` : 'Every setting is back to its default.',
        ),
      )
      .catch((e: unknown) => setErr(errText(e)));
  const commit = (f: PkgSettingField): void => {
    const d = drafts[f.key];
    if (d === undefined || (!f.secret && d === shown(f.value))) return;
    if (f.secret && d === '') return;
    set(f, d);
  };
  const draft = (f: PkgSettingField, v: string): void => setDrafts((d) => ({ ...d, [f.key]: v }));
  const onKey = (f: PkgSettingField) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(f);
    }
  };

  const input = (f: PkgSettingField) => {
    const id = `pkg-set-${p.id}-${f.key}`;
    const label = f.label || f.key;
    switch (f.type) {
      case 'bool':
        return (
          <input
            id={id}
            type="checkbox"
            aria-label={label}
            checked={f.value === true}
            onChange={(e) => set(f, e.target.checked ? 'true' : 'false')}
          />
        );
      case 'choice':
      case 'enum':
        return (
          <select id={id} aria-label={label} value={shown(f.value)} onChange={(e) => set(f, e.target.value)}>
            {(f.choices ?? []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        );
      case 'colour':
      case 'color':
        return (
          <input
            id={id}
            type="color"
            aria-label={label}
            value={shown(f.value) || '#000000'}
            onChange={(e) => set(f, e.target.value)}
          />
        );
      case 'int':
      case 'number':
        return (
          <input
            id={id}
            type="number"
            aria-label={label}
            min={f.min}
            max={f.max}
            step={f.type === 'int' ? 1 : 'any'}
            value={drafts[f.key] ?? shown(f.value)}
            onChange={(e) => draft(f, e.target.value)}
            onBlur={() => commit(f)}
            onKeyDown={onKey(f)}
          />
        );
      default:
        return f.secret ? (
          <input
            id={id}
            type="password"
            aria-label={label}
            autoComplete="off"
            placeholder={f.isSet ? '(secret: set, not shown)' : '(secret: not set)'}
            value={drafts[f.key] ?? ''}
            onChange={(e) => draft(f, e.target.value)}
            onBlur={() => commit(f)}
            onKeyDown={onKey(f)}
          />
        ) : (
          <input
            id={id}
            type="text"
            aria-label={label}
            value={drafts[f.key] ?? shown(f.value)}
            onChange={(e) => draft(f, e.target.value)}
            onBlur={() => commit(f)}
            onKeyDown={onKey(f)}
          />
        );
    }
  };

  const range = (f: PkgSettingField): string => {
    if (f.min !== undefined && f.max !== undefined) return `${f.min} to ${f.max}`;
    if (f.min !== undefined) return `at least ${f.min}`;
    if (f.max !== undefined) return `at most ${f.max}`;
    return '';
  };

  return (
    <section aria-label="Settings" className="pkg-sec" data-testid="pkg-settings">
      <h3>Settings</h3>
      {places.length > 1 && (
        <label>
          Values for{' '}
          <select aria-label="Settings for" value={world} onChange={(e) => setWorld(e.target.value)}>
            {places.map((w) => (
              <option key={w || '(client)'} value={w}>
                {w === '' ? 'the whole client' : w}
              </option>
            ))}
          </select>
        </label>
      )}
      {view?.note && <p className="hint">{view.note}</p>}
      {view && view.fields.length > 0 && (
        <>
          <table className="pkg-table pkg-settings" aria-label={`Settings of ${p.id}`}>
            <tbody>
              {view.fields.map((f) => {
                const perWorldHere = global && f.perWorld && world === '';
                return (
                  <tr key={f.key} data-testid={`pkg-setting-${f.key}`}>
                    <td>
                      <label htmlFor={`pkg-set-${p.id}-${f.key}`}>{f.label || f.key}</label>
                      {f.help && <div className="hint small">{f.help}</div>}
                    </td>
                    <td>
                      {perWorldHere ? (
                        <span className="dim">set per world: pick a world above</span>
                      ) : (
                        input(f)
                      )}
                    </td>
                    <td className="dim small">
                      {f.isSet ? '' : '(default) '}
                      {range(f)}
                      {f.world !== undefined && global
                        ? f.world
                          ? ` kept for ${f.world}`
                          : ' client-wide'
                        : ''}
                    </td>
                    <td>
                      {f.isSet && !perWorldHere && (
                        <button
                          type="button"
                          aria-label={`Reset ${f.label || f.key}`}
                          onClick={() => reset([f.key])}
                        >
                          Reset
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="actions">
            <button type="button" disabled={!view.fields.some((f) => f.isSet)} onClick={() => reset([])}>
              Reset all
            </button>
          </div>
        </>
      )}
      {msg && <p role="status">{msg}</p>}
      {err && (
        <p role="alert" className="err">
          {err}
        </p>
      )}
    </section>
  );
}
