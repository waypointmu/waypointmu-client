import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EMOTICONS,
  closingShortcode,
  emojiFlags,
  emoticonAt,
  loadEmojiTable,
  parseEmojiTSV,
  resetEmojiCache,
  shortcodeWord,
  withSkinTone,
  gridFriendly,
} from '../src/lib/emoji';
import { MOCK_EMOJI_TSV } from '../src/api/mock-emoji';
import { DEFAULT_SETTINGS } from '../src/api/types';
import type { SessionInfo, WorldConfig } from '../src/api/types';

const table = parseEmojiTSV(MOCK_EMOJI_TSV);

afterEach(() => resetEmojiCache());

describe('the emoji table', () => {
  it('parses every column', () => {
    const wave = table.lookup('wave');
    expect(wave).toMatchObject({
      emoji: '👋',
      category: 'People & Body',
      codes: ['wave'],
      tags: ['goodbye'],
      skin: true,
      name: 'waving hand',
    });
    expect(table.lookup('smile')?.skin).toBe(false);
    expect(table.entries.length).toBeGreaterThanOrEqual(20);
  });

  it('looks shortcodes up with or without colons, in any case', () => {
    expect(table.lookup(':tada:')?.emoji).toBe('🎉');
    expect(table.lookup('TADA')?.emoji).toBe('🎉');
    expect(table.lookup('+1')?.emoji).toBe('👍');
    expect(table.lookup('thumbsup')?.emoji).toBe('👍');
    expect(table.lookup('nope')).toBeUndefined();
  });

  it('completes with the exact match first, then in table order, one entry per emoji', () => {
    const c = table.complete('smile');
    expect(c[0]).toMatchObject({ code: 'smile' });
    expect(c[0].entry.emoji).toBe('😄');
    expect(c.map((m) => m.code)).toEqual(['smile', 'smiley', 'smile_cat']);
    const sm = table.complete('sm');
    expect(sm.map((m) => m.code)).toEqual(['smiley', 'smile', 'smile_cat']);
    expect(table.complete('s', 3)).toHaveLength(3);
    // laughing and satisfied are one emoji: listed once
    const l = table.complete('la');
    expect(l.filter((m) => m.entry.emoji === '😆')).toHaveLength(1);
    expect(table.complete('')).toEqual([]);
  });

  it('searches shortcodes, tags and names; every word must match; shortcodes rank first', () => {
    const party = table.search('party');
    expect(party.map((m) => m.entry.emoji)).toContain('🎉');
    const heart = table.search('heart');
    expect(heart[0].entry.emoji).toBe('❤️'); // the shortcode itself
    expect(heart.map((m) => m.entry.emoji)).toContain('😍'); // heart_eyes, a part of a shortcode
    expect(
      table
        .search('cat')
        .map((m) => m.entry.emoji)
        .slice(0, 2),
    ).toEqual(['🐱', '😸']);
    expect(table.search('happy joy').map((m) => m.entry.emoji)).toEqual(['😃', '😄']);
    expect(table.search('happy pizza')).toEqual([]);
    expect(table.search('united').map((m) => m.entry.emoji)).toContain('🇺🇸');
    expect(table.search('   ')).toEqual([]);
  });

  it('lists categories in table order and the emoji of one', () => {
    const cats = table.categories();
    expect(cats[0]).toBe('Smileys & Emotion');
    expect(cats).toContain('Flags');
    expect(table.inCategory('Flags').map((e) => e.emoji)).toContain('🇯🇵');
  });

  it('is fetched once and cached; a failed fetch is tried again', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(MOCK_EMOJI_TSV);
    await expect(loadEmojiTable(fetch)).rejects.toThrow('down');
    const a = await loadEmojiTable(fetch);
    const b = await loadEmojiTable(fetch);
    expect(a).toBe(b);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('gridFriendly (what the category grids show)', () => {
  it('leaves out joined sequences and regional-indicator flags', () => {
    expect(gridFriendly('🇺🇸')).toBe(false);
    expect(gridFriendly('👩\u200d💻')).toBe(false);
    expect(gridFriendly('🏳️\u200d🌈')).toBe(false);
  });
  it('keeps the rest, text-presentation emoji included', () => {
    expect(gridFriendly('🏁')).toBe(true);
    expect(gridFriendly('❤️')).toBe(true);
    expect(gridFriendly('😄')).toBe(true);
  });
});

describe('skin tones', () => {
  it('inserts the modifier after the first code point', () => {
    expect(withSkinTone('👋', 1)).toBe('👋\u{1F3FB}');
    expect(withSkinTone('👋', 5)).toBe('👋\u{1F3FF}');
  });
  it('drops a variation selector right after the first code point', () => {
    expect(withSkinTone('✌️', 3)).toBe('✌\u{1F3FD}');
  });
  it('leaves tone 0 and out-of-range tones alone', () => {
    expect(withSkinTone('👋', 0)).toBe('👋');
    expect(withSkinTone('👋', 6)).toBe('👋');
  });
  it('only tones the emoji that take one', () => {
    expect(table.toned(table.lookup('smile')!, 3)).toBe('😄');
    expect(table.toned(table.lookup('+1')!, 2)).toBe('👍\u{1F3FC}');
  });
});

describe('shortcodeWord (the popup)', () => {
  it('finds a colon that starts a word and two or more shortcode characters', () => {
    expect(shortcodeWord('say hi :sm', 10)).toEqual({ start: 7, code: 'sm' });
    expect(shortcodeWord('say hi :+1', 10)).toEqual({ start: 7, code: '+1' });
    expect(shortcodeWord('(:tad', 5)).toEqual({ start: 1, code: 'tad' });
    expect(shortcodeWord('"​:ta', 5)).toBeNull();
    expect(shortcodeWord('":ta', 4)).toEqual({ start: 1, code: 'ta' });
    expect(shortcodeWord("':ta", 4)).toEqual({ start: 1, code: 'ta' });
    expect(shortcodeWord('a\t:ta', 5)).toEqual({ start: 2, code: 'ta' });
    expect(shortcodeWord('a\n:ta', 5)).toEqual({ start: 2, code: 'ta' });
  });
  it('needs two characters', () => {
    expect(shortcodeWord('hi :s', 5)).toBeNull();
  });
  it('never opens for a colon at offset 0 (the pose)', () => {
    expect(shortcodeWord(':waves', 6)).toBeNull();
  });
  it('leaves code alone: the colon must start a word', () => {
    expect(shortcodeWord('&cmd me=$foo:bar', 16)).toBeNull();
    expect(shortcodeWord('http:ab', 7)).toBeNull();
  });
  it('looks only up to the cursor', () => {
    expect(shortcodeWord('hi :smile there', 7)).toEqual({ start: 3, code: 'smi' });
    expect(shortcodeWord('hi :smile there', 15)).toBeNull();
  });
});

describe('closingShortcode (the closing colon)', () => {
  it('works at the start of the line too', () => {
    expect(closingShortcode(':smile', 6)).toEqual({ start: 0, code: 'smile' });
    expect(closingShortcode('ok :tada', 8)).toEqual({ start: 3, code: 'tada' });
    expect(closingShortcode('ok :x', 5)).toEqual({ start: 3, code: 'x' });
  });
  it('needs a word start and a name', () => {
    expect(closingShortcode('foo:bar', 7)).toBeNull();
    expect(closingShortcode('ok :', 4)).toBeNull();
  });
});

describe('emoticonAt (typed emoticons, the engine rules)', () => {
  it('converts every emoticon of the table when it stands alone', () => {
    for (const [face, emoji] of Object.entries(EMOTICONS)) {
      const text = `hi ${face}`;
      expect(emoticonAt(text, text.length)).toEqual({ start: 3, end: text.length, text: face, emoji });
    }
  });
  it('has exactly the engine table', () => {
    expect(Object.keys(EMOTICONS).sort()).toEqual(
      [
        ':)',
        ':-)',
        ':(',
        ':-(',
        ':D',
        ':-D',
        ';)',
        ';-)',
        ':P',
        ':-P',
        ':p',
        ':O',
        ':o',
        ':|',
        ':/',
        ":'(",
        ':*',
        '<3',
        '</3',
      ].sort(),
    );
    expect(EMOTICONS['<3']).toBe('❤️');
    expect(EMOTICONS[':/']).toBe('😕');
  });
  it('needs whitespace or the line edge on both sides', () => {
    expect(emoticonAt('x:)', 3)).toBeNull();
    expect(emoticonAt('hi :)x', 5)).toBeNull();
    expect(emoticonAt('hi :) there', 5)?.emoji).toBe('🙂');
    expect(emoticonAt('hi\t:)', 5)?.emoji).toBe('🙂');
  });
  it('never at the very start of the line', () => {
    expect(emoticonAt(':)', 2)).toBeNull();
    expect(emoticonAt(';)', 2)).toBeNull();
    expect(emoticonAt('one\n:)', 6)).toBeNull();
    expect(emoticonAt('  :)', 4)?.emoji).toBe('🙂');
  });
  it('never in a line that starts with /', () => {
    expect(emoticonAt('/echo :)', 8)).toBeNull();
    expect(emoticonAt('  /echo :)', 10)).toBeNull();
    expect(emoticonAt('say /x :)', 9)?.emoji).toBe('🙂');
  });
  it('ignores what is not in the table', () => {
    expect(emoticonAt('hi :-|', 6)).toBeNull();
    expect(emoticonAt('hi :d', 5)).toBeNull();
    expect(emoticonAt('', 0)).toBeNull();
  });
});

describe('emojiFlags (the effective settings)', () => {
  const s = DEFAULT_SETTINGS;
  const sess = (p: Partial<SessionInfo> = {}): SessionInfo => ({ id: 'w', name: 'w', ...p }) as SessionInfo;
  const world = (p: Partial<WorldConfig>): WorldConfig => p as WorldConfig;

  it('defaults: emoji on, emoticons on, the Home tab is UTF-8', () => {
    expect(emojiFlags(s, undefined, undefined)).toMatchObject({
      setting: true,
      emoji: true,
      emojiType: true,
      utf8: true,
    });
  });
  it('MUSH building code and commands are never converted', () => {
    for (const line of ['@desc me=hi :)', '&greet me=hi :)', '/echo hi :)']) {
      expect(emoticonAt(line, line.length)).toBeNull();
    }
    expect(emoticonAt('say hi :)', 9)).not.toBeNull();
  });
  it('a missing utf8 is UTF-8', () => {
    expect(emojiFlags(s, undefined, sess()).emoji).toBe(true);
  });
  it('the world override wins over the global setting', () => {
    expect(emojiFlags({ ...s, emoji: false }, world({ emoji: 'on' }), sess()).emoji).toBe(true);
    expect(emojiFlags(s, world({ emoji: 'off' }), sess())).toMatchObject({ setting: false, emoji: false });
    expect(emojiFlags(s, world({ emojiType: 'on' }), sess()).emojiType).toBe(true);
    expect(emojiFlags({ ...s, emojiType: true }, world({ emojiType: '' }), sess()).emojiType).toBe(true);
  });
  it('a world that is not UTF-8 gets no emoji even when on', () => {
    const f = emojiFlags(
      s,
      world({ emoji: 'on', emojiType: 'on' }),
      sess({ utf8: false, charset: 'ISO-8859-1' }),
    );
    expect(f).toMatchObject({
      setting: true,
      emoji: false,
      emojiType: false,
      utf8: false,
      charset: 'ISO-8859-1',
    });
  });
});
