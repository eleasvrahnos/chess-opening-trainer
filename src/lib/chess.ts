import { Chess, normalizeMove } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { parseFen } from 'chessops/fen';
import type { Role } from 'chessops/types';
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
