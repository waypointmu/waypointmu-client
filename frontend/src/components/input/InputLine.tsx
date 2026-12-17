import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import { byteOffset, hasTfBindings, indexOfByte, isTfBound, tfKeySeq } from '../../lib/tfkeys';
import { handleKey, initialEdit, keyName, NO_NAV, pasteToLines } from '../../lib/keymap';
import { checkBalance } from '../../lib/mushcode';
import type { BalanceIssue } from '../../lib/mushcode';
import type { CodeEditorHandle, CursorInfo } from '../codeeditor';
import { Dialog } from '../dialogs/Dialog';
import { parseUploadCommand } from '../../lib/upload/command';
import { beginUpload } from '../../lib/upload/store';
import type { EditState, Keymap } from '../../lib/keymap';
import { DEFAULT_KEYMAP } from '../../lib/keymap';
import { currentChunk, lineCol, prepareBlock } from '../../lib/softcode';
import { sendBlock } from '../../lib/blocksender';
import type { BlockProgress, BlockSend } from '../../lib/blocksender';
import {
  MAX_LINES,
  MIN_LINES,
  clampInputHeight,
  heightBounds,
  lineHeightPx,
  storedHeight,
  withHeight,
} from '../../lib/inputsize';
import { loadDraft, loadEditorPrefs, saveDraft, saveEditorPrefs } from '../../lib/drafts';
import type { EditorPrefs, InputDraft } from '../../lib/drafts';
import { HISTORY_USE_EVENT, TOGGLE_EDITOR_EVENT } from '../../lib/inputevents';
import type { HistoryUseDetail } from '../../lib/inputevents';
import { worldKey } from '../../lib/worldkey';
import { LineProvenance, wasEntered } from '../../lib/provenance';
import { getHistory, recordHistory, seedHistory } from '../../state/history';
import { CONSOLE_ID, useSessions, useSettings, useUi } from '../../state/stores';
import { INSERT_EVENT, openHelp, parseHelpCommand } from '../../help/command';
import type { InsertDetail } from '../../help/command';
import { EditorPane, modLabel } from './EditorPane';
import { PasswordInput } from './PasswordInput';
import { ResizeHandle } from './ResizeHandle';
import { isMudletBound, mudletTakes, qtKeyAny, qtKeyOf, setMudletBindings } from '../../mudlet/keys';
import {
  closingShortcode,
  emojiFlags,
  emojiTableNow,
  emoticonAt,
  loadEmojiTable,
  shortcodeWord,
  withSkinTone,
} from '../../lib/emoji';
import type { EmojiEntry, EmojiMatch, EmojiTable } from '../../lib/emoji';
import {
  SPEECH_INSERT_EVENT,
  listeningFor,
  parseSpeechCommand,
  speechAction,
  speechStatusText,
  takePending,
  useSpeech,
} from '../../state/speech';
import type { SpeechInsertDetail } from '../../state/speech';
import { EmojiPicker, loadRecent, loadTone } from './EmojiPicker';
import { MicIcon, SmileyIcon, WidgetsIcon } from './icons';
import './emoji-speech.css';
import { DockHome } from '../../gplus/dockSlot';
import { useShape } from '../../gplus/shape';
import { PhoneKeys } from './PhoneKeys';
import { LoginCard } from './LoginCard';
import { modeOf, prefixesOf, withMode } from '../../lib/speechmode';
import { useGplus } from '../../gplus/store';
import { isWebApp } from '../../lib/host';

const NATIVE_DELETE = new Set(['Backspace', 'Delete', 'C-h', 'C-d']);
const DEFAULT_EDITOR_H = 240;
/** Holding the mic button or the talk key longer than this is push to talk; shorter is a tap (toggle). */
const HOLD_MS = 300;
const POPUP_MAX = 8;
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);

/** One conversion the next keystroke can take back (Ctrl/Cmd+Z; Backspace for an emoticon). */
interface UndoRecord {
  kind: 'colon' | 'emoticon';
  after: string;
  afterCursor: number;
  before: string;
  beforeCursor: number;
}

interface Press {
  timer: ReturnType<typeof setTimeout> | null;
  ptt: boolean;
  wasOn: boolean;
}

/** An emoji with the remembered skin tone when it takes one. */
const tonedEmoji = (e: EmojiEntry): string => {
  const t = e.skin ? loadTone() : 0;
  return t > 0 ? withSkinTone(e.emoji, t) : e.emoji;
};

/** Text inserted at a position, with a space before it when it would run into a word. */
const spaced = (text: string, at: number, ins: string): string =>
  at > 0 && !/\s/.test(text[at - 1] ?? '') ? ` ${ins}` : ins;

export interface InputLineProps {
  sessionId: string;
  remoteEcho: boolean;
  disabled?: boolean;
  /** Shown in the empty input while it is disabled (e.g. TinyFugue holds the keyboard). */
  disabledReason?: string;
  keymap?: Keymap;
}

const blockOpts = (): { join: boolean; stripBlank: boolean } => {
  const s = useSettings.getState().settings;
  return { join: s.softcodeJoin, stripBlank: s.stripBlankLines };
};

/** What survives a tab switch or restart: the editor flag and any multi-line / editor text. */
const draftOf = (editor: boolean, text: string): InputDraft =>
  editor || text.includes('\n') ? { editor, text } : { editor: false, text: '' };

interface UnbalancedConfirm {
  issues: BalanceIssue[];
  /** Offset in the editor text of the checked code (0 for the whole buffer). */
  at: number;
  go(): void;
}

