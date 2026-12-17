import { describe, expect, it } from 'vitest';
import { blockAt, classify, ruleCuts } from '../src/lib/widelines';

const at = (lines: string[]) => (i: number) => blockAt(i, (j) => lines[j]);
const cut = (s: string, cols: number) => {
  let out = '';
  let from = 0;
  for (const [a, b] of ruleCuts(s, cols)) {
    out += s.slice(from, a);
    from = b;
  }
  return out + s.slice(from);
};

describe('wide lines on a phone', () => {
  it('a room parent look: rules are shortened, the description wraps', () => {
    const top = '==========================< The Rift(#0RLJ) >==========================';
    const lines = [
      top,
      'A cloudy mist, a bright shine, many visions pass before you. You see only what you want to see, everyone about lets off different expressions.',
      '==========================================< OOC Nexus >======',
      'Contents:',
      'Aster',
      'Obvious Exits:',
      'North, South, Out',
      '-----------------------------------------------------------------------',
    ];
    expect(lines.map(classify)).toEqual(['rule', 'prose', 'rule', 'prose', 'prose', 'prose', 'prose', 'rule']);
    for (let i = 0; i < lines.length; i++) expect(at(lines)(i)).toBeNull();
    const short = cut(top, 42);
    expect(short).toHaveLength(42);
    expect(short).toMatch(/^=+< The Rift\(#0RLJ\) >=+$/);
    const right = cut(lines[2], 40);
    expect(right.indexOf('<')).toBeGreaterThan(right.length - right.indexOf('>') - 1);
  });

  it('a framed who table is one block, its own rules included', () => {
    const lines = [
      'You look at the board.',
      '╭──────────────────┤ Who is online ├──────────────────────────────╮',
      '| Name          Alias      On For   Idle  Doing                   |',
      '-------------------------------------------------------------------',
      '| Aster         A          2:14     3m    Writing a long scene    |',
      '|                                                                 |',
      '╰─────────────────────────────────────────────────────────────────╯',
      'There are 2 players connected, and the game has been up for three days now.',
    ];
    for (let i = 1; i <= 6; i++) expect(at(lines)(i)).toEqual({ start: 1, width: 67 });
    expect(at(lines)(7)).toBeNull();
  });

  it('an art login screen with a command list beside it is one block, blanks included', () => {
    const lines = [
      "     \\\\---.___ ___ ___.---//        connect <name> <password>",
      "      \\\\   /( `---' )\\   //         create <name> <password>",
      '',
      "       `===|    _    |==='          register <name> <email>",
      '            \\   (_)   /             WHO - Shows online list',
      "             `.     .'              QUIT - Close connection",
    ];
    for (let i = 0; i < lines.length; i++) expect(at(lines)(i)?.start).toBe(0);
  });

  it('the Typhon Accords connect screen, as the game sends it', () => {
    const lines = [
      "CobraMUSH v0.73p5 (November 2026)",
      "=======================================================================",
      "       __                         __",
      "      (==)           _           (==)    Login Commands:",
      "    ____\\\\.---------'-`---------.//___     connect guest",
      "   '==================================`    connect <name> <password>",
      "          \\\\---.___ ___ ___.---//          register <name> <email>",
      "           \\\\   /( `---' )\\   //           WHO - Shows online list",
      "            `===|    _    |==='            QUIT - Close connection",
      "                \\   (_)   /",
      "                 `-.___.-'",
      "",
      "        Star Trek: Typhon Accords",
      "-----------------------------------------------------------------------",
      "StarTrek and all related works are Copyright Paramount Pictures",
      "-----------------------------------------------------------------------",
      ""
    ];
    const art = lines.findIndex((l) => l.includes('Login Commands'));
    for (let i = art; i <= art + 6; i++) expect(at(lines)(i)?.start).toBe(at(lines)(art)?.start);
    expect(at(lines)(art)!.width).toBeGreaterThan(65);
    expect(classify(lines.find((l) => l.startsWith('====='))!)).toBe('rule');
    expect(classify(lines.find((l) => l.startsWith('-----'))!)).toBe('rule');
    expect(classify(lines.find((l) => l.includes('Paramount'))!)).toBe('prose');
  });

  it('Typhon Accords: the board list keeps its header, rule and rows in one block', () => {
    const lines = [
      '==============================================================================',
      '       Group Name                    Last Post           # of messages',
      '------------------------------------------------------------------------------',
      ' 1  -  General.Announce              Apr 22 2020                3 U',
      ' 2     General.Discussion            Sep 05 2019                5 U',
      ' 3     RP.Announce                   Tue May 16 2023            1 U',
      '------------------------------------------------------------------------------',
      "'*' = restricted     '-' = read only     '(-)' = read only, but you can write",
      '==============================================================================',
    ];
    for (let i = 1; i <= 7; i++) expect(at(lines)(i)).toEqual({ start: 1, width: 78 });
    expect(classify(lines[0])).toBe('rule');
  });

  it('Typhon Accords: a room with exits in two columns', () => {
    const lines = [
      '=================================< Bridge >=================================',
      '\tThe gargantuan viewscreen dominates the forward bulkhead of the bridge, allowing easy sight lines for almost all of the stations on the bridge.',
      'Alert Status: Green Alert',
      '=========================================< Deck 1 - USS Enterprise E >======',
      'Contents:',
      "  Captain's Chair (Unmanned)",
      'Obvious Exits:                    Leads To:',
      '<S>  Starboard                    Ready Room',
      '<TL> Turbolift                    Turbolift',
    ];
    expect([0, 1, 3].map((i) => classify(lines[i]))).toEqual(['rule', 'prose', 'rule']);
    for (const i of [6, 7, 8]) expect(at(lines)(i)).toEqual({ start: 6, width: 44 });
  });

  it('Typhon Accords: a roster framed with + and |', () => {
    const lines = [
      '+---------------------------------< Roster >---------------------------------+',
      '| Name       Tier     Rank     Aboard                                        |',
      '| -----------------------------------                                        |',
      '| Example    Command  Captain  no                                            |',
      '+----------------------------------------------------------------------------+',
    ];
    for (let i = 0; i < 5; i++) expect(at(lines)(i)).toEqual({ start: 0, width: 78 });
  });

  it('a BBS unread list with a long comma list wraps', () => {
    const s = 'Space.Discussion (#9): 14 unread (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14)';
    expect(classify(s)).toBe('prose');
    expect(at([s])(0)).toBeNull();
  });

  it('a long pose with quotes and dashes wraps', () => {
    for (const s of [
      'Aster leans against the console -- tired, but smiling. "I told you," he says, "that the relay would hold.  And it did -- barely."',
      'T\'Lara says, "Captain -- with respect -- that is (in my estimation) highly illogical; the probability is under 3%."',
      'He waits.  She waits.  Nobody says a word for a long while, and the engines hum on beneath the deck plates.',
    ]) {
      expect(classify(s)).toBe('prose');
      expect(at([s])(0)).toBeNull();
    }
  });

  it('leaves a rule that fits alone', () => {
    expect(ruleCuts('==========', 40)).toEqual([]);
  });
});
