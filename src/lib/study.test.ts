import { describe, expect, it } from 'vitest';
import { cleanComments, lineToSan, parseStudy, truncateLines } from './study';

const STUDY_PGN = `[Event "My Rep: Empty"]
[StudyName "My Rep"]
[ChapterName "Empty"]
[ChapterURL "https://lichess.org/study/AbCdEfGh/emptyCh1"]
[Orientation "white"]

 *

[Event "My Rep: Italian"]
[StudyName "My Rep"]
[ChapterName "Italian"]
[ChapterURL "https://lichess.org/study/AbCdEfGh/italian1"]
[Orientation "white"]
[Opening "Italian Game"]

{ Intro text } 1. e4 { [%anno "x", x] Best by test. } { [%csl Gd5][%cal Ge4d5] } 1... e5 2. Nf3 Nc6 (2... d6 3. d4) 3. Bc4 Nf6 (3... Bc5 4. O-O) 4. Ng5 *

[Event "My Rep: Caro"]
[StudyName "My Rep"]
[ChapterName "Caro"]
[ChapterURL "https://lichess.org/study/AbCdEfGh/caroKann"]
[Orientation "black"]

1. e4 c6 2. d4 d5 $1 *

[Event "My Rep: Endgame"]
[StudyName "My Rep"]
[ChapterName "From FEN"]
[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]
[SetUp "1"]

1. e4 Kd7 *
`;

const study = () => parseStudy(STUDY_PGN, { id: 'AbCdEfGh', source: 'lichess' });

describe('parseStudy', () => {
  it('reads study and chapter metadata', () => {
    const s = study();
    expect(s.name).toBe('My Rep');
    expect(s.chapters.map((c) => [c.id, c.name, c.orientation])).toEqual([
      ['emptyCh1', 'Empty', 'white'],
      ['italian1', 'Italian', 'white'],
      ['caroKann', 'Caro', 'black'],
      ['ch4', 'From FEN', 'white'],
    ]);
    expect(s.chapters[1].opening).toBe('Italian Game');
    expect(s.chapters[1].intro).toBe('Intro text');
  });

  it('extracts every root-to-leaf variation as a line', () => {
    const lines = study().chapters[1].lines;
    expect(lines.map((l) => lineToSan(l.moves))).toEqual([
      '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5',
      '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O',
      '1. e4 e5 2. Nf3 d6 3. d4',
    ]);
    expect(study().chapters[0].lines).toEqual([]);
  });

  it('records sibling options, colors, and move numbers', () => {
    const [main] = study().chapters[1].lines;
    const nc6 = main.moves[3];
    expect(nc6).toMatchObject({ san: 'Nc6', color: 'black', moveNumber: 2, uci: 'b8c6' });
    expect(nc6.options.map((o) => o.san)).toEqual(['Nc6', 'd6']);
    expect(main.moves[0].options.map((o) => o.san)).toEqual(['e4']);
  });

  it('normalizes castling to king-takes-rook uci', () => {
    const castle = study().chapters[1].lines[1].moves.at(-1)!;
    expect(castle).toMatchObject({ san: 'O-O', uci: 'e1h1', from: 'e1', to: 'h1' });
  });

  it('cleans comments, keeps shapes, and reads nags', () => {
    const [main] = study().chapters[1].lines;
    expect(main.moves[0].comment).toBe('Best by test.');
    expect(main.moves[0].shapes).toEqual([
      { orig: 'd5', dest: undefined, brush: 'green' },
      { orig: 'e4', dest: 'd5', brush: 'green' },
    ]);
    expect(study().chapters[2].lines[0].moves[3].nags).toEqual([1]);
  });

  it('supports custom starting positions', () => {
    const ch = study().chapters[3];
    expect(ch.startFen).toBe('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
    expect(ch.lines[0].moves.map((m) => m.san)).toEqual(['e4', 'Kd7']);
  });

  it('guesses the repertoire side when there is no Orientation header', () => {
    const dutch = parseStudy('[Event "?"]\n\n1. d4 f5 2. c4 (2. g3 Nf6) (2. Nf3 Nf6) 2... Nf6 *', { id: 'f', source: 'file' });
    expect(dutch.chapters[0].orientation).toBe('black');
    // An explicit header always wins, even if it disagrees with the branching.
    const explicit = parseStudy('[Orientation "white"]\n\n1. d4 f5 2. c4 (2. g3 Nf6) 2... Nf6 *', { id: 'f', source: 'file' });
    expect(explicit.chapters[0].orientation).toBe('white');
  });

  it('reports illegal moves and unsupported variants without throwing', () => {
    const s = parseStudy('[Event "x"]\n\n1. e4 e5 2. Ke3 *\n\n[Event "y"]\n[Variant "Crazyhouse"]\n\n1. e4 *', {
      id: 'f',
      source: 'file',
    });
    expect(s.chapters[0].error).toMatch(/Illegal move "Ke3"/);
    // The legal prefix is kept so the rest of the chapter stays usable.
    expect(s.chapters[0].lines.map((l) => lineToSan(l.moves))).toEqual(['1. e4 e5']);
    expect(s.chapters[1].error).toMatch(/not supported/);
  });
});

describe('truncateLines', () => {
  it('limits depth and merges lines that become identical', () => {
    const lines = study().chapters[1].lines;
    expect(truncateLines(lines, 4).map((l) => lineToSan(l.moves))).toEqual([
      '1. e4 e5 2. Nf3 Nc6',
      '1. e4 e5 2. Nf3 d6',
    ]);
    expect(truncateLines(lines, 0)).toBe(lines);
  });
});

describe('cleanComments', () => {
  it('turns same-square shapes into circles and joins text blocks', () => {
    expect(cleanComments(['hello [%csl Re4]', ' [%clk 0:01:00] world '])).toEqual({
      text: 'hello\n\nworld',
      shapes: [{ orig: 'e4', dest: undefined, brush: 'red' }],
    });
  });

  it('keeps paragraph breaks but collapses other whitespace', () => {
    expect(cleanComments(['First  idea\ncontinues.\n\n\n  Second idea. ']).text).toBe(
      'First idea continues.\n\nSecond idea.',
    );
  });
});
