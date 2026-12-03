import { useId } from 'react';
import * as G from '../../assets/brand/geometry';
import worlds1 from '../../assets/brand/art/empty-worlds.webp';
import worlds2 from '../../assets/brand/art/empty-worlds@2x.webp';
import disc1 from '../../assets/brand/art/empty-disconnected.webp';
import disc2 from '../../assets/brand/art/empty-disconnected@2x.webp';
import pkgs1 from '../../assets/brand/art/empty-packages.webp';
import pkgs2 from '../../assets/brand/art/empty-packages@2x.webp';
import about1 from '../../assets/brand/art/about-art.webp';
import about2 from '../../assets/brand/art/about-art@2x.webp';
import libs1 from '../../assets/brand/art/libraries-header.webp';
import libs2 from '../../assets/brand/art/libraries-header@2x.webp';
import './brand.css';
import './brand-places.css';

/*
 * The WaypointMU marks, drawn inline so they follow the theme: their colours are CSS variables
 * (brand.css sets them per theme kind). Every mark is decorative unless given a `title`.
 * Sources and licences: src/assets/brand/ASSETS.md.
 */

function Beam({ id }: { id: string }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" style={{ stopColor: 'var(--brand-beacon-a)' }} />
      <stop offset="1" style={{ stopColor: 'var(--brand-beacon-b)' }} />
    </linearGradient>
  );
}

function Glow({ id }: { id: string }) {
  return (
    <radialGradient id={id}>
      <stop offset="0" style={{ stopColor: 'var(--brand-core)' }} stopOpacity=".55" />
      <stop offset="1" style={{ stopColor: 'var(--brand-core)' }} stopOpacity="0" />
    </radialGradient>
  );
}

const a11y = (title?: string) =>
  title
    ? ({ role: 'img', 'aria-label': title } as const)
    : ({ 'aria-hidden': true, focusable: false } as const);

/** The Relay Beacon: the open diamond, its amber core, signal arcs and the dotted route to a ringed planet. */
export function BeaconMark({
  size = 64,
  title,
  className,
}: {
  size?: number;
  title?: string;
  className?: string;
}) {
  const u = useId().replace(/:/g, '');
  return (
    <svg
      className={`brand-mark ${className ?? ''}`}
      viewBox="0 0 64 64"
      width={size}
      height={size}
      {...a11y(title)}
    >
      <defs>
        <Beam id={`${u}b`} />
        <Glow id={`${u}g`} />
      </defs>
      <g className="bm-route" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="0 5">
        <path d="M5 59L16.5 47.5" />
        <path d="M38 26L48.5 15.5" />
      </g>
      <g className="bm-planet" fill="none" strokeWidth="1.2" transform="rotate(-28 53.5 10.5)">
        <path d="M47.5 10.5A6 1.7 0 0 1 59.5 10.5" opacity=".5" />
        <circle cx="53.5" cy="10.5" r="2.7" stroke="none" />
        <path d="M47.5 10.5A6 1.7 0 0 0 59.5 10.5" />
      </g>
      <path d={G.arcs.join('')} fill="none" stroke={`url(#${u}b)`} strokeWidth="3.28" strokeLinecap="round" />
      <circle cx="28" cy="40" r="10.92" fill={`url(#${u}g)`} />
      <path
        d={G.diamond}
        fill="none"
        stroke={`url(#${u}b)`}
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle className="bm-core" cx="28" cy="40" r="4.2" />
    </svg>
  );
}

/** The beacon for 12 to 32 px: the diamond and its core only. */
export function BeaconCompact({
  size = 16,
  title,
  className,
}: {
  size?: number;
  title?: string;
  className?: string;
}) {
  const u = useId().replace(/:/g, '');
  return (
    <svg
      className={`brand-mark ${className ?? ''}`}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      {...a11y(title)}
    >
      <defs>
        <Beam id={`${u}b`} />
      </defs>
      <path
        d={G.compactDiamond}
        fill="none"
        stroke={`url(#${u}b)`}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle className="bm-core" cx="8" cy="8.6" r="2.1" />
    </svg>
  );
}

/** WAYPOINT with the beacon in its O (Orbitron, as outlines); `sub` adds "MU CLIENT" under it. */
export function Wordmark({
  height = 28,
  sub = false,
  title,
}: {
  height?: number;
  sub?: boolean;
  title?: string;
}) {
  const u = useId().replace(/:/g, '');
  const vh = sub ? 70 : 46;
  return (
    <svg
      className="brand-wordmark"
      viewBox={`0 0 ${G.width} ${vh}`}
      height={height}
      width={(height * G.width) / vh}
      {...a11y(title)}
    >
      <defs>
        <Beam id={`${u}b`} />
        <Glow id={`${u}g`} />
      </defs>
      <g transform="translate(0 12)">
        <path className="wm-letters" d={G.letters} />
        <path d={G.o} fill={`url(#${u}b)`} />
        <path d={G.oArcs} fill="none" stroke={`url(#${u}b)`} strokeWidth="2.6" strokeLinecap="round" />
        <circle cx={G.ocx} cy={G.ocy} r="8" fill={`url(#${u}g)`} />
        <circle className="bm-core" cx={G.ocx} cy={G.ocy} r="3.6" />
      </g>
      {sub && <path className="wm-sub" d={G.sub} transform={`translate(${G.subX} 50)`} />}
    </svg>
  );
}

