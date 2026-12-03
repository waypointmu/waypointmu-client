// The popped-out Developer Tools window (devtoolswin.go): a second process of the app showing only
// the DevTools panel; its calls and the hub's messages go through the main window.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DevToolsPanel } from './DevTools';
import { useDevTools } from './store';
import { applyTheme, dark } from '../themes';
import '../styles/app.css';
import '../components/brand/theme-waypointmu.css';

export function startDevToolsWindow(): void {
  applyTheme(dark);
  document.title = 'WaypointMU Developer Tools';
  useDevTools.setState({ open: true, focus: 'devtools' });
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <div className="app" style={{ height: '100vh', display: 'flex' }}>
        <DevToolsPanel />
      </div>
    </StrictMode>,
  );
}
