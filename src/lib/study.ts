import type { Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import {
  type ChildNode,
  type Node as PgnNode,
  type PgnNodeData,
  parseComment,
  parsePgn,
  startingPosition,
} from 'chessops/pgn';
import { makeSan, parseSan } from 'chessops/san';
import type { Move, SquareName } from 'chessops/types';
import { makeSquare, makeUci } from 'chessops/util';

export type Color = 'white' | 'black';

export interface BoardShape {
  orig: SquareName;
  dest?: SquareName;
  brush: string;
}

export interface Alternative {
  san: string;
  uci: string;
}

export interface LineMove {
  san: string;
  uci: string;
  from: SquareName;
  to: SquareName;
  fenBefore: string;
  fenAfter: string;
  color: Color;
  moveNumber: number;
  comment: string;
  shapes: BoardShape[];
  nags: number[];
  /** Every move the study gives in the position before this move (including this one). */
  options: Alternative[];
}

export interface Line {
  id: string;
  chapterId: string;
  moves: LineMove[];
}

export interface Chapter {
  id: string;
  index: number;
  name: string;
  url?: string;
  orientation: Color;
  startFen: string;
  intro: string;
  introShapes: BoardShape[];
  opening?: string;
  lines: Line[];
  error?: string;
}

export type StudySource = 'lichess' | 'file';

export interface Study {
  id: string;
  name: string;
  source: StudySource;
  chapters: Chapter[];
}

const BRUSHES: Record<string, string> = { green: 'green', red: 'red', yellow: 'yellow', blue: 'blue' };

/** Parses lichess-style comment blocks into display text and board shapes. */
export function cleanComments(raw: string[] | undefined): { text: string; shapes: BoardShape[] } {
  const texts: string[] = [];
  const shapes: BoardShape[] = [];
  for (const block of raw ?? []) {
    const parsed = parseComment(block);
    for (const s of parsed.shapes) {
      const orig = makeSquare(s.from);
      const dest = makeSquare(s.to);
      shapes.push({ orig, dest: s.from === s.to ? undefined : dest, brush: BRUSHES[s.color] ?? 'green' });
    }
    // Strip any remaining unknown commands such as [%anno ...], keeping paragraph breaks.
    const text = parsed.text
      .replace(/\[%[^\]]*\]/g, '')
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n\n');
    if (text) texts.push(text);
  }
  return { text: texts.join('\n\n'), shapes };
}

function chapterIdFromUrl(url: string | undefined): string | undefined {
  const m = url?.match(/\/study\/[A-Za-z0-9]{8}\/([A-Za-z0-9]{8})/);
  return m?.[1];
}

function headerValue(headers: Map<string, string>, key: string): string | undefined {
  const v = headers.get(key)?.trim();
  return v && v !== '?' ? v : undefined;
}

function moveSquares(move: Move): { from: SquareName; to: SquareName } {
  if (!('from' in move)) throw new Error('Drop moves are not supported');
  return { from: makeSquare(move.from), to: makeSquare(move.to) };
}

function extractLines(
  root: PgnNode<PgnNodeData>,
  start: Position,
  chapterId: string,
): { lines: Line[]; error?: string; branches: Record<Color, number> } {
  const lines: Line[] = [];
  let error: string | undefined;
  const branches: Record<Color, number> = { white: 0, black: 0 };

  const walk = (node: PgnNode<PgnNodeData>, pos: Position, path: LineMove[]) => {
    const kids: { child: ChildNode<PgnNodeData>; move: Move; san: string }[] = [];
    for (const child of node.children) {
      const move = parseSan(pos, child.data.san);
      if (!move) {
        error ??= `Illegal move "${child.data.san}" after ${path.length ? lineToSan(path) : 'the start'}`;
        continue;
      }
      kids.push({ child, move, san: makeSan(pos, move) });
    }
    if (kids.length === 0) {
      if (path.length) lines.push({ id: lineId(chapterId, path), chapterId, moves: path });
      return;
    }
    if (kids.length > 1) branches[pos.turn]++;
    const options = kids.map((k) => ({ san: k.san, uci: makeUci(k.move) }));
    const fenBefore = makeFen(pos.toSetup());
    for (const { child, move, san } of kids) {
      const after = pos.clone();
      after.play(move);
      const { text, shapes } = cleanComments([...(child.data.startingComments ?? []), ...(child.data.comments ?? [])]);
      const lm: LineMove = {
        san,
        uci: makeUci(move),
        ...moveSquares(move),
        fenBefore,
        fenAfter: makeFen(after.toSetup()),
        color: pos.turn,
        moveNumber: pos.fullmoves,
        comment: text,
        shapes,
        nags: child.data.nags ?? [],
        options,
      };
      walk(child, after, [...path, lm]);
    }
  };

  walk(root, start, []);
  return { lines, error, branches };
}