export type BeaconStatus = 'connected' | 'idle' | 'detached' | 'unreachable';

/** The connection-state glyphs: online (the lit core), idle (the core dimmed), detached (the empty outline),
 * unreachable (the outline broken). Decorative: the text beside them says the state. */
export function StatusGlyph({ status, size = 12 }: { status: BeaconStatus; size?: number }) {
  return (
    <svg
      className={`brand-status ${status}`}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      aria-hidden
      focusable={false}
    >
      {status === 'connected' && (
        <>
          <circle className="st-halo" cx="8" cy="8" r="6.5" />
          <circle className="st-core" cx="8" cy="8" r="4" />
        </>
      )}
      {status === 'idle' && <circle className="st-core" cx="8" cy="8" r="4" />}
      {status === 'detached' && <path className="st-line" d="M8 2.2L13.8 8L8 13.8L2.2 8Z" />}
      {status === 'unreachable' && (
        <>
          <path className="st-line" d="M10.4 4.6L8 2.2L2.2 8L8 13.8L10.4 11.4" />
          <path className="st-line" d="M12.6 6.2l1.6-1.6M12.6 9.8l1.6 1.6" />
          <circle className="st-core" cx="8" cy="8" r="1.7" />
        </>
      )}
    </svg>
  );
}

/**
 * Loading: the signal arcs pulse out of the beacon's gap ("Transmitting"). Below 24 px the arcs are
 * dropped and the core pulses. With reduced motion nothing moves. `label` is read out (role="img"); an empty label makes it decorative.
 */
export function BeaconLoader({
  size = 32,
  label = 'Loading',
  className,
}: {
  size?: number;
  label?: string;
  className?: string;
}) {
  const u = useId().replace(/:/g, '');
  if (size < 24) {
    return (
      <svg
        className={`brand-loader small ${className ?? ''}`}
        viewBox="0 0 16 16"
        width={size}
        height={size}
        {...a11y(label)}
      >
        <defs>
          <Beam id={`${u}b`} />
        </defs>
        <path
          d={G.compactDiamond}
          fill="none"
          stroke={`url(#${u}b)`}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle className="bm-core ld-core" cx="8" cy="8.6" r="2.1" />
      </svg>
    );
  }
  return (
    <svg
      className={`brand-loader ${className ?? ''}`}
      viewBox="0 0 56 58"
      width={size}
      height={(size * 58) / 56}
      {...a11y(label)}
    >
      <defs>
        <Beam id={`${u}b`} />
        <Glow id={`${u}g`} />
      </defs>
      <path
        d={G.diamond}
        fill="none"
        stroke={`url(#${u}b)`}
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="28" cy="40" r="10.92" fill={`url(#${u}g)`} />
      <circle className="bm-core ld-core" cx="28" cy="40" r="4.2" />
      {G.arcs.map((d, i) => (
        <path key={d} className={`ld-arc ld-${i}`} d={d} stroke={`url(#${u}b)`} />
      ))}
    </svg>
  );
}

const ART = {
  worlds: [worlds1, worlds2],
  disconnected: [disc1, disc2],
  packages: [pkgs1, pkgs2],
  about: [about1, about2],
  libraries: [libs1, libs2],
} as const;

/** One of the generated illustrations (@1x and @2x), decorative, in its dark viewscreen frame. */
export function BrandArt({
  art,
  className,
  width,
  height,
}: {
  art: keyof typeof ART;
  className?: string;
  width?: number;
  height?: number;
}) {
  const [x1, x2] = ART[art];
  return (
    <img
      className={`brand-art brand-art-${art} ${className ?? ''}`}
      src={x1}
      srcSet={`${x1} 1x, ${x2} 2x`}
      alt=""
      aria-hidden
      draggable={false}
      width={width}
      height={height}
    />
  );
}

/** An empty state: its illustration above the existing message. */
export function EmptyArt({
  art,
  children,
}: {
  art: 'worlds' | 'disconnected' | 'packages';
  children: React.ReactNode;
}) {
  return (
    <div className="brand-empty">
      <BrandArt art={art} width={120} height={120} />
      <div className="brand-empty-text">{children}</div>
    </div>
  );
}

/** Height of the world-start banner: the output's lines start below it (OutputPane's paddingStart). */
export const WORLD_START_ART_HEIGHT = 112;

/** The Relay Beacon and the wordmark at the top of a new world's output; decorative, scrolls away with it. */
export function WorldStartArt() {
  return (
    <div
      className="world-start-art"
      style={{ height: WORLD_START_ART_HEIGHT }}
      aria-hidden="true"
      data-testid="world-start-art"
    >
      <BeaconMark size={84} />
      <Wordmark height={44} sub />
    </div>
  );
}
