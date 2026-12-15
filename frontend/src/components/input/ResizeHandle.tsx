import { useRef } from 'react';
import type { KeyboardEvent, MouseEvent as ReactMouseEvent, TouchEvent } from 'react';

export interface ResizeHandleProps {
  /** Current height of the controlled area (px), for assistive technology and keyboard steps. */
  value: number;
  /** The area's real height right now (px): the starting point of a drag. */
  measure(): number;
  min: number;
  max: number;
  lineHeight: number;
  /** `commit` is false while dragging and true when the change is final (persist it). */
  onChange(px: number, commit: boolean): void;
  /** Double-click: back to the default height. */
  onReset(): void;
  /** Also follow a finger, and take a double tap for a double-click (compact windows). */
  touch?: boolean;
}

/** Drag handle on the top edge of the command window. Also a keyboard-operable separator. */
export function ResizeHandle({ value, measure, min, max, lineHeight, onChange, onReset, touch }: ResizeHandleProps) {
  const drag = useRef<{ y: number; h: number } | null>(null);
  const finger = useRef<{ y: number; h: number; to: number | null } | null>(null);
  const tapped = useRef(0);
  const clamp = (v: number): number => Math.min(max, Math.max(min, Math.round(v)));

  const onMouseDown = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = { y: e.clientY, h: measure() };
    drag.current = start;
    document.body.classList.add('resizing');
    const move = (m: MouseEvent): void => onChange(clamp(start.h + (start.y - m.clientY)), false);
    const up = (m: MouseEvent): void => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing');
      drag.current = null;
      onChange(clamp(start.h + (start.y - m.clientY)), true);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // touch events stay with the element the finger went down on, so no window listeners are needed
  const fingers = {
    onTouchStart: (e: TouchEvent<HTMLDivElement>): void => {
      finger.current = { y: e.touches[0]!.clientY, h: measure(), to: null };
    },
    onTouchMove: (e: TouchEvent<HTMLDivElement>): void => {
      const f = finger.current;
      if (!f) return;
      const to = clamp(f.h + (f.y - e.touches[0]!.clientY));
      // a tap that trembles is still a tap
      if (f.to === null && Math.abs(to - f.h) < 4) return;
      f.to = to;
      onChange(to, false);
    },
    onTouchEnd: (e: TouchEvent<HTMLDivElement>): void => {
      const f = finger.current;
      finger.current = null;
      if (!f) return;
      e.preventDefault(); // no mouse events made up from the tap: they would pin the height
      if (f.to !== null) return onChange(f.to, true);
      if (Date.now() - tapped.current < 400) onReset();
      tapped.current = Date.now();
    },
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step =
      e.key === 'ArrowUp'
        ? lineHeight
        : e.key === 'ArrowDown'
          ? -lineHeight
          : e.key === 'PageUp'
            ? lineHeight * 5
            : e.key === 'PageDown'
              ? -lineHeight * 5
              : 0;
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      onChange(e.key === 'Home' ? max : min, true);
      return;
    }
    if (!step) return;
    e.preventDefault();
    onChange(clamp(value + step), true);
  };

  return (
    <div
      className="resize-handle"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize command window"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      title="Drag to resize; double-click to reset"
      onMouseDown={onMouseDown}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
      {...(touch ? fingers : undefined)}
    />
  );
}
