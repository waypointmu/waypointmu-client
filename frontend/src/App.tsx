import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { DevToolsRow } from './devtools/DevToolsRow';
import { GplusFrame } from './gplus/GplusFrame';
import { LayoutSettings } from './gplus/LayoutSettings';
import { followGplus } from './gplus/store';
import { followPopouts } from './gplus/popouts';
import type { EngineAPI } from './api/types';
import { autoConnect, startController } from './state/controller';
import type { Controller } from './state/controller';
import { ControllerContext } from './state/controller-context';
import { useSessions, useSettings, useUi } from './state/stores';
import { useShake } from './cmcp/pane';
import { useTheme } from './state/hooks';
import { PaneHosts } from './cmcp/PaneHost';
import { applyTheme } from './themes';
import { LiveRegion } from './components/output/LiveRegion';
import { getOutput } from './components/output/handle';
import { ConsoleView } from './components/console/ConsoleView';
import { LayoutHost } from './layout/host';
import { StatusBar } from './components/statusbar/StatusBar';
import { RemoteControl } from './remote/RemoteControl';
import { AddonCommandsBar } from './components/AddonCommandsBar';
import { TabBar } from './components/tabs/TabBar';
import { MenuBar } from './components/menu/MenuBar';
import { useMenuShortcuts } from './components/menu/worldMenus';
import { detectPlatform } from './lib/platform';
import { QuickConnect } from './components/dialogs/QuickConnect';
import { SettingsDialog } from './components/dialogs/SettingsDialog';
import { WorldManager } from './components/dialogs/WorldManager';
import { SessionSettings } from './components/dialogs/SessionSettings';
import { AboutDialog } from './components/dialogs/AboutDialog';
import { DiagnosticsDialog } from './components/dialogs/DiagnosticsDialog';
import { DiagLogDialog } from './components/dialogs/DiagLogDialog';
import { BugReportDialog } from './components/dialogs/BugReportDialog';
import { ScriptLogDialog } from './components/dialogs/ScriptLogDialog';
import { LayoutsDialog } from './components/dialogs/LayoutsDialog';
import { LibrariesDialog, checkLibrariesAtStart } from './components/dialogs/LibrariesDialog';
import { RenameDialog } from './components/dialogs/RenameDialog';
import { AwayDialog } from './components/dialogs/AwayDialog';
import HistoryBrowser from './components/history/HistoryBrowser';
import { UploadHost } from './components/upload/UploadDialog';
import { PackConsentHost } from './components/dialogs/PackConsentDialog';
import { MudletRepoBrowser, PackageConsentHost, PackageManager } from './components/dialogs/PackageDialogs';
import { MudletFrame } from './mudlet/MudletLayer';
import { PermissionPromptHost } from './components/dialogs/PermissionPrompt';
import { AskPromptHost } from './components/dialogs/AskPrompt';
import { SpeechConsentHost, useListeningTitle } from './components/input/SpeechConsent';
import { TlsPromptHost } from './components/dialogs/TlsPrompt';
import { AlertAmbientOverlay } from './components/AlertAmbientOverlay';
import { ScreenHelpHost } from './components/dialogs/ScreenHelpDialog';
import { useGlobalKeys } from './global-keys';
import { insertIntoInput, openHelp } from './help/command';
import { applyTfVar } from './lib/tfvars';
import { GfxProvider } from './gfx/GfxHost';
import { setTfBindings } from './lib/tfkeys';
import { setMudletBindings } from './mudlet/keys';
import { DockFrame, hasPanels } from './model/ModelWindows';
import { followModel, useModel } from './model/store';
import { BeaconLoader } from './components/brand/Brand';
import { WindowControls } from './components/window/WindowControls';
import {
  isTitleBarDrag,
  syncTitleBarColours,
  titleBarDoubleClick,
  titleBarMenu,
  useTitleBar,
} from './lib/titlebar';
import { loadHintSettings } from './devtools/hints';
import './styles/app.css';
// the WaypointMU theme's glass chrome: after app.css, so its rules win ties
import './components/brand/theme-waypointmu.css';

// The help browser and its content load on first use, keeping the main bundle small.
const HelpBrowser = lazy(() => import('./components/help/HelpBrowser'));
// The editor workspace (/edit) loads on first use as well.
const EditorWorkspace = lazy(() => import('./components/editor/EditorWorkspace'));

function Dialogs() {
  const d = useUi((s) => s.dialog);
  switch (d) {
    case 'worlds':
      return <WorldManager />;
    case 'quick':
      return <QuickConnect />;
    case 'settings':
      return <SettingsDialog />;
    case 'rename':
      return <RenameDialog />;
    case 'help':
      return (
        <Suspense fallback={null}>
          <HelpBrowser />
        </Suspense>
      );
    case 'away':
      return <AwayDialog />;
    case 'history':
      return <HistoryBrowser />;
    case 'session':
      return <SessionSettings />;
    case 'about':
      return <AboutDialog />;
    case 'diagnostics':
      return <DiagnosticsDialog />;
    case 'diaglog':
      return <DiagLogDialog />;
    case 'bugreport':
      return <BugReportDialog />;
    case 'layouts':
      return <LayoutsDialog />;
    case 'libraries':
      return <LibrariesDialog />;
    case 'gplus':
      return <LayoutSettings />;
    case 'scriptlog':
      return <ScriptLogDialog />;
    case 'packages':
      return <PackageManager />;
    case 'mudletrepo':
      return <MudletRepoBrowser />;
    default:
      return null;
  }
}

