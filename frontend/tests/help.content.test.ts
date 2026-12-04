import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALIASES, COMMANDS, TOPICS, getTopic } from '../src/help/data';
import { normalizeKey, resolveQuery } from '../src/help/lookup';
import { search } from '../src/help/search';
import { renderMarkdown, renderTopic, sanitize } from '../src/help/render';
import { displayBinding } from '../src/help/keys';
import { parseHelpCommand } from '../src/help/command';
import { DEFAULT_KEYMAP } from '../src/lib/keymap';

describe('help topic lookup', () => {
  const id = (q: string): string | undefined => {
    const r = resolveQuery(q);
    return r.kind === 'topic' ? r.id : undefined;
  };

  it('resolves command and function names, with or without a slash or parentheses', () => {
    expect(id('def')).toBe('cmd-def');
    expect(id('/def')).toBe('cmd-def');
    expect(id('  /DEF ')).toBe('cmd-def');
    expect(id('echo')).toBe('cmd-echo');
    expect(id('/set')).toBe('cmd-set');
    expect(id('strlen')).toBe('fn-strings');
    expect(id('strlen()')).toBe('fn-strings');
    expect(id('if')).toBe('cmd-if');
    expect(id('lua_reload')).toBe('cmd-lua');
  });

  it('keeps a typed slash: /hook is the command, hook the Hooks page', () => {
    expect(id('/hook')).toBe('cmd-hook');
    expect(id('hook')).toBe('lang-hooks');
    expect(id('/prompt')).toBe('cmd-prompt');
  });

  it('resolves section and topic names', () => {
    expect(id('expressions')).toBe('lang-expressions');
    expect(id('triggers')).toBe('lang-triggers');
    expect(id('commands')).toBe('command-reference');
    expect(id('section/commands')).toBe('section/commands');
    expect(id('lua')).toBe('lua');
    expect(id('keys')).toBe('keys');
    expect(id('squatter')).toBe('squatter');
    expect(id('Keyboard shortcuts')).toBe('keys');
    expect(id('squatter/routing')).toBe('squatter/routing');
    expect(id('scripting')).toBe('lang-overview');
    expect(id('client')).toBe('using');
    expect(id('install')).toBe('getting-started');
    expect(id('about')).toBe('about');
  });

  it('opens home for an empty query and honours help: prefixes and anchors', () => {
    expect(id('')).toBe('home');
    expect(id('help:keys')).toBe('keys');
    const r = resolveQuery('help:worlds-window#when-a-connection-ends');
    expect(r).toMatchObject({ kind: 'topic', id: 'worlds-window', anchor: 'when-a-connection-ends' });
  });

  it('remembers the looked-up term so the page can highlight it', () => {
    expect(resolveQuery('/def')).toMatchObject({ id: 'cmd-def', term: undefined });
    expect(resolveQuery('define')).toMatchObject({ id: 'cmd-def', term: 'define' });
    expect(resolveQuery('keys')).toMatchObject({ id: 'keys', term: undefined });
  });

  it('turns unknown words into a search', () => {
    expect(resolveQuery('how do I gag spam')).toEqual({ kind: 'search', query: 'how do I gag spam' });
  });

  it('has only normalised alias keys that point at real topics', () => {
    for (const [k, v] of Object.entries({ ...ALIASES, ...COMMANDS })) {
      expect(normalizeKey(k)).toBe(k);
      expect(getTopic(v), `${k} -> ${v}`).toBeDefined();
    }
  });

  it('answers every topic name of the TinyFugue manual with one of our topics', () => {
    const names = readFileSync('../testdata/libs/help/tf-manual-topics.txt', 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    expect(names.length).toBeGreaterThan(500);
    const missing = names.filter((n) => resolveQuery(n).kind !== 'topic');
    expect(missing).toEqual([]);
  });
});

describe('/help command parsing', () => {
  it('recognises the variants', () => {
    expect(parseHelpCommand('/help')).toBe('');
    expect(parseHelpCommand('/help def')).toBe('def');
    expect(parseHelpCommand('  /HELP   /def  ')).toBe('/def');
    expect(parseHelpCommand('/help two words')).toBe('two words');
  });
  it('ignores everything else', () => {
    expect(parseHelpCommand('/helpme')).toBeNull();
    expect(parseHelpCommand('help')).toBeNull();
    expect(parseHelpCommand('say /help')).toBeNull();
    expect(parseHelpCommand('/hel')).toBeNull();
  });
});

describe('help search', () => {
  it('ranks title matches above body mentions', () => {
    expect(search('expressions')[0].topic).toBe('lang-expressions');
    expect(search('keyboard shortcuts')[0].topic).toBe('keys');
  });
  it('finds function names and Lua API names', () => {
    expect(search('strlen')[0].topic).toBe('fn-strings');
    expect(search('wpmu.store')[0].topic).toMatch(/^(storage|lua-api|js-api)$/);
  });
  it('ranks headings above body text', () => {
    const entries: Parameters<typeof search>[1] = [
      ['a', '', 'b', 'the word zebra appears in a body'],
      ['b', 'z', 'h', 'zebra'],
      ['c', '', 'k', 'zebra'],
    ];
    expect(search('zebra', entries).map((r) => r.topic)).toEqual(['b', 'c', 'a']);
  });
  it('requires every word to occur in a topic and returns nothing for gibberish', () => {
    expect(search('zzzxqv')).toEqual([]);
    expect(search('fetch_libs zzzxqv')).toEqual([]);
    expect(search('   ')).toEqual([]);
  });
  it('returns an anchor and a snippet around the match', () => {
    const r = search('clientrc').find((x) => x.topic === 'startup');
    expect(r?.snippet.toLowerCase()).toContain('clientrc');
  });
});

describe('help content', () => {
  it('has every expected top-level topic', () => {
    for (const id of [
      'home',
      'getting-started',
      'connecting',
      'squatter',
      'using',
      'keys',
      'settings',
      'window-commands',
      'command-reference',
      'lang-overview',
      'fn-index',
      'lua',
      'javascript',
      'compat',
      'glossary',
      'troubleshooting',
      'about',
    ]) {
      expect(getTopic(id), id).toBeDefined();
    }
    expect(TOPICS.filter((t) => t.parent === 'section/scripting-language').length).toBeGreaterThanOrEqual(10);
    expect(TOPICS.filter((t) => t.parent === 'section/commands').length).toBeGreaterThanOrEqual(80);
    expect(getTopic('squatter/routing')?.parent).toBe('squatter');
  });

  it('every internal link resolves to an existing topic and anchor', () => {
    const bad: string[] = [];
    for (const t of TOPICS) {
      const hrefs = [...t.body.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
      for (const href of hrefs) {
        if (/^https?:/.test(href)) continue;
        let id = t.id;
        let anchor: string | undefined;
        if (href.startsWith('#')) anchor = href.slice(1);
        else if (href.startsWith('help:')) {
          const [i, a] = href.slice(5).split('#');
          id = i;
          anchor = a;
        } else {
          bad.push(`${t.id}: unsupported link ${href}`);
          continue;
        }
        const target = getTopic(id);
        if (!target) bad.push(`${t.id}: ${href} -> no topic ${id}`);
        else if (anchor && !target.headings.some((h) => h.id === anchor))
          bad.push(`${t.id}: ${href} -> no anchor ${anchor}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('renders heading ids in the same order as the generated heading list', () => {
    for (const t of TOPICS) {
      const div = document.createElement('div');
      div.innerHTML = renderTopic(t);
      const ids = [...div.querySelectorAll('[id^="help-a-"]')].map((e) => e.id.replace('help-a-', ''));
      expect(ids, t.id).toEqual(t.headings.map((h) => h.id));
    }
  });

  it('calls the language TinyFugue-compatible and credits no author outside /help copyright', () => {
    const top = getTopic('lang-overview')?.body.slice(0, 1500) ?? '';
    expect(top).toMatch(/TinyFugue-compatible/);
    for (const t of TOPICS) {
      expect(t.body, t.id).not.toMatch(/Ken Keys|hawkeye|tinyfugue\.sourceforge\.net/i);
      expect(t.body, t.id).not.toMatch(/TinyFugue manual|tf-help/i);
      expect(t.body, t.id).not.toMatch(/SquatClient/i);
    }
  });

  it('credits the licence, dependencies and repositories on the About page', () => {
    const about = getTopic('about')?.body ?? '';
    for (const s of [
      'WaypointMU Client',
      '/help copyright',
      'GPL-3.0-or-later',
      'Wails',
      'React',
      'gopher-lua',
      'QuickJS',
      'gtfparser',
      'go-keyring',
      'github.com/itsnotyoutoday/waypointmu-client',
      'github.com/itsnotyoutoday/waypointmu',
    ]) {
      expect(about, s).toContain(s);
    }
  });

  it('lists every default key binding on the keyboard page', () => {
    const body = getTopic('keys')?.body ?? '';
    const missing = Object.keys(DEFAULT_KEYMAP).filter((k) => {
      const name = displayBinding(k).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return !new RegExp(`(^|[\\s|,])${name}(?=[\\s,|])`).test(body);
    });
    expect(missing.map(displayBinding)).toEqual([]);
  });

  it('describes squatters as built (pairing, links, Suspend/Resume, the away summary) and keeps their topic ids', () => {
    for (const id of ['squatter', 'squatter/routing', 'squatter/tinyfugue']) {
      const body = getTopic(id)?.body ?? '';
      expect(body, id).not.toBe('');
      expect(body, id).not.toMatch(/not available in the WaypointMU Client yet/);
    }
    const sq = getTopic('squatter')?.body ?? '';
    for (const s of [
      'wpmu --pair',
      'fingerprint',
      'Suspend',
      'Resume',
      'While you were away',
      'Unreachable',
      'Trust and pair',
      'marked secret',
    ]) {
      expect(sq, s).toContain(s);
    }
    expect(getTopic('squatter/routing')?.body ?? '').toContain('Connect via');
  });

  it('describes the startup files, libraries and disconnect behaviour', () => {
    const sc = getTopic('startup')?.body ?? '';
    for (const s of ['~/.wpmurc', 'clientrc', '/load ~/.tfrc', 'wpmu_front']) expect(sc, s).toContain(s);
    const gs = getTopic('getting-started')?.body ?? '';
    for (const s of ['/fetch_libs', 'Not now', 'tf-lib', 'cmcp-0.2', 'wpmu-ui', 'mudlet-lua'])
      expect(gs, s).toContain(s);
    const c = getTopic('worlds-window')?.body ?? '';
    for (const s of ['worlds.tf', 'Reconnect', 'Close tab', 'same tab']) expect(c, s).toContain(s);
  });
});

describe('help sanitisation', () => {
  it('strips script tags, event handlers and javascript: links', () => {
    const html = renderMarkdown(
      [
        '<script>alert(1)</script>',
        '',
        '[bad](javascript:alert(1))',
        '',
        '<a href="javascript:alert(2)" onclick="alert(3)">raw</a>',
        '',
        '<img src="x" onerror="alert(4)">',
        '',
        '<iframe src="https://evil.example"></iframe>',
        '',
        '[data](data:text/html,<b>x</b>)',
      ].join('\n'),
    );
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/onerror|onclick/i);
    expect(html).not.toMatch(/<iframe|<img/i);
    expect(html).not.toMatch(/data:text/i);
  });
  it('keeps http, https and help links', () => {
    const html = sanitize(renderMarkdown('[a](https://example.com) [b](help:keys) [c](#x)'));
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('href="help:keys"');
    expect(html).toContain('href="#x"');
  });
  it('escapes code block text and adds copy and insert buttons', () => {
    const html = renderMarkdown('```\n<b>&x</b>\n```');
    expect(html).toContain('&lt;b&gt;&amp;x&lt;/b&gt;');
    expect(html).toContain('data-act="copy"');
    expect(html).toContain('data-act="insert"');
  });
});
