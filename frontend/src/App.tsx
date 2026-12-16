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
import { useTheme } from './state/hooks';
import { usePublishTheme } from './state/publishTheme';
import { applyTheme } from './themes';
import { applyThemeLayout } from './widgets/store';
import { LiveRegion } from './components/output/LiveRegion';
import { BusyAnnouncer } from './components/busy/BusyIndicator';
import { applyBusy, followConnecting } from './state/busy';
import { getOutput } from './components/output/handle';
import { ConsoleView } from './components/console/ConsoleView';
import { SessionView } from './components/session/SessionView';
import { StatusBar } from './components/statusbar/StatusBar';
import { RemoteControl } from './remote/RemoteControl';
import { AddonCommandsBar } from './components/AddonCommandsBar';
import { TabBar } from './components/tabs/TabBar';
import { MenuBar } from './components/menu/MenuBar';
import { DesktopHeader } from './components/chrome/DesktopHeader';
import { useMenuShortcuts } from './components/menu/worldMenus';
import { detectPlatform } from './lib/platform';
import { isWebApp } from './lib/host';
import { uiOverrides } from './lib/ui';
import { QuickConnect } from './components/dialogs/QuickConnect';
import { SettingsDialog } from './components/dialogs/SettingsDialog';
import { WorldManager } from './components/dialogs/WorldManager';
import { SessionSettings } from './components/dialogs/SessionSettings';
import { AboutDialog } from './components/dialogs/AboutDialog';
import { DiagnosticsDialog } from './components/dialogs/DiagnosticsDialog';
import { DiagLogDialog } from './components/dialogs/DiagLogDialog';
import { BugReportDialog } from './components/dialogs/BugReportDialog';
import { ScriptLogDialog } from './components/dialogs/ScriptLogDialog';
import { LibrariesDialog, checkLibrariesAtStart } from './components/dialogs/LibrariesDialog';
import { RenameDialog } from './components/dialogs/RenameDialog';
import { AwayDialog } from './components/dialogs/AwayDialog';
import HistoryBrowser from './components/history/HistoryBrowser';
import { UploadHost } from './components/upload/UploadDialog';
import { MudletRepoBrowser, PackageConsentHost, PackageManager } from './components/dialogs/PackageDialogs';
import { MudletFrame } from './mudlet/MudletLayer';
import { PermissionPromptHost } from './components/dialogs/PermissionPrompt';
import { AskPromptHost } from './components/dialogs/AskPrompt';
import { PackagePromptHost } from './components/dialogs/PackagePrompt';
import { SpeechConsentHost, useListeningTitle } from './components/input/SpeechConsent';
import { TlsPromptHost } from './components/dialogs/TlsPrompt';
import { useGlobalKeys } from './global-keys';
import { insertIntoInput, openHelp } from './help/command';
import { applyTfVar } from './lib/tfvars';
import { GfxProvider } from './gfx/GfxHost';
import { setTfBindings } from './lib/tfkeys';
import { setMudletBindings } from './mudlet/keys';
import { DockFrame, hasPanels } from './model/ModelWindows';
import { followModel, useModel } from './model/store';
import { WidgetSpace } from './widgets/WidgetSpace';
import { WidgetManager } from './widgets/WidgetManager';
import { useWidgetSpace } from './widgets/owned';
import { WindowControls } from './components/window/WindowControls';
import {
  isTitleBarDrag,
  syncTitleBarColours,
  titleBarDoubleClick,
  titleBarMenu,
  useTitleBar,
} from './lib/titlebar';
import { loadHintSettings } from './devtools/hints';
import { ScreenHost } from './screens/ScreenHost';
import './styles/app.css';
// the WaypointMU theme's glass chrome: after app.css, so its rules win ties
import './components/brand/theme-waypointmu.css';

// The help browser and its content load on first use, keeping the main bundle small.
const HelpBrowser = lazy(() => import('./components/help/HelpBrowser'));

