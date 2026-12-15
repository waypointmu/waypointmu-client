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

export function useShape(on: boolean): Shape {
  const [shape, setShape] = useState<Shape>(() => (on ? shapeOf(window.innerWidth, window.innerHeight) : 'wide'));
  useEffect(() => {
    if (!on) return undefined;
    // an on-screen keyboard takes height and gives it back: at one width, the tallest seen counts
    let width = window.innerWidth;
    let height = window.innerHeight;
    const measure = (): void => {
      if (window.innerWidth !== width) [width, height] = [window.innerWidth, window.innerHeight];
      else height = Math.max(height, window.innerHeight);
      setShape(shapeOf(width, height));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [on]);
  return shape;
}