export function lineId(chapterId: string, moves: { uci: string }[]): string {
  return `${chapterId}:${moves.map((m) => m.uci).join(' ')}`;
}

/** Parses a (multi-chapter) PGN such as a lichess study export. */
export function parseStudy(pgn: string, opts: { id: string; name?: string; source: StudySource }): Study {
  const games = parsePgn(pgn);
  const chapters: Chapter[] = [];
  let studyName = opts.name;

  games.forEach((game, index) => {
    const h = game.headers;
    studyName ??= headerValue(h, 'StudyName');
    const url = headerValue(h, 'ChapterURL');
    const id = chapterIdFromUrl(url) ?? `ch${index + 1}`;
    const event = headerValue(h, 'Event');
    const studyPrefix = headerValue(h, 'StudyName');
    const name =
      headerValue(h, 'ChapterName') ??
      (event && studyPrefix && event.startsWith(`${studyPrefix}: `) ? event.slice(studyPrefix.length + 2) : event) ??
      `Chapter ${index + 1}`;
    const intro = cleanComments(game.comments);
    const orientationHeader = h.get('Orientation')?.toLowerCase();
    const chapter: Chapter = {
      id,
      index,
      name,
      url,
      orientation: orientationHeader === 'black' ? 'black' : 'white',
      startFen: '',
      intro: intro.text,
      introShapes: intro.shapes,
      opening: headerValue(h, 'Opening'),
      lines: [],
    };

    const variant = headerValue(h, 'Variant')?.toLowerCase();
    if (variant && !['standard', 'from position', 'fromposition'].includes(variant)) {
      chapter.error = `Variant "${h.get('Variant')}" is not supported`;
      chapters.push(chapter);
      return;
    }
    const startRes = startingPosition(h);
    if (startRes.isErr) {
      chapter.error = `Invalid starting position: ${startRes.error.message}`;
      chapters.push(chapter);
      return;
    }
    chapter.startFen = makeFen(startRes.value.toSetup());
    const { lines, error, branches } = extractLines(game.moves, startRes.value, id);
    chapter.lines = lines;
    chapter.error = error;
    // Without an Orientation header (e.g. PGNs from other sites), guess the repertoire side:
    // the opponent's moves are the ones that branch into multiple replies.
    if (!orientationHeader && branches.white > branches.black) chapter.orientation = 'black';
    chapters.push(chapter);
  });

  return { id: opts.id, name: studyName ?? 'Untitled study', source: opts.source, chapters };
}

/** Cuts lines to at most `maxPly` half-moves, merging lines that become identical. */
export function truncateLines(lines: Line[], maxPly: number): Line[] {
  if (!maxPly || maxPly <= 0) return lines;
  const seen = new Set<string>();
  const out: Line[] = [];
  for (const line of lines) {
    const moves = line.moves.slice(0, maxPly);
    const id = lineId(line.chapterId, moves);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, chapterId: line.chapterId, moves });
  }
  return out;
}

const NAG_SYMBOLS: Record<number, string> = { 1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!' };

export function nagSymbols(nags: number[]): string {
  return nags.map((n) => NAG_SYMBOLS[n] ?? '').join('');
}

export function formatMoveLabel(move: Pick<LineMove, 'san' | 'color' | 'moveNumber'>, forceNumber = false): string {
  if (move.color === 'white') return `${move.moveNumber}. ${move.san}`;
  return forceNumber ? `${move.moveNumber}... ${move.san}` : move.san;
}

export function lineToSan(moves: LineMove[], upTo = moves.length): string {
  return moves
    .slice(0, upTo)
    .map((m, i) => formatMoveLabel(m, i === 0))
    .join(' ');
}