function Dialogs() {
  const d = useUi((s) => s.dialog);
  switch (d) {
    case 'worlds':
      return <WorldManager />;
    case 'quick':
      return <QuickConnect />;
    case 'settings': {
      const Prefs = uiOverrides().Preferences;
      return Prefs ? <Prefs /> : <SettingsDialog />;
    }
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
    case 'widget-manager':
      return <WidgetManager />;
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
  // windows a script or extension opened in this world's window manager (waypointmu ui/wm)
  const hasWindows = useModel(() => (fg ? hasPanels(fg) : false));
  const space = useWidgetSpace((s) => s.on);

  // the Console is the screen while no world is open, and whenever its tab is picked
  if (consoleOpen || !fg || !session) return <ConsoleView />;
  const main = (
    // GMCP+ screens around the output and input line; without any it is just those
    <GplusFrame session={fg}>
      <MudletFrame session={fg}>
        <SessionView session={session} />
      </MudletFrame>
    </GplusFrame>
  );
  // the world's panels docked around its output and floating over it (waypointmu docs/design/19)
  const inner = !hasWindows ? (
    main
  ) : (
    <DockFrame
      session={fg}
      main={main}
      activate={(sid, a) => void engine.activate(sid, a).catch(() => undefined)}
    />
  );
  // the desktop window keeps every docked widget, a package's or a game's, in the player's snap regions
  return space ? <WidgetSpace session={fg} main={inner} /> : inner;
}

export function App({ engine }: { engine: EngineAPI }) {
  const [controller, setController] = useState<Controller | null>(null);
  const [error, setError] = useState('');
  const theme = useTheme();
  usePublishTheme(engine);
  const view = useUi((s) => s.view);
  const fontFamily = useSettings((s) => s.settings.fontFamily);
  const fontSize = useSettings((s) => s.settings.fontSize);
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
    const offBusy = engine.on('busy', applyBusy);
    const offConnecting = followConnecting();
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
      offBusy();
      offConnecting();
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
    applyThemeLayout(theme.layout);
    syncTitleBarColours(theme); // the window frame follows the theme (titlebar.go)
  }, [theme]);
  const tb = useTitleBar();
  const integratedRow = tb.known && tb.mode === 'integrated' && tb.os !== 'darwin';
  // the browser build supplies its own top chrome (brand button + drawer) via the web package
  const TopChrome = uiOverrides().TopChrome;
  // the desktop's single-row header (components/chrome); the browser build keeps its own (TopChrome / host adapter)
  const desktopHeader = !isWebApp() && !TopChrome;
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
  // macOS uses the native menu bar; the browser build has none, so it draws the in-window one.
  const menuPlatform = useMemo<Exclude<ReturnType<typeof detectPlatform>, 'mac'>>(
    () => (platform === 'mac' ? 'linux' : platform),
    [platform],
  );
  useMenuShortcuts(platform === 'mac'); // the world menus' shortcuts (waypointmu 25 3.6)

  return (
    <ControllerContext.Provider value={controller}>
      <GfxProvider engine={engine}>
        <div
          className={desktopHeader ? 'app dh-app' : 'app'}
          style={
            {
              '--font': fontFamily,
              '--font-size': `${fontSize}px`,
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
          {view !== 'terminal' && !desktopHeader && <div className="titlestrip" aria-hidden="true" />}
          {desktopHeader ? (
            <DesktopHeader />
          ) : integratedRow ? (
            // Windows and Linux, integrated: one frameless title row with the menus, the tabs and the window buttons
            <header className="titlebar-row" onDoubleClick={onTitleBarDouble} onContextMenu={onTitleBarMenu}>
              {tb.buttons === 'left' && <WindowControls />}
              {(platform !== 'mac' || isWebApp()) && <MenuBar platform={menuPlatform} />}
              {view === 'terminal' ? <TabBar /> : <span className="tbspace" />}
              {tb.buttons !== 'left' && <WindowControls />}
            </header>
          ) : TopChrome ? (
            <TopChrome />
          ) : (
            <>
              {(platform !== 'mac' || isWebApp()) && <MenuBar platform={menuPlatform} />}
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
          ) : view === 'screen' ? null : (
            <DevToolsRow>
              <Workspace engine={engine} />
            </DevToolsRow>
          )}
          {/* kept mounted so a screen keeps what it holds while the terminal shows */}
          <ScreenHost engine={engine} />
          <AddonCommandsBar />
          <StatusBar />
          <LiveRegion />
          <BusyAnnouncer />
          <Toasts />
          <Dialogs />
          <UploadHost />
          <PackageConsentHost />
          <PermissionPromptHost />
          <AskPromptHost />
          <PackagePromptHost />
          <SpeechConsentHost />
          {!isWebApp() && <TlsPromptHost />}
          <RemoteControl />
        </div>
      </GfxProvider>
    </ControllerContext.Provider>
  );
}
