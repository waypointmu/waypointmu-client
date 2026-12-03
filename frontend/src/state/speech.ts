// Speech to text in the window (waypointmu docs/design/18 B7): what the engine can do, who holds the
// microphone, the greyed partial text, phrases waiting for their input bar, and the consent question.
import { create } from 'zustand';
import type { EngineAPI, SpeechEvent, SpeechStatus } from '../api/types';
import { CONSOLE_ID, useSettings, useUi } from './stores';

/** The states in which the microphone is open (the indicator shows). */
const ACTIVE = new Set(['starting', 'listening', 'processing']);

export const isListeningState = (state: string): boolean => ACTIVE.has(state);

/** A phrase for an input bar: inserted at its cursor by the InputLine of that session. */
export const SPEECH_INSERT_EVENT = 'wpmu-speech-insert';
export interface SpeechInsertDetail {
  sessionId: string;
  text: string;
  handled?: boolean;
}

interface SpeechState {
  /** null until speechInfo() answered */
  info: SpeechStatus | null;
  state: string;
  /** the session holding the microphone (CONSOLE_ID for the Home tab), '' for none */
  owner: string;
  /** the greyed text while speaking, by session */
  partial: Record<string, string>;
  /** phrases for input bars that were not showing, by session */
  pending: Record<string, string>;
  /** the one-time consent question is open */
  asking: boolean;
}

const initial = (): SpeechState => ({
  info: null,
  state: 'uninitialized',
  owner: '',
  partial: {},
  pending: {},
  asking: false,
});

export const useSpeech = create<SpeechState>(() => initial());

/** The window's id of an engine session ("" is the Home tab). */
const local = (session: string): string => session || CONSOLE_ID;

/** Whether the microphone is open for this session. */
export function listeningFor(s: Pick<SpeechState, 'state' | 'owner'>, sessionId: string): boolean {
  return isListeningState(s.state) && s.owner === sessionId;
}

/** Whether the microphone is open at all (the window title says so). */
export const listeningAnywhere = (s: Pick<SpeechState, 'state' | 'owner'>): boolean =>
  isListeningState(s.state) && s.owner !== '';

/** Asks the engine once what it can do; a failed call (an older Go side) means "not available". */
export async function loadSpeechInfo(engine: EngineAPI): Promise<void> {
  try {
    const info = await engine.speechInfo();
    useSpeech.setState({
      info,
      state: info.state || 'uninitialized',
      owner: info.owner ? local(info.owner) : '',
    });
  } catch (e) {
    useSpeech.setState({
      info: {
        available: false,
        compiled: false,
        backend: '',
        onDevice: false,
        why: e instanceof Error ? e.message : String(e),
        state: 'uninitialized',
        owner: '',
        consent: false,
      },
    });
  }
}

/** Takes the phrase waiting for an input bar that was not showing. */
export function takePending(sessionId: string): string {
  const p = useSpeech.getState().pending[sessionId];
  if (!p) return '';
  useSpeech.setState((s) => {
    const { [sessionId]: _drop, ...rest } = s.pending;
    return { pending: rest };
  });
  return p;
}

const setPartial = (sessionId: string, text: string): void =>
  useSpeech.setState((s) => {
    if ((s.partial[sessionId] ?? '') === text) return s;
    const { [sessionId]: _old, ...rest } = s.partial;
    return { partial: text ? { ...rest, [sessionId]: text } : rest };
  });

