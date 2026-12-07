import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import type { WidgetProps } from '../NodeView';
import { containerStyle, dirOf } from '../layout';
import { DialogContext, useDebounced, useDialogValue, useSynced, type DialogValues } from '../hooks';
import { TONES } from '../theme';
import { isObj, list, num, text } from '../values';
import { MenuItems, menuKeys, mnemonic } from './menu';
import { diffLines, type DiffLine } from './diff';

const merge = (...s: CSSProperties[]): CSSProperties => Object.assign({}, ...s) as CSSProperties;

export function Menubar({ p, base, fire }: WidgetProps) {
  const menus = list(p.menus).filter(isObj);
  const [open, setOpen] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open === null) return undefined;
    const outside = (e: Event): void => {
      if (!ref.current?.contains(e.target as globalThis.Node)) setOpen(null);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [open]);
  return (
    <div
      {...base}
      ref={ref}
      role="menubar"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(null);
        else if (open !== null && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
          setOpen((open + (e.key === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length);
        else menuKeys(e);
      }}
    >
      {menus.map((m, i) => (
        <div key={i} className="mw-menubar-menu">
          <button
            type="button"
            role="menuitem"
            aria-label={text(m.label).replace('&', '')}
            aria-haspopup="menu"
            aria-expanded={open === i}
            onClick={() => setOpen(open === i ? null : i)}
          >
            {mnemonic(text(m.label))}
          </button>
          {open === i && (
            <div className="mw-dropdown" role="menu" aria-label={text(m.label).replace('&', '')}>
              <MenuItems
                items={list(m.items)}
                onPick={(cmd) => {
                  setOpen(null);
                  fire('command', cmd);
                }}
              />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function Statusbar({ p, base }: WidgetProps) {
  const segs = list(p.segments).map((s) => (isObj(s) ? s : { text: s }));
  const right = segs.findIndex((s) => s.align === 'right');
  return (
    <div {...base} role={base.role ?? 'status'}>
      {segs.map((s, i) => (
        <span
          key={text(s.id) || i}
          className="mw-status-seg"
          data-segment={text(s.id) || undefined}
          style={{ marginLeft: i === right ? 'auto' : undefined, color: TONES[String(s.tone)] }}
        >
          {text(s.text)}
        </span>
      ))}
    </div>
  );
}

/** A plain editor with line numbers and diagnostics. An application with a code editor of its own
 * draws this widget through host.renderWidget. */
export function Editor({ node, p, base, fire, listens }: WidgetProps) {
  const [value, setValue] = useSynced(text(p.value));
  const later = useDebounced(300);
  const gutter = useRef<HTMLPreElement>(null);
  const readonly = p.readonly === true || p.enabled === false;
  useDialogValue(node.id, 'value', value);
  const lines = value.split('\n').length;
  const where = (el: HTMLTextAreaElement) => {
    const before = el.value.slice(0, el.selectionStart).split('\n');
    return { line: before.length, col: before[before.length - 1].length + 1, offset: el.selectionStart };
  };
  const edit = (v: string): void => {
    setValue(v);
    later.call(() => fire('change', v));
  };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    const mod = e.ctrlKey || e.metaKey;
    const el = e.currentTarget;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      later.flush();
      fire('save', el.value);
    } else if (e.ctrlKey && e.key === ' ') {
      e.preventDefault();
      fire('complete', where(el));
    } else if (e.key === 'Tab' && !e.shiftKey && !mod && !readonly) {
      e.preventDefault();
      const at = el.selectionStart;
      edit(el.value.slice(0, at) + ' '.repeat(num(p.tabsize, 2)) + el.value.slice(el.selectionEnd));
    }
  };
  const completions = list(p.completions).map((c) => text(isObj(c) ? (c.label ?? c.text) : c));
  const diagnostics = list(p.diagnostics).filter(isObj);
  return (
    <div {...base} data-lang={text(p.lang) || undefined}>
      <div className="mw-editor-area">
        <pre ref={gutter} className="mw-gutter" aria-hidden="true">
          {Array.from({ length: lines }, (_, i) => i + 1).join('\n')}
        </pre>
        <textarea
          value={value}
          readOnly={readonly}
          wrap={p.wrap === true ? 'soft' : 'off'}
          spellCheck={false}
          placeholder={text(p.placeholder) || undefined}
          aria-label={base['aria-label'] ?? node.id}
          style={{ tabSize: num(p.tabsize, 2) }}
          onChange={(e) => edit(e.target.value)}
          onBlur={later.flush}
          onKeyDown={key}
          onSelect={listens('cursor') ? (e) => fire('cursor', where(e.currentTarget)) : undefined}
          onScroll={(e) => {
            if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
          }}
        />
      </div>
      {completions.length > 0 && (
        <div className="mw-completions" aria-label="Completions">
          {completions.slice(0, 50).map((c) => (
            <button key={c} type="button" disabled={readonly} onClick={() => edit(value + c)}>
              {c}
            </button>
          ))}
        </div>
      )}
      {diagnostics.length > 0 && (
        <ul className="mw-diagnostics">
          {diagnostics.map((d, i) => (
            <li key={i} className={`mw-severity-${text(d.severity).replace(/\W/g, '')}`}>
              {text(d.severity)}
              {d.from !== undefined ? ` at ${text(isObj(d.from) ? d.from.line : d.from)}` : ''}:{' '}
              {text(d.message)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const CLASS = { ' ': 'mw-same', '+': 'mw-added', '-': 'mw-removed' } as const;

export function Diff({ p, base }: WidgetProps) {
  const left = text(p.left);
  const right = text(p.right);
  const lines = useMemo(() => diffLines(left, right), [left, right]);
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  const mode = text(p.mode) || 'auto';
  useLayoutEffect(() => {
    const el = ref.current;
    if (mode !== 'auto' || !el || typeof ResizeObserver === 'undefined') return undefined;
    const o = new ResizeObserver(() => setWide(el.clientWidth >= 600));
    o.observe(el);
    return () => o.disconnect();
  }, [mode]);
  const side = mode === 'side' || (mode === 'auto' && wide);
  const column = (skip: '+' | '-', label: string) => (
    <pre aria-label={label}>
      {lines.map((l: DiffLine, i) => (
        <div key={i} className={l.op === skip ? 'mw-blank' : CLASS[l.op]}>
          {l.op === skip ? ' ' : l.text || ' '}
        </div>
      ))}
    </pre>
  );
  return (
    <div {...base} ref={ref} data-mode={side ? 'side' : 'unified'}>
      {side ? (
        <>
          {column('+', 'Before')}
          {column('-', 'After')}
        </>
      ) : (
        <pre>
          {lines.map((l, i) => (
            <div key={i} className={CLASS[l.op]}>
              {l.op}
              {l.text}
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

/** "Ctrl+S", "Alt+Shift+X", "F2": how a workspace's key map names keys. */
export function keyName(e: KeyboardEvent): string {
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${k}`;
}

export function Workspace({ node, p, base, fire, children }: WidgetProps) {
  const keymap = isObj(p.keymap) ? p.keymap : {};
  const dir = dirOf(node);
  const title = text(p.title);
  return (
    <div
      {...base}
      role="region"
      aria-label={base['aria-label'] ?? title}
      tabIndex={-1}
      style={merge(base.style, containerStyle(node, dir), { position: 'relative' })}
      onKeyDown={(e) => {
        const k = keyName(e);
        if (!(k in keymap)) return;
        e.preventDefault();
        e.stopPropagation();
        fire('key', k);
      }}
    >
      {children(dir)}
    </div>
  );
}

/** A modal over its workspace or window. "done" carries {button, values}: values.value is the
 * first field's, values.index the chosen row's, and each field is also there by its node id. */
export function Dialog({ p, base, node, fire, children }: WidgetProps) {
  const values = useRef(new Map<string, { key: string; value: unknown }>());
  const store = useMemo<DialogValues>(
    () => ({ set: (id, key, value) => values.current.set(`${id}\u0000${key}`, { key, value }) }),
    [],
  );
  const ref = useRef<HTMLDivElement>(null);
  const buttons = list(p.buttons).map(text);
  useEffect(() => {
    const el = ref.current;
    (
      el?.querySelector<HTMLElement>('input, select, textarea, [tabindex="0"]') ?? el?.querySelector('button')
    )?.focus();
  }, []);
  const done = (button: string): void => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of values.current) {
      if (!(v.key in out)) out[v.key] = v.value;
      out[k.split('\u0000')[0]] = v.value;
    }
    fire('done', { button, values: out });
  };
  const dir = dirOf(node);
  return (
    <div className="mw-dialog-back">
      <div
        {...base}
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={base['aria-label'] ?? text(p.title)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && buttons.includes('Cancel')) {
            e.stopPropagation();
            done('Cancel');
          } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && buttons[0]) {
            done(buttons[0]);
          }
        }}
      >
        {text(p.title) && <div className="mw-title">{text(p.title)}</div>}
        <DialogContext.Provider value={store}>
          <div style={containerStyle(node, dir)}>{children(dir)}</div>
        </DialogContext.Provider>
        {buttons.length > 0 && (
          <div className="mw-dialog-buttons">
            {buttons.map((b) => (
              <button key={b} type="button" className="mw-button" onClick={() => done(b)}>
                {b}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
