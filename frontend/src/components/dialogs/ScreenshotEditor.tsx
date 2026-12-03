import { useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { cropImage, rectBetween, redactImage } from '../../lib/bugreport';
import type { Rect } from '../../lib/bugreport';

type Tool = 'redact' | 'crop';

interface Props {
  /** the screenshot as it stands, a PNG data URL */
  src: string;
  /** a new version of the screenshot (a crop or a redaction applied) */
  onChange(next: string): void;
  onUndo(): void;
  canUndo: boolean;
}

/**
 * The screenshot's preview with two tools: Redact paints the dragged rectangle solid black into the
 * pixels (what is under it is gone, not hidden), Crop keeps only the dragged rectangle. Each change
 * makes a new image; Undo goes back one.
 */
export function ScreenshotEditor({ src, onChange, onUndo, canUndo }: Props) {
  const [tool, setTool] = useState<Tool>('redact');
  const [drag, setDrag] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const imgRef = useRef<HTMLImageElement>(null);

  /** a mouse position in the image's own pixels */
  const toImage = (e: ReactMouseEvent): { x: number; y: number } | null => {
    const img = imgRef.current;
    if (!img) return null;
    const r = img.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    return {
      x: ((e.clientX - r.left) * img.naturalWidth) / r.width,
      y: ((e.clientY - r.top) * img.naturalHeight) / r.height,
    };
  };

  const finish = async (rect: Rect): Promise<void> => {
    if (rect.w < 4 || rect.h < 4) return; // a click, not a drag
    setBusy(true);
    setError('');
    try {
      onChange(tool === 'crop' ? await cropImage(src, rect) : await redactImage(src, rect));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const img = imgRef.current;
  const sel =
    drag && img
      ? rectBetween(drag.a, drag.b, img.naturalWidth, img.naturalHeight)
      : null;
  const pct = (v: number, of: number): string => `${(v / Math.max(of, 1)) * 100}%`;

  return (
    <div className="bug-shot-editor">
      <div className="bug-shot-tools" role="radiogroup" aria-label="Screenshot tool">
        <label>
          <input type="radio" name="bug-shot-tool" checked={tool === 'redact'} onChange={() => setTool('redact')} />{' '}
          Black out (drag over what must not be seen)
        </label>
        <label>
          <input type="radio" name="bug-shot-tool" checked={tool === 'crop'} onChange={() => setTool('crop')} /> Crop
          (drag over the part to keep)
        </label>
        <button type="button" onClick={onUndo} disabled={!canUndo || busy}>
          Undo
        </button>
        {error && (
          <span className="bug-error" role="alert">
            {error}
          </span>
        )}
      </div>
      <div
        className={`bug-shot-canvas${busy ? ' busy' : ''}`}
        onMouseDown={(e) => {
          if (busy || e.button !== 0) return;
          const p = toImage(e);
          if (p) setDrag({ a: p, b: p });
          e.preventDefault();
        }}
        onMouseMove={(e) => {
          if (!drag) return;
          const p = toImage(e);
          if (p) setDrag({ a: drag.a, b: p });
        }}
        onMouseUp={() => {
          if (sel) void finish(sel);
          setDrag(null);
        }}
        onMouseLeave={() => {
          if (sel) void finish(sel);
          setDrag(null);
        }}
      >
        <img ref={imgRef} src={src} alt="The screenshot that will be attached" draggable={false} />
        {sel && img && (
          <div
            className={`bug-shot-sel ${tool}`}
            style={{
              left: pct(sel.x, img.naturalWidth),
              top: pct(sel.y, img.naturalHeight),
              width: pct(sel.w, img.naturalWidth),
              height: pct(sel.h, img.naturalHeight),
            }}
          />
        )}
      </div>
    </div>
  );
}
