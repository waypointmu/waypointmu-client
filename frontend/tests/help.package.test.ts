import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { buildHelp, compareVersions, filterFrontEnd } from '../src/help/build/core.mjs';
import { HELP_NOT_INSTALLED, installHelp } from '../src/help/load';
import { TOPICS, getTopic, setHelpData } from '../src/help/data';
import topics from '../src/help/generated/topics.json';
import index from '../src/help/generated/search-index.json';

const fm = (extra: string, body = 'x', title = `T${Math.random().toString(36).slice(2)}`) =>
  `---\ntitle: ${title}\nsection: Start here\n${extra}---\n# ${title}\n\n${body}\n`;
const build = (shared: [string, string][], clientVersion = '') =>
  (
    buildHelp({ authoredFiles: [], sharedFiles: shared, clientVersion }).topicsFile as {
      topics: { id: string; body: string }[];
    }
  ).topics;

describe('the help package in the window', () => {
  afterAll(() => setHelpData(topics as never, index as never));

  it('keeps the gui part of a topic and leaves out tui topics', () => {
    expect(filterFrontEnd('a\n<!-- tui -->\nCtrl-O\n<!-- gui -->\nthe menu\n<!-- end -->\nb', 'gui')).toBe(
      'a\nthe menu\nb',
    );
    const ids = build([
      ['both.md', fm('', 'one\n<!-- tui -->\nterminal\n<!-- end -->\ntwo')],
      ['term.md', fm('only: tui\n')],
      ['desk.md', fm('only: gui\n')],
    ]);
    expect(ids.map((t) => t.id)).toEqual(expect.arrayContaining(['both', 'desk']));
    expect(ids.some((t) => t.id === 'term')).toBe(false);
    expect(ids.find((t) => t.id === 'both')?.body).toBe('one\ntwo');
  });

  it('shows a topic for this client version only between since and until', () => {
    const files: [string, string][] = [
      ['new.md', fm('since: waypointmu-client 2.0, wpmu 0.1\n')],
      ['old.md', fm('until: waypointmu-client 2.0\n')],
    ];
    const has = (v: string, id: string) => build(files, v).some((t) => t.id === id);
    expect(has('1.9.0', 'new')).toBe(false);
    expect(has('1.9.0', 'old')).toBe(true);
    expect(has('2.0.0', 'new')).toBe(true);
    expect(has('2.0.0', 'old')).toBe(false);
    expect(has('dev', 'new') && has('dev', 'old')).toBe(true);
    expect(compareVersions('0.10.0', '0.9.1')).toBe(1);
  });

  it('builds the installed package with this client topics, and says how to install it when it is missing', () => {
    const dir = '../testdata/libs/help/topics';
    const pkg = Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(`${dir}/${f}`, 'utf8')]));
    expect(installHelp({ found: true, client: '0.0.1', topics: pkg })).toBe(true);
    expect(getTopic('cmd-def')?.title).toBe('/def');
    expect(getTopic('tui-help')).toBeUndefined();
    expect(TOPICS.length).toBeGreaterThan(150);
    expect(installHelp({ found: false, client: '0.0.1' })).toBe(false);
    expect(TOPICS).toHaveLength(1);
    expect(TOPICS[0].body).toContain(HELP_NOT_INSTALLED);
  });
});
