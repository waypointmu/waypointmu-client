// The drawing model of CMCP sprites (cmcp spec 07 7.2) as SVG elements, also used for a canvas's
// ops: path, polygon, polyline, line, rect, ellipse, circle, group (a layer is a group of shapes),
// and text. A shape names its kind with "type" or "op". Values become React attributes; nothing is
// parsed as markup.
import type { ReactNode, SVGProps } from 'react';
import { paint } from '../theme';
import { fill as fillVars, isObj, list, num, text } from '../values';

export function viewBoxOf(v: unknown, def: number[]): number[] {
  const b = list(v).map((x) => Number(x));
  return b.length === 4 && b.every(Number.isFinite) && b[2] > 0 && b[3] > 0 ? b : def;
}

const TRANSFORM = /^(\s*(translate|rotate|scale|matrix|skewX|skewY)\([-\d.,\s eE+]*\))+\s*$/;

interface Ctx {
  vars: Record<string, unknown>;
  session: string;
  id: string;
}

function shape(s: unknown, key: string, c: Ctx, depth: number): ReactNode {
  if (!isObj(s) || s.hidden === true || depth > 12) return null;
  const defs: ReactNode[] = [];
  const colour = (v: unknown, name: string): string | undefined => {
    if (!isObj(v)) return v === 'none' ? 'none' : paint(v);
    const gid = `${c.id}-${key}-${name}`.replace(/[^\w-]/g, '');
    const stops = list(v.stops)
      .slice(0, 32)
      .map((st, i) => {
        const [at, col] = Array.isArray(st) ? st : [i, st];
        return <stop key={i} offset={num(at, 0)} stopColor={paint(col)} />;
      });
    const spread = v.spread === 'reflect' || v.spread === 'repeat' ? v.spread : 'pad';
    defs.push(
      v.type === 'radial' ? (
        <radialGradient
          key={gid}
          id={gid}
          gradientUnits="userSpaceOnUse"
          cx={num(v.cx, 0)}
          cy={num(v.cy, 0)}
          r={num(v.r, 1)}
          spreadMethod={spread}
        >
          {stops}
        </radialGradient>
      ) : (
        <linearGradient
          key={gid}
          id={gid}
          gradientUnits="userSpaceOnUse"
          x1={num(v.x1, 0)}
          y1={num(v.y1, 0)}
          x2={num(v.x2, 1)}
          y2={num(v.y2, 0)}
          spreadMethod={spread}
        >
          {stops}
        </linearGradient>
      ),
    );
    return `url(#${gid})`;
  };
  const kids = list(s.children ?? s.shapes);
  const type = String(s.type ?? s.op ?? (kids.length ? 'group' : s.d ? 'path' : s.points ? 'polygon' : ''));
  const stroke = isObj(s.stroke) && 'paint' in s.stroke ? s.stroke : undefined;
  const a: SVGProps<SVGElement> = {
    fill:
      s.fill !== undefined
        ? colour(s.fill, 'f')
        : type === 'line' || type === 'polyline'
          ? 'none'
          : undefined,
    stroke: stroke ? colour(stroke.paint, 's') : colour(s.stroke, 's'),
    strokeWidth: num(stroke?.width ?? s.width ?? s.strokeWidth, NaN) || undefined,
    strokeLinecap: stroke?.cap as 'round' | undefined,
    strokeLinejoin: stroke?.join as 'round' | undefined,
    fillRule: s.fillRule === 'evenodd' ? 'evenodd' : undefined,
    opacity: s.opacity === undefined ? undefined : num(s.opacity, 1),
    transform: typeof s.transform === 'string' && TRANSFORM.test(s.transform) ? s.transform : undefined,
  };
  if (type === 'rect' || type === 'ellipse' || type === 'text') delete a.strokeWidth; // "width" is a size there
  if (stroke?.width !== undefined) a.strokeWidth = num(stroke.width, 1);
  if (type === 'line' && !a.stroke) a.stroke = 'currentColor';
  const pts = list(s.points)
    .map((p) => (Array.isArray(p) ? p.map((x) => num(x, 0)).join(',') : num(p, 0)))
    .join(' ');
  const props = a as Record<string, unknown>;
  let el: ReactNode = null;
  switch (type) {
    case 'path':
      el = <path {...props} d={text(s.d)} />;
      break;
    case 'polygon':
      el = <polygon {...props} points={pts} />;
      break;
    case 'polyline':
      el = <polyline {...props} points={pts} />;
      break;
    case 'line':
      el = <line {...props} x1={num(s.x1, 0)} y1={num(s.y1, 0)} x2={num(s.x2, 0)} y2={num(s.y2, 0)} />;
      break;
    case 'rect':
      el = (
        <rect
          {...props}
          x={num(s.x, 0)}
          y={num(s.y, 0)}
          width={num(s.w ?? s.width, 0)}
          height={num(s.h ?? s.height, 0)}
          rx={num(s.rx, 0)}
          ry={num(s.ry ?? s.rx, 0)}
        />
      );
      break;
    case 'ellipse':
      el = (
        <ellipse
          {...props}
          cx={num(s.cx ?? s.x, 0)}
          cy={num(s.cy ?? s.y, 0)}
          rx={num(s.rx, 0)}
          ry={num(s.ry, 0)}
        />
      );
      break;
    case 'circle':
      el = <circle {...props} cx={num(s.cx ?? s.x, 0)} cy={num(s.cy ?? s.y, 0)} r={num(s.r, 0)} />;
      break;
    case 'text':
      el = (
        <text {...props} x={num(s.x, 0)} y={num(s.y, 0)} fontSize={num(s.size, NaN) || undefined}>
          {fillVars(text(s.text), c.vars)}
        </text>
      );
      break;
    case 'group':
      el = <g {...props}>{kids.slice(0, 4096).map((k, i) => shape(k, `${key}-${i}`, c, depth + 1))}</g>;
      break;
    default:
      return null;
  }
  return (
    <g key={key}>
      {defs.length > 0 && <defs>{defs}</defs>}
      {el}
    </g>
  );
}

export function Shapes({ shapes, ...c }: Ctx & { shapes: unknown[] }): ReactNode {
  return shapes.slice(0, 4096).map((s, i) => shape(s, String(i), c, 0));
}