/** "N bracket problems on lines ...": Send anyway / Fix first. */
function UnbalancedDialog({
  confirm,
  text,
  onSend,
  onFix,
}: {
  confirm: UnbalancedConfirm;
  text: string;
  onSend(): void;
  onFix(): void;
}) {
  const base = lineCol(text, confirm.at).line - 1;
  const lines = [...new Set(confirm.issues.map((i) => i.line + base))];
  const n = confirm.issues.length;
  return (
    <Dialog
      title="Unbalanced brackets"
      onClose={onFix}
      footer={
        <>
          <button type="button" onClick={onSend}>
            Send anyway
          </button>
          <button type="button" className="primary" onClick={onFix} data-autofocus>
            Fix first
          </button>
        </>
      }
    >
      <div className="cw-confirm" role="alert">
        <p>
          {n} bracket {n === 1 ? 'problem' : 'problems'} on {lines.length === 1 ? 'line' : 'lines'}{' '}
          {lines.slice(0, 12).join(', ')}
          {lines.length > 12 ? ', ...' : ''}.
        </p>
        <ul className="cw-list">
          {confirm.issues.slice(0, 5).map((i, k) => (
            <li key={k}>
              Line {i.line + base}: {i.message}
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

export function InputLine({
  sessionId,
  remoteEcho,
  disabled,
  disabledReason,
  keymap = DEFAULT_KEYMAP,
}: InputLineProps) {
  const engine = useUi((s) => s.engine);
  const settings = useSettings((s) => s.settings);
  const session = useSessions((s) => s.sessions[sessionId]);
  // the game's prompt (an unterminated line), shown before what you type as TinyFugue does
  const gamePrompt = useSessions((s) => s.prompts[sessionId] ?? '');
  const key = session ? worldKey(session) : sessionId;
  const worlds = useUi((s) => s.worlds);
  const world = session?.worldId ? worlds.find((w) => w.id === session.worldId) : undefined;
  const flags = emojiFlags(settings, world, session);
  // this input bar is the one in front (the talk key belongs to it)
  const fg = useSessions((s) => s.fg);
  const anyTabs = useSessions((s) => s.order.length > 0);
  const consoleOpen = useUi((s) => s.consoleOpen);
  const view = useUi((s) => s.view);
  const dialogOpen = useUi((s) => s.dialog !== null);
  const showingConsole = consoleOpen || !anyTabs || !fg;
  const inFront = sessionId === CONSOLE_ID ? showingConsole : !showingConsole && fg === sessionId;
  const speechOn = useSpeech((s) => !!s.info?.available);
  const listening = useSpeech((s) => listeningFor(s, sessionId));
  const partial = useSpeech((s) => s.partial[sessionId] ?? '');

  const [st, setSt] = useState<EditState>(() => initialEdit());
  // a phone or a tablet held upright (web only): the plain input alone, which grows with what is
  // typed. The multi-line editor the player had is kept for a window with room.
  const compact = useShape(isWebApp()) !== 'wide';
  const [wantsEditor, setEditor] = useState(false);
  const editor = wantsEditor && !compact;
  // the game's widgets, where their show/hide button belongs beside the input
  const gp = useGplus((s) => s.by[sessionId]?.model);
  const hasWidgets = compact && !!gp && gp.presentation !== 'text' && !!gp.widgets?.some((w) => !w.window);
  const widgetsHidden = useGplus((s) => !!s.hidden[sessionId]);
  const [prefs, setPrefs] = useState<EditorPrefs>(() => loadEditorPrefs());
  const [progress, setProgress] = useState<BlockProgress | null>(null);
  const [winH, setWinH] = useState(() => window.innerHeight);
  const [problems, setProblems] = useState(0);
  const [confirm, setConfirm] = useState<UnbalancedConfirm | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const popId = `emoji-pop-${useId().replace(/:/g, '')}`;
  const edRef = useRef<CodeEditorHandle>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const selRef = useRef<[number, number] | null>(null);
  const blockRef = useRef<BlockSend | null>(null);
  const loadedKey = useRef('');
  const [table, setTable] = useState<EmojiTable | null>(emojiTableNow);
  const [pop, setPop] = useState<{ start: number; index: number } | null>(null);
  const [picker, setPicker] = useState(false);
  const pickerBtn = useRef<HTMLSpanElement>(null);
  const undoRef = useRef<UndoRecord | null>(null);
  const pressRef = useRef<Press | null>(null);
  const latest = useRef({ editor, wantsEditor, compact, text: st.text });
  // is what the line holds the player's own (lib/provenance.ts)?
  const own = useRef(new LineProvenance());

  useEffect(() => {
    latest.current = { editor, wantsEditor, compact, text: st.text };
  });

  // Switching sessions: park the outgoing draft, load the world's draft, seed recall from the persistent history.
  useEffect(() => {
    const d = loadDraft(key);
    loadedKey.current = key;
    own.current.taint(); // a kept draft may hold what a script wrote
    setEditor(d.editor);
    setSt(initialEdit(d.text));
    if (engine) void seedHistory(engine, sessionId);
    return () => {
      const l = latest.current;
      saveDraft(key, draftOf(l.wantsEditor, l.text));
    };
  }, [sessionId, key, engine]);

  // Scripts read the input box (wpmu.input.get, Mudlet's getCmdLine): the engine keeps what it
  // holds. Nothing typed at a password prompt is reported.
  useEffect(() => {
    if (!engine || sessionId === CONSOLE_ID || editor) return;
    void engine.inputText(sessionId, remoteEcho ? '' : st.text).catch(() => undefined);
  }, [engine, sessionId, editor, remoteEcho, st.text]);

  // A script set the text (wpmu.input.set, Mudlet's printCmdLine and friends); select: all of it.
  useEffect(() => {
    if (!engine) return;
    return engine.on('input-set', (p) => {
      if (p.session !== sessionId || editor) return;
      own.current.taint();
      setSt(initialEdit(p.text));
      if (p.select) selRef.current = [0, p.text.length];
    });
  }, [engine, sessionId, editor]);

  // Keep the draft on disk (debounced) while editing.
  useEffect(() => {
    const t = setTimeout(() => {
      if (loadedKey.current === key) saveDraft(key, draftOf(wantsEditor, st.text));
    }, 250);
    return () => clearTimeout(t);
  }, [key, wantsEditor, st.text]);

  // Not by itself on a touch screen: focus opens the keyboard over the page, before anybody asked to type.
  useEffect(() => {
    if (!remoteEcho && !window.matchMedia?.('(pointer: coarse)').matches) (editor ? edRef.current : ref.current)?.focus();
  }, [sessionId, editor, remoteEcho]);

  // A world in Mudlet mode: the keys its key bindings take (the "mudletkeys" event keeps them current).
  const mudlet = !!session?.mudlet;
  useEffect(() => {
    if (!mudlet || !engine) return;
    let live = true;
    void engine
      .mudletKeyBindings(sessionId)
      .then((keys) => {
        if (live) setMudletBindings(sessionId, keys);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [sessionId, mudlet, engine]);

  useEffect(() => {
    const onResize = (): void => setWinH(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      blockRef.current?.cancel();
    };
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (selRef.current) {
      el.setSelectionRange(selRef.current[0], selRef.current[1]);
      selRef.current = null;
      return;
    }
    // follow programmatic cursor moves, but never collapse a selection the user is making
    const selecting = el.selectionStart !== el.selectionEnd && el.selectionStart === st.cursor;
    if (!selecting && el.selectionStart !== st.cursor && document.activeElement === el) {
      el.setSelectionRange(st.cursor, st.cursor);
    }
  }, [st.text, st.cursor]);

  // ---- emoji (docs/design/18 A3-A5)

  // the engine's table, fetched once per window when emoji are on here
  useEffect(() => {
    if (!flags.emoji || table || !engine) return;
    let live = true;
    void loadEmojiTable(() => engine.emojiTable())
      .then((t) => {
        if (live) setTable(t);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [flags.emoji, table, engine]);

  // the popup closes when the shortcode word at the cursor is gone (or emoji are off here)
  useEffect(() => {
    if (!pop) return;
    const w = flags.emoji ? shortcodeWord(st.text, st.cursor) : null;
    if (!w || w.start !== pop.start) setPop(null);
  }, [pop, st.text, st.cursor, flags.emoji]);
  useEffect(() => {
    if (!flags.emoji || remoteEcho || editor) setPicker(false);
  }, [flags.emoji, remoteEcho, editor]);
  // ^X e (the panel keys' built-in default, devtools/winnav.ts): open the picker
  useEffect(() => {
    const open = (): void => {
      if (flags.emoji && !remoteEcho && !editor && !compact) setPicker(true);
    };
    window.addEventListener('wpmu-emoji-pick', open);
    return () => window.removeEventListener('wpmu-emoji-pick', open);
  }, [flags.emoji, remoteEcho, editor, compact]);
  // another tab: nothing of the last one's popup, picker or undo carries over
  useEffect(() => {
    setPop(null);
    setPicker(false);
    undoRef.current = null;
  }, [sessionId]);

  const word = pop && flags.emoji ? shortcodeWord(st.text, st.cursor) : null;
  // the popup's list is ranked by the engine (emoji.Suggest: an exact shortcode, then recent emoji,
  // then common ones), so wpmu and the client rank alike; the local table answers until it arrives
  const wordCode = word && table && word.start === pop?.start ? word.code : '';
  const [ranked, setRanked] = useState<{ code: string; list: EmojiMatch[] } | null>(null);
  useEffect(() => {
    if (!wordCode || !engine || !table) return;
    let live = true;
    void engine
      .emojiSuggest(wordCode, loadRecent(), POPUP_MAX)
      .then((r) => {
        if (!live) return;
        const list = r
          .map((x) => ({ entry: table.entryOf(x.char), code: x.code }))
          .filter((m): m is EmojiMatch => !!m.entry);
        setRanked({ code: wordCode, list });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [wordCode, engine, table]);
  const matches =
    !wordCode || !table ? [] : ranked?.code === wordCode ? ranked.list : table.complete(wordCode, POPUP_MAX);
  const popIndex = pop ? Math.min(pop.index, Math.max(0, matches.length - 1)) : 0;

  /** Put the popup's choice in place of ':abc'. */
  const acceptPopup = (i: number): void => {
    const m = matches[i];
    if (!m || !word) return;
    const em = tonedEmoji(m.entry);
    const cur = st.cursor;
    own.current.taint();
    setSt((s) => ({
      ...s,
      text: s.text.slice(0, word.start) + em + s.text.slice(cur),
      cursor: word.start + em.length,
      nav: NO_NAV,
    }));
    setPop(null);
    undoRef.current = null;
  };

  /** Insert text at the textarea's cursor (replacing a selection); never sent. */
  const insertAtCursor = (ins: string, focus: boolean): void => {
    own.current.taint();
    const el = ref.current;
    const a = Math.min(el?.selectionStart ?? st.cursor, st.text.length);
    const b = Math.min(Math.max(el?.selectionEnd ?? a, a), st.text.length);
    setSt((s) => ({
      ...s,
      text: s.text.slice(0, a) + ins + s.text.slice(b),
      cursor: a + ins.length,
      nav: NO_NAV,
    }));
    selRef.current = [a + ins.length, a + ins.length];
    if (focus) setTimeout(() => ref.current?.focus(), 0);
  };

  // ---- speech to text (docs/design/18 B7): the mic button and the talk key share press and release

  const pressStart = useCallback((): void => {
    if (pressRef.current) return;
    const p: Press = { timer: null, ptt: false, wasOn: listeningFor(useSpeech.getState(), sessionId) };
    if (!p.wasOn)
      p.timer = setTimeout(() => {
        p.timer = null;
        p.ptt = true;
        speechAction(engine, sessionId, 'ptt');
      }, HOLD_MS);
    pressRef.current = p;
  }, [engine, sessionId]);

  const pressEnd = useCallback((): void => {
    const p = pressRef.current;
    pressRef.current = null;
    if (!p) return;
    if (p.timer) clearTimeout(p.timer);
    if (p.wasOn || p.ptt) speechAction(engine, sessionId, 'off');
    else speechAction(engine, sessionId, 'on'); // a tap: continuous capture
  }, [engine, sessionId]);

  // the talk key: only for the input bar in front, and never over a TF or Mudlet binding of that key
  const talkKey = settings.speechKey || 'F8';
  const mudletMode = !!session?.mudlet;
  const hotkeyOn = speechOn && inFront && !remoteEcho && !disabled && view === 'terminal' && !dialogOpen;
  useEffect(() => {
    if (!hotkeyOn) return;
    let held = '';
    const claimed = (ev: globalThis.KeyboardEvent): boolean => {
      const seq = hasTfBindings() ? tfKeySeq(ev) : null;
      if (seq && isTfBound(seq)) return true;
      const k = mudletMode ? qtKeyAny(ev) : null;
      return !!k && isMudletBound(sessionId, k);
    };
    const onDown = (ev: globalThis.KeyboardEvent): void => {
      if (ev.isComposing || keyName(ev) !== talkKey || claimed(ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.repeat || held) return;
      held = ev.key;
      pressStart();
    };
    const onUp = (ev: globalThis.KeyboardEvent): void => {
      if (!held || ev.key !== held) return;
      ev.preventDefault();
      ev.stopPropagation();
      held = '';
      pressEnd();
    };
    const onBlur = (): void => {
      if (!held) return;
      held = '';
      pressEnd();
    };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('blur', onBlur);
      if (held) pressEnd();
    };
  }, [hotkeyOn, talkKey, mudletMode, sessionId, pressStart, pressEnd]);

  // ---- sending

  const sendOne = useCallback(
    (sid: string, l: string, byPlayer = false): void => {
      // /help is a UI feature: open the help browser instead of sending it.
      const help = parseHelpCommand(l);
      // `/help copyright` is tf-lib's own notice: the engine prints it with the library's attribution
      if (help !== null && help.toLowerCase() !== 'copyright') {
        openHelp(help);
        return;
      }
      // /upload is a UI feature too: the picker / upload dialog, never sent to the game itself.
      const up = parseUploadCommand(l);
      if (up !== null) {
        void beginUpload(engine, sid, up);
        return;
      }
      // /speech is the microphone of this input bar (docs/design/18 B7): never sent.
      const sp = parseSpeechCommand(l);
      if (sp !== null) {
        if (sp === '') useUi.getState().toast('info', speechStatusText());
        else if (sp === 'bad') useUi.getState().toast('info', 'Usage: /speech [on | off | toggle | cancel]');
        else speechAction(engine, sid, sp);
        return;
      }
      if (!engine) return;
      void (byPlayer ? engine.inputTyped(sid, l) : engine.input(sid, l)).catch((e: unknown) =>
        useUi.getState().toast('error', String(e)),
      );
    },
    [engine],
  );

  const run = useCallback(
    (lines: string[], byPlayer = false): void => {
      if (lines.length === 0) return;
      const sid = sessionId;
      const delay = useSettings.getState().settings.sendLineDelayMs;
      if (delay > 0 && lines.length > 1) {
        setProgress({ sent: 0, total: lines.length });
        const b = sendBlock(lines, delay, (l) => sendOne(sid, l, byPlayer), setProgress);
        blockRef.current = b;
        void b.done.then((r) => {
          setProgress(null);
          if (blockRef.current === b) blockRef.current = null;
          if (r.cancelled && r.sent < r.total)
            useUi
              .getState()
              .toast('info', `Block cancelled: ${r.total - r.sent} of ${r.total} lines not sent`);
        });
      } else {
        sendBlock(lines, 0, (l) => sendOne(sid, l, byPlayer));
      }
    },
    [sessionId, sendOne],
  );

  const record = (text: string): void => recordHistory(engine, sessionId, text.replace(/\s+$/, ''));

  const submit = (text: string): void => {
    const byPlayer = own.current.isMine(text);
    own.current.submitted(text, byPlayer);
    if (parseUploadCommand(text) === null) record(text); // an upload is recorded by its dialog, as `/upload <file name>`
    const phone = document.documentElement.dataset.wpmuForm === 'phone';
    const sent = phone ? withMode(text, modeOf(sessionId), prefixesOf(session?.name ?? '')) : text;
    for (const l of sent.split('\n')) sendOne(sessionId, l, byPlayer);
  };

  /** Check the code for bracket problems first (setting warnUnbalanced); `go` runs when it is fine or confirmed. */
  const guarded = (code: string, at: number, go: () => void): void => {
    if (!useSettings.getState().settings.warnUnbalanced) return go();
    const issues = checkBalance(code, { mode: 'code' });
    if (issues.length === 0) return go();
    setConfirm({ issues, at, go });
  };

  const sendBuffer = (): void => {
    if (blockRef.current) return;
    const text = edRef.current?.getValue() ?? st.text;
    const lines = prepareBlock(text, blockOpts());
    if (lines.length === 0) return;
    guarded(text, 0, () => {
      record(text);
      setSt((s) => ({ ...initialEdit(), kill: s.kill }));
      run(lines);
    });
  };

  const sendChunk = (): void => {
    const h = edRef.current;
    if (!h || blockRef.current) return;
    const text = h.getValue();
    const cur = h.getCursor().offset;
    const sel = h.getSelection();
    const chunk = sel !== '' ? sel : currentChunk(text, cur, cur, blockOpts().join);
    const lines = prepareBlock(chunk, blockOpts());
    if (lines.length === 0) return;
    const at = Math.max(0, text.indexOf(chunk)); // where the chunk starts, to number problems by editor line
    guarded(chunk, at, () => {
      record(chunk);
      run(lines);
    });
  };

  // Hooks for events registered once: always call the newest closures.
  const api = useRef({ run, record, toggle: (): void => undefined, load: (_t: string): void => undefined });
  useEffect(() => {
    api.current = {
      run,
      record,
      toggle: () => {
        if (!remoteEcho && !disabled && !latest.current.compact) setEditor((e) => !e);
      },
      load: (text) => {
        if (!wasEntered(text)) own.current.taint();
        else own.current.edit('', text);
        if (text.includes('\n') && !latest.current.compact) setEditor(true);
        setSt((s) => ({ ...initialEdit(text), kill: s.kill }));
        setTimeout(() => (latest.current.editor ? edRef.current : ref.current)?.focus(), 0);
      },
    };
  });

  useEffect(() => {
    const onToggle = (): void => api.current.toggle();
    const onUse = (ev: Event): void => {
      const d = (ev as CustomEvent<HistoryUseDetail>).detail;
      if (!d || d.handled || d.sessionId !== sessionId || remoteEcho || disabled) return;
      d.handled = true;
      if (d.send) {
        api.current.record(d.text);
        api.current.run(
          d.text.includes('\n') ? prepareBlock(d.text, blockOpts()) : [d.text],
          wasEntered(d.text),
        );
      } else api.current.load(d.text);
    };
    // "Insert into input" from the help browser: put text at the cursor, never send it.
    const onInsert = (ev: Event): void => {
      const d = (ev as CustomEvent<InsertDetail>).detail;
      if (remoteEcho || disabled || !d || d.handled) return;
      d.handled = true;
      own.current.taint();
      if (latest.current.editor && edRef.current) {
        edRef.current.insertAtCursor(d.text);
        return;
      }
      const at = ref.current?.selectionStart ?? null;
      setSt((s) => {
        const c = Math.min(at ?? s.cursor, s.text.length);
        return {
          ...s,
          text: s.text.slice(0, c) + d.text + s.text.slice(c),
          cursor: c + d.text.length,
          nav: NO_NAV,
        };
      });
    };
    // a phrase spoken into this input bar (speech to text, route "input"): at the cursor, never sent
    const speak = (text: string): void => {
      own.current.taint();
      if (latest.current.editor && edRef.current) {
        edRef.current.insertAtCursor(text);
        return;
      }
      const el = ref.current;
      const at = el && document.activeElement === el ? el.selectionStart : null;
      setSt((s) => {
        const c = Math.min(at ?? s.cursor, s.text.length);
        const ins = spaced(s.text, c, text);
        return {
          ...s,
          text: s.text.slice(0, c) + ins + s.text.slice(c),
          cursor: c + ins.length,
          nav: NO_NAV,
        };
      });
    };
    const onSpeech = (ev: Event): void => {
      const d = (ev as CustomEvent<SpeechInsertDetail>).detail;
      if (!d || d.handled || d.sessionId !== sessionId || remoteEcho || disabled) return;
      d.handled = true;
      speak(d.text);
    };
    if (!remoteEcho && !disabled) {
      const waiting = takePending(sessionId);
      if (waiting) speak(waiting);
    }
    window.addEventListener(TOGGLE_EDITOR_EVENT, onToggle);
    window.addEventListener(HISTORY_USE_EVENT, onUse);
    window.addEventListener(INSERT_EVENT, onInsert);
    window.addEventListener(SPEECH_INSERT_EVENT, onSpeech);
    return () => {
      window.removeEventListener(TOGGLE_EDITOR_EVENT, onToggle);
      window.removeEventListener(HISTORY_USE_EVENT, onUse);
      window.removeEventListener(INSERT_EVENT, onInsert);
      window.removeEventListener(SPEECH_INSERT_EVENT, onSpeech);
    };
  }, [sessionId, remoteEcho, disabled]);

  // ---- size

  const fontSize = settings.fontSize;
  const lh = lineHeightPx(fontSize);
  const { min, max } = heightBounds(winH, fontSize);
  // each world keeps the size the player gave its input
  const stored = storedHeight(settings, key, editor);
  const fixed = editor
    ? clampInputHeight(stored || DEFAULT_EDITOR_H, winH, fontSize)
    : stored > 0
      ? clampInputHeight(stored, winH, fontSize)
      : 0;
  const rows = Math.max(MIN_LINES, Math.min(MAX_LINES, st.text.split('\n').length));
  const shown = fixed || min + (rows - 1) * lh;

  // compact: there is no editor to open, so the automatic input also grows with wrapped text
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.minHeight = '';
    if (!compact || fixed || el.scrollHeight <= el.clientHeight) return;
    const full = el.scrollHeight + el.offsetHeight - el.clientHeight;
    el.style.minHeight = `${Math.min(full, max, min + (MAX_LINES - 1) * lh)}px`;
  }, [compact, fixed, st.text, winH, fontSize, min, max, lh, remoteEcho]);

  const setHeight = (px: number, commit: boolean): void => {
    const next = withHeight(useSettings.getState().settings, key, editor, px);
    useSettings.getState().set(next);
    if (commit)
      void engine?.saveSettings(next).catch((e: unknown) => useUi.getState().toast('error', String(e)));
  };

  // ---- keys

  /**
   * Conversions of keys typed in the input bar: the closing colon of a shortcode, the space or Tab
   * after an emoticon, and taking either back. True when the key was used.
   */
  const emojiKey = (
    e: KeyboardEvent<HTMLTextAreaElement>,
    name: string,
    el: HTMLTextAreaElement,
  ): boolean => {
    const cur = el.selectionStart ?? st.cursor;
    const collapsed = el.selectionStart === el.selectionEnd;
    const u = undoRef.current;
    if (u && !MODIFIER_KEYS.has(e.key)) {
      undoRef.current = null;
      const undo = name === 'C-z' || name === 'D-z' || (u.kind === 'emoticon' && name === 'Backspace');
      if (undo && collapsed && st.text === u.after && cur === u.afterCursor) {
        e.preventDefault();
        own.current.taint();
        setSt((s) => ({ ...s, text: u.before, cursor: u.beforeCursor, nav: NO_NAV }));
        return true;
      }
    }
    if (!collapsed || e.ctrlKey || e.metaKey || e.altKey) return false;
    const text = st.text;
    if (e.key === ':' && flags.emoji && table) {
      const r = closingShortcode(text, cur);
      const entry = r ? table.lookup(r.code) : undefined;
      if (!r || !entry) return false;
      e.preventDefault();
      own.current.taint();
      const em = tonedEmoji(entry);
      const after = text.slice(0, r.start) + em + text.slice(cur);
      const afterCursor = r.start + em.length;
      undoRef.current = {
        kind: 'colon',
        after,
        afterCursor,
        before: text.slice(0, cur) + ':' + text.slice(cur),
        beforeCursor: cur + 1,
      };
      setPop(null);
      setSt((s) => ({ ...s, text: after, cursor: afterCursor, nav: NO_NAV }));
      return true;
    }
    if ((e.key === ' ' || e.key === 'Tab') && !e.shiftKey && flags.emojiType) {
      const m = emoticonAt(text, cur);
      if (!m) return false;
      e.preventDefault();
      own.current.taint();
      const ws = e.key === 'Tab' ? '\t' : ' ';
      const after = text.slice(0, m.start) + m.emoji + ws + text.slice(cur);
      const afterCursor = m.start + m.emoji.length + 1;
      undoRef.current = {
        kind: 'emoticon',
        after,
        afterCursor,
        before: text.slice(0, cur) + ws + text.slice(cur),
        beforeCursor: cur + 1,
      };
      setSt((s) => ({ ...s, text: after, cursor: afterCursor, nav: NO_NAV }));
      return true;
    }
    return false;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing || disabled) return;
    const name = keyName(e);
    const el = e.currentTarget;
    // the shortcode popup has the keys it uses before anything else
    if (matches.length > 0 && pop) {
      if (name === 'Down' || name === 'Up') {
        e.preventDefault();
        const n = matches.length;
        setPop({ ...pop, index: (popIndex + (name === 'Down' ? 1 : n - 1)) % n });
        return;
      }
      if (name === 'Tab' || name === 'Enter') {
        e.preventDefault();
        acceptPopup(popIndex);
        return;
      }
      if (name === 'Escape') {
        e.preventDefault();
        setPop(null);
        return;
      }
    }
    // a world in Mudlet mode: function keys, the keypad and Alt+letter go to its key bindings first
    const qk = session?.mudlet && engine ? qtKeyOf(e.nativeEvent) : null;
    if (qk && engine && mudletTakes(qk, e.nativeEvent)) {
      e.preventDefault();
      e.stopPropagation();
      const at = el.selectionStart ?? st.cursor;
      void engine
        .mudletKey(sessionId, qk.code, qk.mods)
        .then((took) => {
          // no binding took it: a keypad digit is typed as usual
          if (!took && qk.text)
            setSt((s) => {
              const c = Math.min(at, s.text.length);
              own.current.edit(s.text, s.text.slice(0, c) + qk.text + s.text.slice(c));
              return {
                ...s,
                text: s.text.slice(0, c) + qk.text + s.text.slice(c),
                cursor: c + qk.text.length,
                nav: NO_NAV,
              };
            });
        })
        .catch(() => undefined);
      return;
    }
    // any other key a Mudlet binding of the world takes goes to it before the input line's handling
    const bk = !qk && session?.mudlet && engine ? qtKeyAny(e.nativeEvent) : null;
    if (bk && engine && isMudletBound(sessionId, bk)) {
      e.preventDefault();
      e.stopPropagation();
      void engine.mudletKey(sessionId, bk.code, bk.mods).catch(() => undefined);
      return;
    }
    // keys a TinyFugue script bound (/bind, /def -b) run its macro, which may edit this very line
    const seq = hasTfBindings() ? tfKeySeq(e.nativeEvent) : null;
    if (seq && isTfBound(seq) && engine) {
      e.preventDefault();
      const text = st.text;
      const at = byteOffset(text, el.selectionStart ?? st.cursor);
      const wasMine = own.current.isMine(text);
      void engine
        .tfKey(sessionId, seq, text, at)
        .then((r) => {
          if (r.handled) own.current.bound(seq, wasMine, text, r.text);
          if (r.handled)
            setSt((s) => ({ ...s, text: r.text, cursor: indexOfByte(r.text, r.cursor), nav: NO_NAV }));
        })
        .catch((err: unknown) => useUi.getState().toast('error', String(err)));
      return;
    }
    // Alt+Shift+Up and Down raise and lower the input line a line at a time
    if (name === 'M-S-Up' || name === 'M-S-Down') {
      e.preventDefault();
      const from = fixed || el.offsetHeight || shown;
      setHeight(clampInputHeight(from + (name === 'M-S-Up' ? lh : -lh), winH, fontSize), true);
      return;
    }
    if (emojiKey(e, name, el)) return;
    if (NATIVE_DELETE.has(name) && el.selectionStart !== el.selectionEnd) return;
    const res = handleKey(
      { ...st, cursor: el.selectionStart ?? st.cursor },
      name,
      getHistory(sessionId),
      keymap,
    );
    if (!res) return;
    e.preventDefault();
    const cmd = keymap[name];
    if (res.submit !== undefined) {
      // an editor draft shown in the small window's plain input is still sent as the editor sends it
      if (compact && wantsEditor && res.submit.includes('\n')) {
        sendBuffer();
        return;
      }
      setSt(res.state);
      submit(res.submit);
      return;
    }
    if (res.state.text !== st.text) {
      if (cmd === 'up' || cmd === 'down' || cmd === 'history-prev' || cmd === 'history-next')
        own.current.recall(st.text, res.state.text);
      else if (cmd === 'yank') own.current.taint(); // the kill ring may hold what a script wrote
      else own.current.edit(st.text, res.state.text);
    }
    setSt(res.state);
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const text = e.clipboardData.getData('text');
    if (!/[\r\n]/.test(text)) return;
    e.preventDefault();
    const { lines, state } = pasteToLines(
      { ...st, cursor: e.currentTarget.selectionStart ?? st.cursor },
      text,
    );
    setSt(state);
    const byPlayer = own.current.isMine(st.text);
    for (const l of lines) recordHistory(engine, sessionId, l);
    for (const l of lines) {
      own.current.submitted(l, byPlayer);
      sendOne(sessionId, l, byPlayer);
    }
  };

  const common = {
    ref,
    value: st.text,
    disabled,
    spellCheck: false,
    autoComplete: 'off',
    autoCapitalize: 'off',
    autoCorrect: 'off',
  } as const;

  const openHistory = (): void => useUi.getState().openDialog('history');
  // Escape gives the focus back to this input; a click elsewhere leaves it where it went
  const closePicker = useCallback((refocus: boolean): void => {
    setPicker(false);
    if (refocus) setTimeout(() => ref.current?.focus(), 0);
  }, []);
  const setPref = (p: Partial<EditorPrefs>): void => {
    const next = { ...prefs, ...p };
    setPrefs(next);
    saveEditorPrefs(next);
  };

  const handle = (
    <ResizeHandle
      value={shown}
      measure={() => bodyRef.current?.offsetHeight || ref.current?.offsetHeight || shown}
      min={min}
      max={max}
      lineHeight={lh}
      onChange={setHeight}
      onReset={() => setHeight(editor ? DEFAULT_EDITOR_H : 0, true)}
      touch={compact}
    />
  );

  if (remoteEcho) {
    return (
      <DockHome>
      <div className="inputdock">
        {compact && <LoginCard session={sessionId} />}
        <PasswordInput
          disabled={disabled}
          keymap={keymap}
          onSubmit={(t) => {
            if (engine)
              void engine
                .inputTyped(sessionId, t)
                .catch((e: unknown) => useUi.getState().toast('error', String(e)));
          }}
        />
      </div>
      </DockHome>
    );
  }

  const unbalanced = confirm && (
    <UnbalancedDialog
      confirm={confirm}
      text={st.text}
      onSend={() => {
        const go = confirm.go;
        setConfirm(null);
        go();
      }}
      onFix={() => {
        const i = confirm.issues[0];
        setConfirm(null);
        setTimeout(() => edRef.current?.goTo(confirm.at + i.index), 0);
      }}
    />
  );

  if (editor) {
    return (
      <DockHome>
      <div className="inputdock">
        {handle}
        <div className="inputline editor">
          <EditorPane
            editorRef={edRef}
            bodyRef={bodyRef}
            text={st.text}
            cursor={st.cursor}
            height={fixed}
            wrap={prefs.wrap}
            lineNumbers={prefs.lineNumbers}
            disabled={disabled}
            progress={progress}
            problems={problems}
            onText={(text) => setSt((s) => (s.text === text ? s : { ...s, text, nav: NO_NAV }))}
            onCursor={(c: CursorInfo) =>
              setSt((s) => (s.cursor === c.offset ? s : { ...s, cursor: c.offset }))
            }
            onIssues={(i: BalanceIssue[]) => setProblems(i.length)}
            onSend={sendBuffer}
            onSendChunk={sendChunk}
            onClear={() => {
              setSt((s) => ({ ...initialEdit(), kill: s.kill }));
              edRef.current?.focus();
            }}
            onCancel={() => blockRef.current?.cancel()}
            onWrap={(wrap) => setPref({ wrap })}
            onLineNumbers={(lineNumbers) => setPref({ lineNumbers })}
            onExit={() => setEditor(false)}
            onHistory={openHistory}
          />
          {unbalanced}
        </div>
      </div>
      </DockHome>
    );
  }

  return (
    <DockHome>
    <div className={compact ? 'inputdock compact' : 'inputdock'}>
      {handle}
      {compact && <LoginCard session={sessionId} />}
      <div className="inputline">
        {gamePrompt ? (
          <span className="game-prompt" data-testid="game-prompt" title={gamePrompt}>
            {gamePrompt}
          </span>
        ) : (
          <span className="prompt-mark" aria-hidden="true">
            {'›'}
          </span>
        )}
        <textarea
          {...common}
          aria-label="Command input"
          aria-autocomplete={flags.emoji ? 'list' : undefined}
          aria-controls={matches.length > 0 ? popId : undefined}
          aria-activedescendant={matches.length > 0 ? `${popId}-${popIndex}` : undefined}
          placeholder={disabled ? disabledReason : partial && !st.text ? partial : undefined}
          rows={rows}
          style={fixed ? { height: fixed } : undefined}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onSelect={(e) => {
            const c = e.currentTarget.selectionStart;
            setSt((s) => (s.cursor === c ? s : { ...s, cursor: c }));
          }}
          onChange={(e) => {
            const v = e.target.value;
            const c = e.target.selectionStart;
            if (v !== st.text) own.current.edit(st.text, v);
            setSt(v === st.text ? { ...st, cursor: c } : { ...st, text: v, cursor: c, nav: NO_NAV });
            // one character typed (not a paste): the shortcode popup may open
            const w = flags.emoji && v.length === st.text.length + 1 ? shortcodeWord(v, c) : null;
            setPop(w ? { start: w.start, index: 0 } : null);
          }}
        />
        {partial && st.text && (
          <span className="speech-ghost" aria-live="polite" title="What you are saying">
            {partial}
          </span>
        )}
        <span className="ibtns">
          {(speechOn || (flags.setting && !compact) || hasWidgets) && (
            <span className="ibtns-row">
              {speechOn && (
                <>
                  <button
                    type="button"
                    className={`micbtn${listening ? ' on' : ''}`}
                    aria-pressed={listening}
                    aria-label={listening ? 'Stop listening' : 'Speak a command'}
                    title={`Click to talk, click again to stop; hold to talk only while held (${talkKey})`}
                    onPointerDown={(e) => {
                      if (e.button > 0) return; // the main button (or a touch)
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                      pressStart();
                    }}
                    onPointerUp={() => pressEnd()}
                    onPointerCancel={() => pressEnd()}
                    onClick={(e) => {
                      if (e.detail === 0) speechAction(engine, sessionId, 'toggle'); // Enter or Space on the button
                    }}
                  >
                    <MicIcon />
                  </button>
                  {listening && (
                    <span className="listening" role="status">
                      Listening
                    </span>
                  )}
                </>
              )}
              {hasWidgets && (
                <button
                  type="button"
                  className="widgetsbtn"
                  aria-label={widgetsHidden ? 'Show widgets' : 'Hide widgets'}
                  aria-pressed={!widgetsHidden}
                  title={widgetsHidden ? 'Show widgets' : 'Hide widgets'}
                  onClick={() => useGplus.getState().toggleHidden(sessionId)}
                >
                  <WidgetsIcon />
                </button>
              )}
              {flags.setting && !compact && (
                <span ref={pickerBtn} className="emoji-anchor">
                  <button
                    type="button"
                    className="emojibtn"
                    aria-label="Emoji"
                    aria-haspopup="dialog"
                    aria-expanded={picker}
                    disabled={!flags.utf8}
                    title={
                      flags.utf8
                        ? 'Emoji'
                        : `This world's text is not UTF-8 (${flags.charset}): emoji would arrive as ?`
                    }
                    onClick={() => setPicker((p) => !p)}
                  >
                    <SmileyIcon />
                  </button>
                </span>
              )}
            </span>
          )}
          {progress && (
            <button type="button" onClick={() => blockRef.current?.cancel()} aria-label="Cancel block">
              Cancel {progress.sent}/{progress.total}
            </button>
          )}
          <button
            type="button"
            onClick={openHistory}
            title="Command history (Ctrl+R)"
            aria-label="Open history"
          >
            History
          </button>
          {!compact && (
            <button
              type="button"
              onClick={() => setEditor(true)}
              aria-pressed={false}
              title={`Multi-line mode for big pieces of code (${modLabel()}+Shift+E)`}
              aria-label="Multi-line mode"
            >
              Multi-line
            </button>
          )}
        </span>
        {compact && <PhoneKeys input={ref as React.RefObject<HTMLTextAreaElement>} text={st.text} disabled={!!disabled} session={sessionId} world={session?.name ?? ''} onHistory={openHistory} />}
      </div>
      {matches.length > 0 && (
        <ul className="emoji-pop" id={popId} role="listbox" aria-label="Emoji shortcodes">
          {matches.map((m, i) => (
            <li
              key={m.entry.index}
              id={`${popId}-${i}`}
              role="option"
              aria-selected={i === popIndex}
              className={i === popIndex ? 'on' : undefined}
              onMouseDown={(e) => {
                e.preventDefault(); // the focus stays in the input
                acceptPopup(i);
              }}
            >
              <span className="ep-emoji">{tonedEmoji(m.entry)}</span>
              <code>:{m.code}:</code>
            </li>
          ))}
        </ul>
      )}
      {unbalanced}
      {picker && flags.emoji && !compact && (
        <EmojiPicker
          table={table}
          exclude={pickerBtn}
          emojiType={flags.emojiType}
          onClose={closePicker}
          onPick={(em, keep) => {
            insertAtCursor(em, !keep);
            if (!keep) setPicker(false);
          }}
        />
      )}
    </div>
    </DockHome>
  );
}
