// Preferences > Display > GMCP+ > Layout Settings: the default view, offer notices, where the game text goes beside a
// screen, its hide key, and putting a world's layouts back.
import { useState } from 'react';
import type { Settings } from '../api/types';
import { Dialog, Field } from '../components/dialogs/Dialog';
import { useSessions, useSettings, useUi } from '../state/stores';
import { arrange, useGplus } from './store';
import { isWebApp } from '../lib/host';

const KEYS = ['F2', 'F3', 'F4', 'F6', 'F7', 'F9', 'F10', 'F11', 'F12'];
/** The browser owns F5, F11 and F12. */
const WEB_KEYS = KEYS.filter((k) => k !== 'F11' && k !== 'F12');

export function LayoutSettings() {
  const settings = useSettings((s) => s.settings);
  const engine = useUi((s) => s.engine);
  const fg = useSessions((s) => s.fg);
  const screens = useGplus((s) => (fg ? s.by[fg] : undefined));
  const [confirm, setConfirm] = useState(false);
  const save = (change: Partial<Settings>): void => {
    const next = { ...useSettings.getState().settings, ...change };
    useSettings.getState().set(next);
    void engine?.saveSettings(next).catch((e: unknown) => useUi.getState().toast('error', String(e)));
  };
  const select = (label: string, value: string, options: [string, string][], key: keyof Settings, hint?: string) => (
    <Field label={label} hint={hint}>
      <select value={value} onChange={(e) => save({ [key]: e.target.value })}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </Field>
  );
  const close = (): void => useUi.getState().openDialog(null);
  return (
    <Dialog title="Layout Settings" onClose={close} size="small">
      {select(
        'Default view',
        settings.gplusView || 'immersive',
        [
          ['immersive', 'Immersive screen'],
          ['widgets', 'Widgets'],
        ],
        'gplusView',
        'For a place you have not chosen a view for.',
      )}
      <label className="gpf-checkline">
        <input type="checkbox" checked={!settings.gplusNoOffers} onChange={(e) => save({ gplusNoOffers: !e.target.checked })} />
        <span>Tell me about new widgets</span>
      </label>
      {select(
        'Game text beside a screen',
        settings.gplusTextSide || 'auto',
        [
          ['auto', 'As the screen suggests'],
          ['left', 'Left'],
          ['right', 'Right'],
          ['stacked', 'Below or above'],
        ],
        'gplusTextSide',
      )}
      {select(
        'Game text size',
        settings.gplusTextSize || '',
        [
          ['', 'As the screen places it (large beside widgets)'],
          ['compact', 'Compact'],
          ['balanced', 'Balanced'],
          ['large', 'Large'],
        ],
        'gplusTextSize',
        'No screen or widget makes the text and input line smaller than a size you pick.',
      )}
      <Field label="Game text, most columns beside a screen">
        <input
          type="number"
          min={60}
          max={120}
          value={settings.gplusTextCols || 80}
          onChange={(e) => save({ gplusTextCols: Math.max(60, Math.min(120, Number(e.target.value) || 80)) })}
        />
      </Field>
      {select('Hide or show the screen or widgets', settings.gplusOffKey || 'F4', (isWebApp() ? WEB_KEYS : KEYS).map((k) => [k, k]), 'gplusOffKey')}
      <fieldset className="gpf-reset">
        <legend>Reset</legend>
        {!screens && <p className="hint">Connect a world with screens to reset its layouts.</p>}
        <button type="button" disabled={!screens} onClick={() => fg && void arrange(fg, { op: 'reset' })}>
          Reset this place
        </button>{' '}
        <button
          type="button"
          disabled={!screens}
          onClick={() => {
            if (!confirm) return setConfirm(true);
            setConfirm(false);
            if (fg) void arrange(fg, { op: 'resetAll' });
          }}
        >
          {confirm ? 'Really reset every place of this world?' : 'Reset all places of this world'}
        </button>
      </fieldset>
    </Dialog>
  );
}
