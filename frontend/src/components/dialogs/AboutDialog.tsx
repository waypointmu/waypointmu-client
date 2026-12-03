import { useEffect, useState } from 'react';
import { Dialog } from './Dialog';
import { useUi } from '../../state/stores';
import { BrandArt, Wordmark } from '../brand/Brand';

/** About WaypointMU: the same dialog on every platform (the native macOS About panel is not used). */
export function AboutDialog() {
  const engine = useUi((s) => s.engine);
  const [version, setVersion] = useState('');
  useEffect(() => {
    void engine
      ?.appVersion()
      .then(setVersion)
      .catch(() => undefined);
  }, [engine]);
  const close = (): void => useUi.getState().openDialog(null);
  return (
    <Dialog title="About WaypointMU" onClose={close} size="small">
      <div className="about">
        <div className="about-art" aria-hidden="true">
          <BrandArt art="about" width={640} height={240} />
          <Wordmark height={44} sub />
        </div>
        <h2>WaypointMU{version ? ` ${version}` : ''}</h2>
        <p>A graphical client for MUDs, MUSHes and other MU* games.</p>
        <p>Free software, licensed GPL-3.0-or-later.</p>
        <p className="dim">Source: github.com/itsnotyoutoday/waypointmu-client</p>
        <div className="actions">
          <button type="button" className="primary" onClick={close} data-autofocus>
            Close
          </button>
        </div>
      </div>
    </Dialog>
  );
}
