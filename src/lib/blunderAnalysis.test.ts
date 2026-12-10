/// <reference types="node" />
import { createRequire } from 'node:module';
import { afterAll, describe, expect, it } from 'vitest';
import { ANALYSIS, analyzeGame, evaluateMove } from './blunderAnalysis';
import { judgeBlunder, safeMoves } from './blunders';
import { Engine } from './engine';
import type { LichessGame } from './lichess';

/** The same lite engine the app ships, through the npm package's Node interface. */
function nodeEngine(): Engine {
  const stockfish = createRequire(import.meta.url)('stockfish') as (
    flavor: string,
    onLine: (line: string) => void,
  ) => { processCommand(cmd: string): void };
  let onLine: (line: string) => void = () => undefined;
  const sf = stockfish('lite-single', (line) => onLine(line));
  return new Engine({
    send: (cmd) => sf.processCommand(cmd),
    listen: (cb) => {
      onLine = cb;
    },
    terminate: () => undefined,
  });
}

const engine = nodeEngine();
// The wasm module doesn't keep Node's event loop alive on its own.
const keepAlive = setInterval(() => undefined, 1000);
afterAll(() => clearInterval(keepAlive));

const game = (moves: string): LichessGame => ({
  id: 'testgame',
  variant: 'standard',
  speed: 'blitz',
  createdAt: 0,
  players: { white: { user: { name: 'Alice', id: 'alice' } }, black: { user: { name: 'Bob', id: 'bob' } } },
  moves,
});

describe('analysis with the real engine', () => {
  it('evaluates castling given in engine notation', async () => {
    const fen = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const m = await evaluateMove(engine, fen, 'e1g1', 50_000);
    expect(m).toMatchObject({ uci: 'e1g1', san: 'O-O' });
  }, 30_000);

  it("finds the losing move in Scholar's mate as a normal position with safe alternatives", async () => {
    const found = await analyzeGame(engine, game('e4 e5 Qh5 Nc6 Bc4 Nf6 Qxf7#'), 'Bob', undefined, {
      ...ANALYSIS,
      minPly: 0,
      calmPerGame: 0,
    });
    const pos = found.find((p) => p.ply === 5);
    expect(pos).toMatchObject({ id: 'testgame:5', kind: 'blunder', byUser: true, color: 'black', played: { san: 'Nf6' } });
    expect(judgeBlunder(pos!.moves, 'g8f6', 15)?.verdict).toBe('blunder');
    expect(safeMoves(pos!.moves, 10).length).toBeGreaterThanOrEqual(3);
    expect(safeMoves(pos!.moves, 10).map((m) => m.san)).toEqual(expect.arrayContaining(['g6']));
  }, 60_000);
});
