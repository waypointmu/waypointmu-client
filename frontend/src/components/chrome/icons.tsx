import type { SVGProps } from 'react';

/*
 * The header's icon set: the desktop's own copy of the browser client's look (24-unit grid, 1.7
 * stroke, round caps and joins, currentColor). Each icon is 20px in the markup and sized to 18px
 * by chrome.css.
 */
const S = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  focusable: false,
};
type P = SVGProps<SVGSVGElement>;

export const LogoIcon = (p: P) => (
  <svg {...S} {...p}>
    <rect x="6.5" y="6.5" width="11" height="11" rx="2.4" transform="rotate(45 12 12)" />
    <circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none" />
  </svg>
);
export const SearchIcon = (p: P) => (
  <svg {...S} {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4 4" />
  </svg>
);
export const GlobeIcon = (p: P) => (
  <svg {...S} {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18" />
    <path d="M12 3c3 3.6 3 14.4 0 18" />
    <path d="M12 3c-3 3.6-3 14.4 0 18" />
  </svg>
);
export const SpeakerIcon = ({ muted, ...p }: P & { muted?: boolean }) => (
  <svg {...S} {...p}>
    <path d="M4 9h3l4-3v12l-4-3H4z" fill="currentColor" stroke="none" />
    {muted ? <path d="M16 9l4 6M20 9l-4 6" /> : <path d="M15 8.5a4 4 0 010 7M17.5 6a7.5 7.5 0 010 12" />}
  </svg>
);
export const GearIcon = (p: P) => (
  <svg {...S} {...p}>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
export const HelpIcon = (p: P) => (
  <svg {...S} {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.3 9a2.8 2.8 0 015.4 1c0 2-3 2-3 4" />
    <circle cx="12" cy="17.2" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);
export const PlusIcon = (p: P) => (
  <svg {...S} {...p}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const CloseIcon = (p: P) => (
  <svg {...S} {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);
/** The Object Editor tool: code brackets around a slash, in the same stroke (not part of the browser set). */
export const EditorIcon = (p: P) => (
  <svg {...S} {...p}>
    <path d="M8.5 7L4 12l4.5 5" />
    <path d="M15.5 7L20 12l-4.5 5" />
    <path d="M13.5 5l-3 14" />
  </svg>
);
/** A connection: two ends joined (the status pill's inspector). */
export const PlugIcon = (p: P) => (
  <svg {...S} {...p}>
    <path d="M9 3v5M15 3v5" />
    <path d="M6 8h12v3a6 6 0 01-12 0z" />
    <path d="M12 17v4" />
  </svg>
);

/** the Home pill's diamond (the browser client uses a ◇ there) */
export const HomeMark = (p: P) => (
  <svg {...S} {...p}>
    <rect x="7" y="7" width="10" height="10" rx="1.6" transform="rotate(45 12 12)" />
  </svg>
);