/** One speech event of the engine. */
export function handleSpeechEvent(engine: EngineAPI, e: SpeechEvent): void {
  const sid = local(e.session);
  switch (e.kind) {
    case 'partial':
      if (e.user) setPartial(sid, e.text ?? '');
      return;
    case 'result': {
      setPartial(sid, '');
      if (!e.user || e.route === 'send') return; // the engine sent it itself
      const text = (e.text ?? '').trim();
      if (!text) return;
      const d: SpeechInsertDetail = { sessionId: sid, text };
      window.dispatchEvent(new CustomEvent<SpeechInsertDetail>(SPEECH_INSERT_EVENT, { detail: d }));
      if (!d.handled)
        useSpeech.setState((s) => ({
          pending: { ...s.pending, [sid]: s.pending[sid] ? `${s.pending[sid]} ${text}` : text },
        }));
      return;
    }
    case 'state': {
      const state = e.state ?? 'uninitialized';
      const active = isListeningState(state);
      useSpeech.setState((s) => ({
        state,
        owner: active ? sid : s.owner === sid || !isListeningState(s.state) ? '' : s.owner,
        info: s.info ? { ...s.info, state } : s.info,
      }));
      if (!active) setPartial(sid, '');
      return;
    }
    case 'error':
      setPartial(sid, '');
      useUi.getState().toast('error', `Speech to text: ${e.text || 'something went wrong'}`);
      return;
    case 'handover':
      // another world took the microphone: ask the engine who holds it now
      setPartial(sid, '');
      void loadSpeechInfo(engine);
      return;
    case 'consent':
      useSpeech.setState({ asking: true });
      return;
  }
}

/** The consent answer: to the engine (which keeps speechConsent) and to this window's settings. */
export function answerConsent(engine: EngineAPI | null, allow: boolean): void {
  useSpeech.setState((s) => ({ asking: false, info: s.info ? { ...s.info, consent: allow } : s.info }));
  const st = useSettings.getState();
  st.set({ ...st.settings, speechConsent: allow });
  void engine?.speechConsent(allow).catch((err: unknown) => useUi.getState().toast('error', String(err)));
}

export type SpeechAction = 'on' | 'off' | 'toggle' | 'cancel' | 'ptt';

const fail = (err: unknown): void =>
  useUi.getState().toast('error', `Speech to text: ${err instanceof Error ? err.message : String(err)}`);

/** Starts, stops or cancels listening for a session (the mic button, the talk key, /speech). */
export function speechAction(engine: EngineAPI | null, sessionId: string, action: SpeechAction): void {
  if (!engine) return;
  const s = useSpeech.getState();
  if (!s.info?.available) {
    useUi.getState().toast('info', speechStatusText());
    return;
  }
  const route = useSettings.getState().settings.speechRoute === 'send' ? 'send' : 'input';
  const mine = listeningFor(s, sessionId);
  switch (action) {
    case 'on':
      if (!mine) void engine.speechStart(sessionId, route, 'continuous').catch(fail);
      return;
    case 'ptt':
      void engine.speechStart(sessionId, route, 'ptt').catch(fail);
      return;
    case 'off':
      void engine.speechStop(sessionId).catch(fail);
      return;
    case 'cancel':
      setPartial(sessionId, '');
      void engine.speechCancel(sessionId).catch(fail);
      return;
    case 'toggle':
      if (mine) void engine.speechStop(sessionId).catch(fail);
      else void engine.speechStart(sessionId, route, 'continuous').catch(fail);
      return;
  }
}

/** "/speech", "/speech on|off|toggle|cancel": the action ('' = show the status), or null for anything else. */
export function parseSpeechCommand(line: string): SpeechAction | '' | 'bad' | null {
  const m = /^\s*\/speech(?:\s+(.*?))?\s*$/i.exec(line);
  if (!m) return null;
  const arg = (m[1] ?? '').toLowerCase();
  if (arg === '') return '';
  if (arg === 'on' || arg === 'off' || arg === 'toggle' || arg === 'cancel') return arg;
  return 'bad';
}

/** One line about speech to text for /speech. */
export function speechStatusText(): string {
  const s = useSpeech.getState();
  const i = s.info;
  if (!i) return 'Speech to text: still asking the engine.';
  if (!i.available) return `Speech to text is not available: ${i.why || 'no recogniser'}.`;
  const where = i.onDevice ? 'on this computer' : 'off this computer';
  const who = isListeningState(s.state)
    ? `listening${s.owner === CONSOLE_ID ? ' in Home' : ''}`
    : s.state === 'uninitialized'
      ? 'ready to start'
      : s.state;
  return `Speech to text (${i.backend || 'recogniser'}, ${where}): ${who}. Use /speech on, off, toggle or cancel.`;
}

/** Tests: back to nothing known. */
export function resetSpeech(): void {
  useSpeech.setState(initial());
}