function Toasts() {
  const toasts = useUi((s) => s.toasts);
  useEffect(() => {
    if (toasts.length === 0) return;
    const t = setTimeout(() => useUi.getState().dismissToast(toasts[0].id), 6000);
    return () => clearTimeout(t);
  }, [toasts]);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.level}`}>
          {t.text}
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => useUi.getState().dismissToast(t.id)}
          >
            &times;
          </button>
        </div>
      ))}
    </div>
  );
}

function Workspace({ engine }: { engine: EngineAPI }) {
  const fg = useSessions((s) => s.fg);
  const session = useSessions((s) => (s.fg ? s.sessions[s.fg] : undefined));
  const consoleOpen = useUi((s) => s.consoleOpen);
  // windows a script or extension opened in this world's window manager (waypointmu ui/wm). cmcp-0.2's console is not one of them:
  // squatClient's LCARS renderer draws it over the text (the screen above, the game text in its port below; cmcp/bridge.ts)
  const hasWindows = useModel(() => (fg ? hasPanels(fg) : false));

  // the Console is the screen while no world is open, and whenever its tab is picked
  if (consoleOpen || !fg || !session) return <ConsoleView />;
  const main = (
    // GMCP+ screens around the output and input line; without any it is just those
    <GplusFrame session={fg}>
      <MudletFrame session={fg}>
        <PaneHosts>
          <LayoutHost session={session} />
        </PaneHosts>
      </MudletFrame>
    </GplusFrame>
  );
  if (!hasWindows) return main;
  // the world's panels docked around its output and floating over it (waypointmu docs/design/19)
  return (
    <DockFrame
      session={fg}
      main={main}
      activate={(sid, a) => void engine.activate(sid, a).catch(() => undefined)}
    />
  );
}

export function App({ engine }: { engine: EngineAPI }) {
  const [controller, setController] = useState<Controller | null>(null);
  const [error, setError] = useState('');
  const theme = useTheme();
  const view = useUi((s) => s.view);
  const fontFamily = useSettings((s) => s.settings.fontFamily);
  const fontSize = useSettings((s) => s.settings.fontSize);
  // a hit while no console screen is up: the game output is nudged instead, so a hit is felt wherever the player is aboard
  const fgSession = useSessions((s) => s.fg);
  const shake = useShake((s) => (fgSession ? s.by[fgSession] : undefined));
  const unread = useSessions((s) =>
    Object.values(s.sessions).reduce((n, x) => n + (x.id === s.fg ? 0 : x.unread), 0),
  );

  useEffect(() => {
    let c: Controller | null = null;
    let dead = false;
    startController(engine)
      .then((ctl) => {
        if (dead) ctl.dispose();
        else {
          c = ctl;
          setController(ctl);
          void checkLibrariesAtStart(engine);
          void autoConnect(engine); // worlds marked "connect at start", once start-up reached its restore step
        }
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    const off = engine.on('quit', () => window.close());
    const offHelp = engine.on('help', (p) => openHelp(p.topic));
    const offInput = engine.on('input', (p) => insertIntoInput(p.text));
    const offDialog = engine.on('dialog', (p) => {
      const ids = [
        'worlds',
        'quick',
        'settings',
        'help',
        'history',
        'about',
        'layouts',
        'libraries',
        'gplus',
        'packages',
        'mudletrepo',
        'diagnostics',
        'bugreport',
        'scriptlog',
      ] as const;
      // Preferences deep links: "prefs://security/granted", "prefs:security", "settings:security"
      const link = /^(?:prefs:(?:\/\/)?|settings:)(.+)$/.exec(p.name);
      if (link) return useUi.getState().openPrefs(link[1]);
      // /addworld with no arguments: the World manager on a new world
      if (p.name === 'worlds-add') return useUi.getState().openAddWorld();
      // relays are groups in the World manager (waypointmu docs/design/27)
      if (p.name === 'squatters' || p.name === 'relays') return useUi.getState().openRelays();
      const id = ids.find((x) => x === p.name);
      if (id) useUi.getState().openDialog(id);
    });
    const offVar = engine.on('tfvar', (p) => applyTfVar(p.name, p.value));
    const offKeys = engine.on('tfkeys', (p) => setTfBindings(p.seqs));
    const offMudletKeys = engine.on('mudletkeys', (p) => setMudletBindings(p.session, p.keys ?? []));
    void engine
      .tfKeyBindings()
      .then(setTfBindings)
      .catch(() => undefined);
    const offModel = followModel(engine);
    const offGplus = followGplus(engine);
    const offPopouts = followPopouts(engine);
    // the hint strip's settings (state.json) and the panels out in windows of their own
    void loadHintSettings(engine).catch(() => undefined);
    void engine
      .panelsPopped()
      .then((ps) => ps.forEach((p) => useModel.getState().setPopped(p, true)))
      .catch(() => undefined);
    const offPopped = engine.on('panel-popped', (p) => useModel.getState().setPopped(p, true));
    const offDocked = engine.on('panel-docked', (p) => useModel.getState().setPopped(p, false));
    const tick = setInterval(() => useUi.getState().tick(), 1000);
    return () => {
      dead = true;
      off();
      offHelp();
      offInput();
      offDialog();
      offVar();
      offKeys();
      offMudletKeys();
      offModel();
      offGplus();
      offPopouts();
      offPopped();
      offDocked();
      clearInterval(tick);
      c?.dispose();
    };
  }, [engine]);

  useEffect(() => {
    applyTheme(theme);
    syncTitleBarColours(theme); // the window frame follows the theme (titlebar.go)
  }, [theme]);
  const tb = useTitleBar();
  const integratedRow = tb.known && tb.mode === 'integrated' && tb.os !== 'darwin';
  // an empty part of the title bar: double-click does what the system does, right-click (Windows) opens the system menu
  const onTitleBarDouble = (e: React.MouseEvent): void => {
    if (isTitleBarDrag(e.target as Element)) titleBarDoubleClick();
  };
  const onTitleBarMenu = (e: React.MouseEvent): void => {
    if (tb.os !== 'windows' || !isTitleBarDrag(e.target as Element)) return;
    e.preventDefault();
    titleBarMenu();
  };
  // the unread count first; " (listening)" last while the microphone is open (speech to text)
  useListeningTitle(unread > 0 ? `(${unread}) WaypointMU` : 'WaypointMU');
  const badgeOn = useSettings((s) => s.settings.iconBadge);
  useEffect(() => {
    void engine?.setBadge(badgeOn ? unread : 0).catch(() => undefined); // the unread count on the taskbar button / Dock icon
  }, [engine, unread, badgeOn]);
  useGlobalKeys(controller, getOutput);
  const platform = useMemo(() => detectPlatform(), []);
  useMenuShortcuts(platform === 'mac'); // the world menus' shortcuts (waypointmu 25 3.6)

  return (
    <ControllerContext.Provider value={controller}>
      <GfxProvider engine={engine}>
        <div
          className="app"
          style={
            {
              '--font': fontFamily,
              '--font-size': `${fontSize}px`,
              '--shake-x': `${shake?.x ?? 0}px`,
              '--shake-y': `${shake?.y ?? 0}px`,
            } as React.CSSProperties
          }
        >
          <a
            className="skip"
            href="#main-input"
            onClick={(e) => {
              e.preventDefault();
              document.querySelector<HTMLElement>('.inputline textarea, .inputline input')?.focus();
            }}
          >
            Skip to input
          </a>
          {/* macOS: the room under the traffic lights when no tab bar takes it (the editor) */}
          {view !== 'terminal' && <div className="titlestrip" aria-hidden="true" />}
          {integratedRow ? (
            // Windows and Linux, integrated: one frameless title row with the menus, the tabs and the window buttons
            <header className="titlebar-row" onDoubleClick={onTitleBarDouble} onContextMenu={onTitleBarMenu}>
              {tb.buttons === 'left' && <WindowControls />}
              {platform !== 'mac' && <MenuBar platform={platform} />}
              {view === 'terminal' ? <TabBar /> : <span className="tbspace" />}
              {tb.buttons !== 'left' && <WindowControls />}
            </header>
          ) : (
            <>
              {platform !== 'mac' && <MenuBar platform={platform} />}
              {view === 'terminal' && (
                <header
                  onDoubleClick={
                    tb.os === 'darwin' && tb.mode === 'integrated' ? onTitleBarDouble : undefined
                  }
                >
                  <TabBar />
                </header>
              )}
            </>
          )}
          {error ? (
            <p role="alert" className="err pad">
              Failed to start: {error}
            </p>
          ) : view === 'editor' ? (
            <Suspense
              fallback={
                <main className="empty" aria-busy="true">
                  <BeaconLoader size={48} label="Loading the editor" />
                </main>
              }
            >
              <EditorWorkspace />
            </Suspense>
          ) : (
            <DevToolsRow>
              <Workspace engine={engine} />
            </DevToolsRow>
          )}
          <AddonCommandsBar />
          <StatusBar />
          <LiveRegion />
          <Toasts />
          <Dialogs />
          <UploadHost />
          <PackConsentHost />
          <PackageConsentHost />
          <PermissionPromptHost />
          <AskPromptHost />
          <SpeechConsentHost />
          <TlsPromptHost />
          <ScreenHelpHost />
          <AlertAmbientOverlay />
          <RemoteControl />
        </div>
      </GfxProvider>
    </ControllerContext.Provider>
  );
}
