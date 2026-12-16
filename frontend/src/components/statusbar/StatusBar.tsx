import { useSessions, useSettings, useUi } from '../../state/stores';
import { WorldMuteButton } from '../SoundButtons';
import { formatClock } from '../../lib/humanize';
import { BeaconLoader, StatusGlyph } from '../brand/Brand';

const STATE_LABEL = { connecting: 'Connecting', connected: 'Connected', ended: 'Ended' } as const;
const LINK_LABEL = {
  attached: 'Attached',
  detached: 'Detached',
  unreachable: 'Unreachable',
} as const;

export function StatusBar() {
  const fg = useSessions((s) => s.fg);
  const sessions = useSessions((s) => s.sessions);
  const status = useSessions((s) => (fg ? s.status[fg] : undefined));
  const paused = useSessions((s) => (fg ? s.paused[fg] : undefined));
  const now = useUi((s) => s.now);
  const suspended = useUi((s) => s.suspended);
  const engine = useUi((s) => s.engine);
  const squatters = useUi((s) => s.squatters);
  const consoleOpen = useUi((s) => s.consoleOpen);
  const cur = fg && !consoleOpen ? sessions[fg] : undefined;
  const timestamps = useSettings((s) => s.settings.timestamps);
  const toggleTimestamps = (): void => {
    const next = { ...useSettings.getState().settings, timestamps: !timestamps };
    useSettings.getState().set(next);
    void engine?.saveSettings(next).catch((e: unknown) => useUi.getState().toast('error', String(e instanceof Error ? e.message : e)));
  };
  const activity = Object.values(sessions).filter((s) => s.id !== fg && s.unread > 0).length;

  return (
    <footer className="statusbar" role="status" aria-label="Status">
      <span className="seg world">{cur ? cur.name : 'Home'}</span>
      {cur && (
        <span className={`seg state ${cur.state}`}>
          {cur.state === 'connecting' ? (
            <BeaconLoader size={12} label="" />
          ) : (
            <StatusGlyph status={cur.state === 'ended' ? (cur.link === 'unreachable' ? 'unreachable' : 'detached') : 'connected'} />
          )}{' '}
          {STATE_LABEL[cur.state]}
        </span>
      )}
      {cur && cur.state !== 'ended' && <WorldMuteButton session={cur.id} />}
      {cur?.link && (
        <span
          className={`seg link ${cur.link}`}
          title={`This session runs in ${squatters.find((q) => q.id === cur.via)?.name ?? 'the Waypoint Relay'}; the state of this window's link to it`}
          data-testid="link-state"
        >
          <StatusGlyph status={cur.link === 'attached' ? 'connected' : cur.link} /> {LINK_LABEL[cur.link]}
          {squatters.find((q) => q.id === cur.via)
            ? ` ${cur.link === 'attached' ? 'to' : 'from'} ${squatters.find((q) => q.id === cur.via)?.name}`
            : ''}
        </span>
      )}
      {suspended && (
        <span className="seg suspended">
          <StatusGlyph status="idle" /> Suspended{' '}
          <button type="button" className="linkbtn" onClick={() => void engine?.resume()}>
            Resume
          </button>
        </span>
      )}
      {activity > 0 && (
        <span className="seg activity" title="Sessions with unread output">
          Active: {activity}
        </span>
      )}
      {paused?.paused && (
        <span className="seg more">--More-- {paused.unread > 0 ? `(${paused.unread})` : ''}</span>
      )}
      {(status ?? []).map((f, i) => (
        <span key={`${i}:${f.name}`} className={`seg field ${f.attrs ?? ''}`} data-field={f.name}>
          {f.text}
        </span>
      ))}
      <span className="grow" />
      <button
        type="button"
        className={`seg tsbtn${timestamps ? ' on' : ''}`}
        onClick={toggleTimestamps}
        aria-pressed={timestamps}
        title={timestamps ? 'Timestamps on: click to hide the time each line arrived' : 'Show the time each line arrived'}
        aria-label="Show line timestamps"
      >
        <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <circle cx="8" cy="8" r="6.2" />
          <path d="M8 4.5V8l2.5 1.5" />
        </svg>
      </button>
      <span className="seg clock">{formatClock(now)}</span>
    </footer>
  );
}
