# WaypointMU brand assets

Where each graphic came from and under what terms. The identity is the **Relay Beacon**: a navigation
diamond open at its top corner, a glowing amber core (the always-on session), signal arcs rising out of
the gap and a dotted route to a small ringed planet. Palette: navy #0B1020 to #121A33, beacon cyan
#2EE6D6 to teal #19A7CE, core amber #FFB547, route dim blue-grey #6F8DA8; secondary console colours
lavender #B9A7FF and peach #FFB59A. The sci-fi touches (elbowed console frames, sensor sweeps, warp
streaks, bridge grids) are generic: no franchise insignia, layouts, ships, fonts or names.

## Hand-made vectors

Written by hand as geometry (`tools/brand/build_brand.py` produces them, and `geometry.ts` holds the
same outlines for the inline React marks in `components/brand/Brand.tsx`). Licensed with the program
(GPL-3.0-or-later).

| File | What |
| --- | --- |
| `svg/beacon.svg` | The full mark (64 box): diamond, core, three arcs, route and planet |
| `svg/beacon-compact.svg` | 16 to 32 px: the diamond and core only |
| `svg/wordmark.svg`, `svg/wordmark-stacked.svg` | WAYPOINT with the beacon's core and arcs in the O; the stacked one adds MU CLIENT |
| `svg/status-connected.svg`, `status-idle.svg`, `status-detached.svg`, `status-unreachable.svg` | Connection glyphs: the lit core, the dimmed core, the empty outline, the broken outline |
| `svg/loader.svg` | "Transmitting": the arcs pulse out of the gap (CSS; still with reduced motion) |
| `geometry.ts` | The beacon's and wordmark's path data |
| `build/icon-source/appicon-a.svg`, `appicon-b.svg`, `appicon-c.svg` | App icon finalists (b is in use: the beacon with an elbowed console frame) |
| `build/icon-source/appicon-small.svg` | The icon drawn for 16 to 32 px (no route, arcs or frame) |

All colours in the SVGs are CSS variables with the dark palette as fallback, so the same files work as
`<img>` and follow the theme inline (`components/brand/brand.css`).

## Font

The wordmark's letters are **Orbitron** (Bold for WAYPOINT, Medium for MU CLIENT), converted to
outlines; no font file ships. Orbitron is Copyright 2018 The Orbitron Project Authors, licensed under the
SIL Open Font License 1.1 with the Reserved Font Name "Orbitron": see `fonts/OFL-Orbitron.txt`. The OFL
allows embedding outlines of the glyphs in artwork; the outlines are not a font and are not offered as
one.

## Generated rasters (Gemini)

Made with Google's Gemini image API (model `gemini-3-pro-image`, "Nano Banana Pro"), from design prompts
only (no personal data); the brand sheet was sent as a reference for the icon exploration. Each prompt
began with the shared style: a quiet, dark, retro-futurist starship-bridge display look in the palette
above, sparse starfield, faint warp streaks, deflector-blue glow, sensor-sweep arcs, bridge-display grid,
elbowed console frames; no text, logos, insignia, delta or arrowhead emblems, real ships or people.
Several options were made per asset and one picked; the picks were cropped, darkened slightly for text
on top and saved as webp at @1x and @2x.

| File (@1x, @2x) | Prompt summary | Pick and clean-up |
| --- | --- | --- |
| `art/home-hero` (1200, 2400 wide) | Wide deep-space panorama, sensor rings round an empty disc for the logo, dotted route to a ringed planet, lavender and peach console elbows in two corners | 3 of 4: the clearest empty disc and the most console-like frame. The hand-made beacon (no route) was set into the disc |
| `art/home-backdrop` (1280, 2560) | Almost-black full-screen backdrop: sparse stars, deflector haze in a corner, faint grid, nothing bright near the centre | 1 of 3: the darkest centre |
| `art/about-art` (640, 1280; 8:3) | Calm deep space, deflector nebula glow, warp streaks converging on a ringed planet, empty left half, console line along the bottom | 2 of 3: warm and cool streaks, room for the wordmark |
| `art/libraries-header` (640, 1280; 4:1) | Wide banner: an amber source sending cyan arcs and data dots along a route to a relay star, console bars along the top | 1 of 3: the simplest; another was too close to a known console layout |
| `art/empty-worlds` (200, 400) | An empty star chart: scope rings and grid, a route from an amber point fading into nothing | 3 of 3: the quietest |
| `art/empty-disconnected` (200, 400) | A drifting relay: the beacon dimmed, broken arcs in static, the route interrupted | 1 of a second set of 4 (the first set drew a box in the route's gap) |
| `art/empty-packages` (200, 400) | An empty module bay as a schematic: three rounded console slots, a sensor sweep over one | 1 of 3: the least busy |
| `art/panel-tile` (256, 512) | Seamless near-black bridge grid with faint circuit segments | 2 of 3: the lowest contrast; a 1024 square on its 256 px period, seams blended with a half-offset copy |

## App icons

Rendered from `build/icon-source/appicon-b.svg` (64 px and up) and `appicon-small.svg` (16 to 32 px):
`build/appicon.png` (1024 master; Wails embeds it and makes the Windows icon from it when `icon.ico` is
missing), `build/darwin/iconfile.icns` (iconutil; `make build` puts it in the bundle),
`build/windows/icon.ico` (16, 24, 32, 48, 64, 256), `build/linux/icons/<n>x<n>.png` (16 to 512) and the
dev web view's `frontend/public/favicon.svg`, `favicon-32.png` and `apple-touch-icon.png`.
