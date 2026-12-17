// UI colours come from the theme pack (waypointmu themes/standard/README.md). This fails on a colour
// written into a stylesheet or a component; use var(--ui-*), or color-mix() of those.
// A line that really must hold one says why: `theme-ok: <reason>`.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const dirs = ['src', 'packages/model-view/src'];

/** Art, and the places themes themselves are defined. */
const art: RegExp[] = [
  /^src\/themes\//,
  /^src\/api\/mock/,
  /^src\/gfx\//,
  /^src\/help\/generated\//,
  /^src\/components\/brand\//, // the WaypointMU pack's own backdrop and marks
  /^packages\/model-view\/src\/artsvg\.ts$/,
  /^packages\/model-view\/src\/widgets\/(mappaint|mappack)\.ts$/, // the map picture
];

/** Older files and values that are not paint, with how many lines they may hold. Lower these; never raise them. */
const allowed: Record<string, number> = {
  'src/devtools/devtools.css': 24,
  'src/devtools/hints.css': 32,
  'src/styles/codeeditor.css': 28, // syntax colours
  'src/lib/palette.ts': 1, // contrast maths
  'src/lib/bugreport.ts': 1, // blacks out parts of a screenshot
  'src/mudlet/MudletLayer.tsx': 1, // Mudlet's own default
  'src/components/dialogs/PackageSettings.tsx': 1, // the value of an empty <input type="color">
  'src/lib/mushcode/tokenize.ts': 1, // "#123" is a dbref
};

const literal = /(^|[^&\w])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|\b(rgba?|hsla?)\(\s*[\d.]/;

export function colourLines(name: string, source: string): string[] {
  const out: string[] = [];
  let inRoot = false;
  source.split('\n').forEach((line, i) => {
    if (name === 'src/styles/app.css') {
      // the :root block: what the window wears before a theme is applied
      if (!out.length && !inRoot && line.startsWith(':root {')) inRoot = true;
      if (inRoot) {
        if (line === '}') inRoot = false;
        return;
      }
    }
    if (line.includes('theme-ok:') || /mask(-image)?:/.test(line)) return;
    if (literal.test(line)) out.push(`${name}:${i + 1}: ${line.trim()}`);
  });
  return out;
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(css|tsx?)$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : [],
  );
}

describe('UI colours come from the theme', () => {
  it('has no hardcoded colour literals outside the allowlist', () => {
    const bad: string[] = [];
    for (const path of dirs.flatMap((d) => files(join(root, d)))) {
      const name = relative(root, path).replaceAll('\\', '/');
      if (art.some((r) => r.test(name))) continue;
      const found = colourLines(name, readFileSync(path, 'utf8'));
      if (found.length > (allowed[name] ?? 0)) bad.push(...found);
    }
    expect(bad, 'take the colour from a theme token (var(--ui-*)) instead').toEqual([]);
  });

  it('knows a colour when it sees one', () => {
    expect(colourLines('x.css', 'a { color: #fff; }')).toHaveLength(1);
    expect(colourLines('x.css', 'a { box-shadow: 0 0 2px rgb(0 0 0 / 20%); }')).toHaveLength(1);
    expect(colourLines('x.css', 'a { color: var(--ui-text, #d4d7dd); }')).toHaveLength(1);
    expect(colourLines('x.css', 'a { color: var(--ui-text); }')).toHaveLength(0);
    expect(colourLines('x.tsx', '<span>&#8592;</span>')).toHaveLength(0);
  });
});
