// Shows the screens packages bring (waypointmu docs/adr/0006), each in a sandboxed frame (frame.ts)
// that stays alive while hidden, and carries messages between a frame and the package that offered
// it. Everything from a frame is taken as untrusted: who spoke is told by the frame's window, never
// by the message, and a frame may only name the worlds that offer its screen.
import { useEffect, useRef, useState } from 'react';
import type { EngineAPI, ScreenInfo, SessionInfo } from '../api/types';
import { Dialog } from '../components/dialogs/Dialog';
import { toggleDevTools } from '../devtools/winnav';
import { openHelp } from '../help/command';
import { useControllerRef } from '../state/controller-context';
import { isWebApp } from '../lib/host';
import type { Controller } from '../state/controller';
import { useTheme } from '../state/hooks';
import { useSessions, useSettings, useUi } from '../state/stores';
import { FRAME_SANDBOX, frameDocument } from './frame';
import { closeScreen } from './objectEditor';
import { screenKey, useScreens } from './store';
import type { ScreenRef } from './store';

interface Mounted extends ScreenRef {
  html: string;
  title: string;
}

interface FrameState {
  window: Window | null;
  ready: boolean;
  queue: unknown[];
}

const TOAST_LEVELS = ['info', 'warn', 'error'] as const;

/**
 * The live sessions that offer a screen and are of a game it is for, in tab order. A screen a
 * client-level extension offers (session "") belongs to every world; the page names the world it is
 * for in each message.
 */
export function screenWorlds(
  ref: ScreenRef,
  offers: ScreenInfo[],
  order: string[],
  sessions: Record<string, SessionInfo>,
): SessionInfo[] {
  const mine = offers.filter((o) => o.package === ref.package && o.id === ref.id);
  return order
    .map((id) => sessions[id])
    .filter((s) => {
      if (!s || s.state === 'ended') return false;
      const o = mine.find((x) => x.session === s.id || x.session === '');
      return !!o && (o.families.length === 0 || (!!s.gameFamily && o.families.includes(s.gameFamily)));
    });
}

function copyText(text: string): void {
  const rt = (window as unknown as { runtime?: { ClipboardSetText?: (t: string) => Promise<boolean> } }).runtime;
  const done = rt?.ClipboardSetText ? rt.ClipboardSetText(text) : navigator.clipboard.writeText(text);
  void Promise.resolve(done).catch(() => useUi.getState().toast('error', 'Could not copy: the clipboard is not available.'));
}

function appAction(controller: Controller | null, name: unknown, index: unknown): void {
  const ui = useUi.getState();
  const s = useSessions.getState();
  const step = (by: number): void => {
    if (s.order.length < 2) return;
    const i = s.fg ? s.order.indexOf(s.fg) : 0;
    controller?.switchTo(s.order[(i + by + s.order.length) % s.order.length]);
  };
  switch (name) {
    case 'toggle':
      closeScreen();
      break;
    case 'worlds':
    case 'settings':
      ui.openDialog(name);
      break;
    case 'help':
      openHelp();
      break;
    case 'devtools':
      toggleDevTools();
      break;
    case 'next-world':
      step(1);
      break;
    case 'previous-world':
      step(-1);
      break;
    case 'world': {
      const id = typeof index === 'number' ? s.order[index] : undefined;
      if (id) controller?.switchTo(id);
      break;
    }
  }
}

