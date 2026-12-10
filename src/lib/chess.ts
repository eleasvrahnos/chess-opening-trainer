import { Chess, normalizeMove } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { makeFen, parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import type { Move, Role } from 'chessops/types';
import { makeUci, parseSquare, parseUci } from 'chessops/util';
import type { Color } from './study';

export function positionFromFen(fen: string): Chess | null {
  const setup = parseFen(fen);
  if (setup.isErr) return null;
  const pos = Chess.fromSetup(setup.value);
  return pos.isOk ? pos.value : null;
}

export function turnOf(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'black' : 'white';
}

export function boardInfo(fen: string): { dests: Map<string, string[]>; check: boolean } {
  const pos = positionFromFen(fen);
  if (!pos) return { dests: new Map(), check: false };
  return { dests: chessgroundDests(pos), check: pos.isCheck() };
}

/**
 * Converts a board drag into the study's UCI format: castling as king-takes-rook,
 * promotions taking the piece the expected move promotes to (queen otherwise).
 */
export function dragToUci(fen: string, from: string, to: string, expectedUci?: string): string | null {
  const pos = positionFromFen(fen);
  const fromSq = parseSquare(from);
  const toSq = parseSquare(to);
  if (!pos || fromSq === undefined || toSq === undefined) return null;
  let promotion: Role | undefined;
  const piece = pos.board.get(fromSq);
  if (piece?.role === 'pawn' && (to[1] === '8' || to[1] === '1')) {
    const expected = expectedUci ? parseUci(expectedUci) : undefined;
    const expectedPromo = expected && 'promotion' in expected ? expected.promotion : undefined;
    promotion = expectedUci?.startsWith(from + to) && expectedPromo ? expectedPromo : 'queen';
  }
  const move = normalizeMove(pos, { from: fromSq, to: toSq, promotion });
  return pos.isLegal(move) ? makeUci(move) : null;
}

export function isCaptureSan(san: string): boolean {
  return san.includes('x');
}

/**
 * UCI the way engines write it. chessops plays castling as king-takes-rook (e1h1);
 * engines expect the king's two-square move (e1g1).
 */
export function engineUci(pos: Chess, move: Move): string {
  if (!('from' in move)) return makeUci(move);
  const piece = pos.board.get(move.from);
  const target = pos.board.get(move.to);
  if (piece?.role === 'king' && target?.role === 'rook' && target.color === piece.color) {
    const rankStart = move.from - (move.from % 8);
    return makeUci({ from: move.from, to: rankStart + (move.to > move.from ? 6 : 2) });
  }
  return makeUci(move);
}

/** Converts any legal UCI move (including king-takes-rook castling) to engine UCI. */
export function toEngineUci(fen: string, uci: string): string | null {
  const pos = positionFromFen(fen);
  const move = parseUci(uci);
  if (!pos || !move) return null;
  const normalized = normalizeMove(pos, move);
  return pos.isLegal(normalized) ? engineUci(pos, normalized) : null;
}

/** The position after a legal UCI move, or null if the move is illegal. */
export function fenAfterUci(fen: string, uci: string): string | null {
  const pos = positionFromFen(fen);
  const move = parseUci(uci);
  if (!pos || !move) return null;
  const normalized = normalizeMove(pos, move);
  if (!pos.isLegal(normalized)) return null;
  pos.play(normalized);
  return makeFen(pos.toSetup());
}

/** Squares of a UCI move, for chessground's last-move highlight. */
export function uciSquares(uci: string): string[] {
  return [uci.slice(0, 2), uci.slice(2, 4)];
}

export function uciToSan(fen: string, uci: string): string | null {
  const pos = positionFromFen(fen);
  const move = parseUci(uci);
  if (!pos || !move) return null;
  const normalized = normalizeMove(pos, move);
  return pos.isLegal(normalized) ? makeSan(pos, normalized) : null;
}
