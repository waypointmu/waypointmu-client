import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WailsEngine, createEngine, hasWails } from './api';
import { App } from './App';
import { withCmcpBridge } from './cmcp/bridge';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installProblemCapture } from './lib/problems';
import { initTitleBar } from './lib/titlebar';

installProblemCapture();
// macOS uses an integrated title bar (ADR 0002): reserve the traffic-light area.
// macOS uses an integrated title bar by default (titlebar.go): reserve the traffic-light area at once;
// initTitleBar then applies the title bar the window really has (Preferences > Appearance > Title bar).
if (hasWails() && /Mac/.test(navigator.userAgent)) document.documentElement.classList.add('mac-titlebar');
// dev only (vite serve): lets a browser preview feed recorded game data into the layouts
if (import.meta.env.DEV || import.meta.env.MODE === 'hook') {
  void Promise.all([import('./layout/store'), import('./state/stores')]).then(([l, st]) => {
    (window as unknown as Record<string, unknown>).__squat = {
      layoutData: l.useLayoutData,
      sessions: st.useSessions,
      settings: st.useSettings,
      ui: st.useUi,
    };
  });
}
// the popped-out Developer Tools window's own process (devtoolswin.go)
const devToolsApp = (window as unknown as { go?: { main?: { DevToolsApp?: unknown } } }).go?.main
  ?.DevToolsApp;
// the help window's own process (helpwin.go): only the help browser
const helpApp = (
  window as unknown as { go?: { main?: { HelpApp?: { InitialTopic: () => Promise<string> } } } }
).go?.main?.HelpApp;
// a world's panel popped out into its own process (panelwin.go)
const panelApp = (window as unknown as { go?: { main?: { PanelApp?: unknown } } }).go?.main?.PanelApp;
if (panelApp) {
  void import('./model/panelWindow').then((m) => m.startPanelWindow(panelApp as never));
} else if (devToolsApp) {
  void import('./devtools/window').then((m) => m.startDevToolsWindow());
} else if (helpApp) {
  void import('./help/window').then((m) => m.startHelpWindow(helpApp));
} else {
  // the WaypointMU Client's engine: CMCP comes from the cmcp-0.2 extension through the widget-tree model; the bridge serves squatClient's
  // CMCP renderer from it (the mock keeps its own CMCP fixtures)
  initTitleBar();
  const base = createEngine();
  const engine = base instanceof WailsEngine ? withCmcpBridge(base) : base;
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <ErrorBoundary>
        <App engine={engine} />
      </ErrorBoundary>
    </StrictMode>,
  );
}
