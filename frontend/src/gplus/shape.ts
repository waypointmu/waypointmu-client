// How much of a game's screens a window has room for. The web client only: the desktop window
// keeps its layout at any size.
import { useEffect, useState } from 'react';

/** wide: as the package designs it. tablet: the text above a widget panel. phone: the text alone,
 * one widget at a time on a sheet. */
export type Shape = 'wide' | 'tablet' | 'phone';

export function shapeOf(width: number, height: number): Shape {
  if (width < 700 || height < 500) return 'phone';
  // a whole screen needs a landscape window of some size
  if (width > height && width >= 1000 && height >= 600) return 'wide';
  return 'tablet';
}

/** How many widgets a compact window shows at once. */
export function widgetsAtOnce(shape: 'tablet' | 'phone', width: number): number {
  if (shape === 'phone') return 1;
  return width >= 800 ? 4 : 2;
}

// an on-screen keyboard takes height and gives it back: at one width, the tallest seen counts.
// Shared by everything that asks, so that a part drawn while the keyboard is up agrees with the rest.
let seen = { width: 0, height: 0, users: 0 };

function measured(): Shape {
  const { innerWidth: width, innerHeight: height } = window;
  // nobody has been following: what was seen before says nothing now
  if (!seen.users || width !== seen.width) seen = { width, height, users: seen.users };
  else seen.height = Math.max(seen.height, height);
  return shapeOf(seen.width, seen.height);
}

/** The window's shape now, for code outside React; 'wide' unless `on`. */
export const currentShape = (on: boolean): Shape => (on ? measured() : 'wide');

export function useShape(on: boolean): Shape {
  const [shape, setShape] = useState<Shape>(() => currentShape(on));
  useEffect(() => {
    if (!on) return undefined;
    const measure = (): void => setShape(measured());
    measure();
    seen.users++;
    window.addEventListener('resize', measure);
    return () => {
      seen.users--;
      window.removeEventListener('resize', measure);
    };
  }, [on]);
  return shape;
}