export function ScreenHost({ engine }: { engine: EngineAPI | null }) {
  const controller = useControllerRef();
  const view = useUi((s) => s.view);
  const offers = useScreens((s) => s.offers);
  const current = useScreens((s) => s.current);
  const dialog = useScreens((s) => s.dialog);
  const order = useSessions((s) => s.order);
  const sessions = useSessions((s) => s.sessions);
  const fg = useSessions((s) => s.fg);
  const settings = useSettings((s) => s.settings);
  const theme = useTheme();
  const [mounted, setMounted] = useState<Mounted[]>([]);
  const frames = useRef(new Map<string, FrameState>());
  const elements = useRef(new Map<string, HTMLIFrameElement>());
  const loading = useRef(new Set<string>());
  const controllerRef = useRef(controller);
  controllerRef.current = controller;

  const frameOf = (key: string): FrameState => {
    let f = frames.current.get(key);
    if (!f) frames.current.set(key, (f = { window: null, ready: false, queue: [] }));
    return f;
  };
  const post = (key: string, message: Record<string, unknown>): void => {
    const f = frameOf(key);
    const target = elements.current.get(key)?.contentWindow;
    // the frame has no origin to name: only its own window is posted to
    if (f.ready && target) target.postMessage({ wpmu: 1, ...message }, '*');
    else if (f.queue.length < 200) f.queue.push(message);
  };

  const isUp = (key: string): boolean => {
    const s = useScreens.getState();
    if (s.dialog && screenKey(s.dialog) === key) return true;
    return useUi.getState().view === 'screen' && !!s.current && screenKey(s.current) === key;
  };
  const isDialog = (ref: ScreenRef): boolean =>
    useScreens.getState().offers.some((o) => o.package === ref.package && o.id === ref.id && o.dialog);
  const closeDialog = (): void => {
    const d = useScreens.getState().dialog;
    if (!d) return;
    frames.current.delete(screenKey(d)); // the frame goes with the dialog; the next one says ready again
    useScreens.setState({ dialog: null });
    setMounted((m) => m.filter((x) => screenKey(x) !== screenKey(d)));
  };

  const stateFor = (ref: ScreenRef) => {
    const s = useScreens.getState();
    const x = useSessions.getState();
    const { fontFamily, fontSize, boldAsBright, minContrast, linkify } = useSettings.getState().settings;
    return {
      type: 'state',
      platform: isWebApp() ? ('web' as const) : ('desktop' as const),
      worlds: screenWorlds(ref, s.offers, x.order, x.sessions).map(
        ({ id, name, host, port, tls, state, worldId, gameType, gameFamily, gameTypeName, via }) => ({
          id, name, host, port, tls, state, worldId, gameType, gameFamily, gameTypeName, via,
          startedAt: 0, firstSeq: 0, lastSeq: 0, unread: 0, attached: 1, remoteEcho: false,
        }),
      ),
      // the other live worlds: the page lists them so the player can go to them from the screen
      others: x.order
        .map((id) => x.sessions[id])
        .filter((w) => w && w.state !== 'ended' && !screenWorlds(ref, s.offers, x.order, x.sessions).some((o) => o.id === w.id))
        .map(({ id, name, host, port }) => ({ id, name, host, port })),
      fg: x.fg,
      settings: { theme: theme.id, fontFamily, fontSize, boldAsBright, minContrast, linkify },
      theme,
      visible: isUp(screenKey(ref)),
    };
  };

  // what the engine says
  useEffect(() => {
    if (!engine) return;
    const offList = engine.on('screens', (list) => useScreens.setState({ offers: list ?? [] }));
    void engine
      .screens()
      .then((list) => useScreens.setState({ offers: list }))
      .catch(() => undefined);
    const show = (ref: ScreenRef, session: string): void => {
      // a client-level screen (no world named) is shown as it is, in the world in front
      if (session && useSessions.getState().fg !== session) controllerRef.current?.switchTo(session);
      if (isDialog(ref)) {
        useScreens.setState({ dialog: ref });
        return;
      }
      useScreens.setState({ current: ref });
      useUi.getState().setView('screen');
      elements.current.get(screenKey(ref))?.focus();
    };
    const offShow = engine.on('screen-show', (p) => {
      const ref = { package: p.package, id: p.id };
      const key = screenKey(ref);
      if (frames.current.has(key) && !loading.current.has(key)) {
        show(ref, p.session);
        return;
      }
      if (loading.current.has(key)) return;
      loading.current.add(key);
      frameOf(key);
      void engine
        .screenPage(p.session, p.package, p.id)
        .then((page) => {
          const title =
            useScreens.getState().offers.find((o) => o.package === p.package && o.id === p.id)?.title ?? p.id;
          setMounted((m) => [...m.filter((x) => screenKey(x) !== key), { ...ref, title, html: frameDocument(page) }]);
          show(ref, p.session);
        })
        .catch((e: unknown) => {
          frames.current.delete(key);
          useUi.getState().toast('error', String(e instanceof Error ? e.message : e));
        })
        .finally(() => loading.current.delete(key));
    });
    const offMessage = engine.on('screen-message', (p) => {
      const key = screenKey({ package: p.package, id: p.id });
      if (frames.current.has(key)) post(key, { type: 'message', world: p.session, data: p.data });
    });
    return () => {
      offList();
      offShow();
      offMessage();
    };
  // post and stateFor read refs and stores; theme, their one render value, is listed where used
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);

  // what the frames say
  useEffect(() => {
    const onMessage = (e: MessageEvent): void => {
      let key = '';
      let el: HTMLIFrameElement | undefined;
      for (const [k, x] of elements.current) {
        if (e.source && x.contentWindow === e.source) [key, el] = [k, x];
      }
      const m = e.data as Record<string, unknown> | null;
      if (!el || !m || typeof m !== 'object' || m.wpmu !== 1) return;
      const [pkg, id] = key.split(' ');
      const ref = { package: pkg, id };
      const ui = useUi.getState();
      const visible = isUp(key);
      const offered = (world: unknown): world is string => {
        const x = useSessions.getState();
        return screenWorlds(ref, useScreens.getState().offers, x.order, x.sessions).some((s) => s.id === world);
      };
      switch (m.type) {
        case 'ready': {
          const f = frameOf(key);
          f.ready = true;
          post(key, stateFor(ref));
          for (const q of f.queue.splice(0)) post(key, q as Record<string, unknown>);
          break;
        }
        case 'send':
          if (offered(m.world)) {
            void engine?.screenMessage(m.world, pkg, id, JSON.stringify(m.data ?? null)).catch(() => undefined);
          }
          break;
        case 'close':
          if (visible && isDialog(ref)) closeDialog();
          else if (visible) closeScreen();
          break;
        case 'switch':
          if (visible && offered(m.world)) controllerRef.current?.switchTo(m.world);
          else if (visible && typeof m.world === 'string' && useSessions.getState().sessions[m.world]) {
            // a world this screen is not for: leave the screen and show that world
            controllerRef.current?.switchTo(m.world);
            ui.setView('terminal');
          }
          break;
        case 'toast': {
          const level = TOAST_LEVELS.find((l) => l === m.level);
          if (level && typeof m.text === 'string') ui.toast(level, m.text.slice(0, 500));
          break;
        }
        case 'copy':
          // only what the player is looking at and using may fill the clipboard
          if (visible && document.activeElement === el && typeof m.text === 'string') copyText(m.text);
          break;
        case 'action':
          if (visible) appAction(controllerRef.current, m.name, m.index);
          break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  // post and stateFor read refs and stores; theme, their one render value, is listed where used
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, theme]);

  // every frame follows the window's worlds, theme and settings
  useEffect(() => {
    for (const x of mounted) {
      if (frames.current.get(screenKey(x))?.ready) post(screenKey(x), stateFor(x));
    }
  // post and stateFor read refs and stores; theme, their one render value, is listed where used
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, offers, current, dialog, view, order, sessions, fg, settings, theme]);

  // a screen nobody offers any more goes; one without a world left falls back to the terminal
  useEffect(() => {
    const gone = mounted.filter((x) => !offers.some((o) => o.package === x.package && o.id === x.id));
    if (gone.length > 0) {
      for (const x of gone) frames.current.delete(screenKey(x));
      setMounted((m) => m.filter((x) => !gone.includes(x)));
    }
    if (view === 'screen' && current && screenWorlds(current, offers, order, sessions).length === 0) {
      closeScreen();
    }
  }, [mounted, offers, view, current, order, sessions]);

  useEffect(() => {
    useScreens.setState({
      command: (name) => {
        const cur = useScreens.getState().current;
        if (cur) post(screenKey(cur), { type: 'command', name });
      },
    });
  // post and stateFor read refs and stores; theme, their one render value, is listed where used
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (view === 'screen' && current) elements.current.get(screenKey(current))?.focus();
  }, [view, current, mounted]);

  if (mounted.length === 0) return null;
  const frameFor = (x: Mounted, hidden: boolean) => {
    const key = screenKey(x);
    return (
          <iframe
            key={key}
            ref={(el) => {
              if (el) elements.current.set(key, el);
              else elements.current.delete(key);
            }}
            title={x.title}
            sandbox={FRAME_SANDBOX}
            referrerPolicy="no-referrer"
            allow=""
            srcDoc={x.html}
            hidden={hidden}
          />
    );
  };
  const asDialog = dialog ? mounted.find((x) => screenKey(x) === screenKey(dialog)) : undefined;
  const pages = mounted.filter((x) => !offers.some((o) => o.package === x.package && o.id === x.id && o.dialog));
  return (
    <>
      <main className="screen-host" hidden={view !== 'screen'}>
        {pages.map((x) => frameFor(x, !current || screenKey(current) !== screenKey(x)))}
      </main>
      {asDialog && (
        <Dialog title={asDialog.title} onClose={closeDialog} wide size="prefs" className="screen-dialog">
          {frameFor(asDialog, false)}
        </Dialog>
      )}
    </>
  );
}

