import { describe, expect, it } from 'vitest';
import {
  type BlunderPosition,
  CALM_DISCOUNT,
  type MoveEval,
  applyRatedResult,
  buildBlunderSession,
  countReady,
  findCandidates,
  judgeBlunder,
  pickRated,
  positionDifficulty,
  replaySan,
  selectArenaGames,
} from './blunders';
import type { Score } from './engine';
import type { LichessGame } from './lichess';

const move = (uci: string, cp: number): MoveEval => ({ uci, san: uci, score: { cp }, pv: [uci] });

describe('judgeBlunder', () => {
  const moves = [move('e1g1', 30), move('c2c3', 10), move('c4f7', -250), { ...move('d1h5', 0), score: { mate: -2 } }];

  it('compares win chances with the best move', () => {
    expect(judgeBlunder(moves, 'e1g1', 15)?.verdict).toBe('best');
    expect(judgeBlunder(moves, 'c2c3', 15)?.verdict).toBe('safe');
    expect(judgeBlunder(moves, 'c4f7', 15)?.verdict).toBe('blunder');
    expect(judgeBlunder(moves, 'd1h5', 15)).toMatchObject({ verdict: 'blunder' });
    expect(judgeBlunder(moves, 'a2a3', 15)).toBeNull();
  });

  it('uses the threshold', () => {
    const loss = judgeBlunder(moves, 'c4f7', 15)!.loss;
    expect(judgeBlunder(moves, 'c4f7', loss + 1)?.verdict).toBe('safe');
  });

  it('does not punish small losses when the game is already decided', () => {
    // +9 pawns to +6 pawns hardly changes the outcome.
    expect(judgeBlunder([move('a', 900), move('b', 600)], 'b', 10)?.verdict).toBe('safe');
  });
});

describe('replaySan', () => {
  it('records engine-style castling and stops at an illegal move', () => {
    const { plies } = replaySan('e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 Qxh7');
    expect(plies).toHaveLength(8);
    expect(plies[6]).toMatchObject({ uci: 'e1g1', san: 'O-O', color: 'white', moveNumber: 4 });
    expect(plies[7]).toMatchObject({ color: 'black', moveNumber: 4 });
  });
});

describe('findCandidates', () => {
  const { plies } = replaySan('e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O');
  const opts = { minPly: 2, band: [25, 85] as [number, number], candidateLoss: 8, maxBlunders: 6, calmPerGame: 1 };
  // White's view before each ply; ply 6 (c3) throws away a piece, then Black is winning.
  const evals: Score[] = [20, 20, 25, 25, 30, 30, 30, -300, -300, -300, -300, -300, -300].map((cp) => ({ cp }));

  it('flags big losses in undecided positions and adds a calm position', () => {
    const found = findCandidates(plies, evals, opts, 'white');
    expect(found.filter((c) => c.kind === 'blunder')).toEqual([{ ply: 6, kind: 'blunder' }]);
    const calm = found.filter((c) => c.kind === 'calm');
    expect(calm).toHaveLength(1);
    // Calm positions come from the preferred side, before the game was decided, and not right after a blunder.
    expect(plies[calm[0].ply].color).toBe('white');
    expect(calm[0].ply).toBeLessThan(6);
  });

  it('skips the opening and positions that are already decided', () => {
    // White, already losing, drops more material at ply 8: a big loss, but the position was decided.
    const worse = evals.map((s, i) => (i >= 9 ? { cp: -900 } : s));
    expect(findCandidates(plies, worse, { ...opts, minPly: 7, calmPerGame: 0 })).toEqual([]);
  });
});

describe('rated practice', () => {
  const ratedPos = (id: string, moverRating: number, playedCp = -300) =>
    ({
      id,
      source: 'rated',
      color: 'white',
      game: { whiteRating: moverRating, blackRating: 1500 },
      played: { uci: 'b', san: 'b' },
      moves: [move('a', 0), move('b', playedCp)],
    }) as BlunderPosition;

  it('moves the rating like Elo, faster while provisional', () => {
    expect(applyRatedResult({ rating: 1500, count: 0 }, 1500, true)).toEqual({ next: { rating: 1520, count: 1 }, delta: 20 });
    expect(applyRatedResult({ rating: 1500, count: 50 }, 1500, false).delta).toBe(-10);
    // Blundering where a much stronger player also blundered costs little.
    expect(applyRatedResult({ rating: 1500, count: 50 }, 1900, false).delta).toBe(-2);
  });

  it('rates calm positions as easier than their player', () => {
    expect(positionDifficulty(ratedPos('a', 1800), 15)).toBe(1800);
    expect(positionDifficulty(ratedPos('b', 1800, 0), 15)).toBe(1800 - CALM_DISCOUNT);
  });

  it('picks untried positions from players above you, falling back to the nearest only when asked', () => {
    const positions = [
      ratedPos('low', 1550),
      ratedPos('band', 1700),
      ratedPos('seen', 1750),
      ratedPos('high', 2100),
      { ...ratedPos('own', 1700), source: undefined },
    ];
    const stats = { seen: { attempts: 1, failures: 0, lastSeen: 0, lastFailed: false } };
    expect(countReady(positions, stats, 1500)).toBe(1);
    expect(pickRated(positions, stats, 1500, new Set())?.id).toBe('band');
    expect(pickRated(positions, stats, 1500, new Set(['band']))).toBeNull();
    expect(pickRated(positions, stats, 1500, new Set(['band']), true)?.id).toBe('low');
  });

  it('chooses playable arena games with a player in the band', () => {
    const moves = Array(30).fill('e4').join(' ');
    const g = (id: string, white: number, black: number, extra: Partial<LichessGame> = {}): LichessGame => ({
      id,
      variant: 'standard',
      speed: 'blitz',
      createdAt: 0,
      moves,
      players: { white: { rating: white }, black: { rating: black } },
      ...extra,
    });
    const games = [
      g('in', 1650, 1400),
      g('out', 1400, 1450),
      g('done', 1700, 1700),
      g('short', 1700, 1700, { moves: 'e4 e5' }),
      g('casual', 1700, 1700, { rated: false }),
      g('960', 1700, 1700, { variant: 'chess960' }),
    ];
    expect(selectArenaGames(games, { done: true }, [1600, 1800]).map((x) => x.id)).toEqual(['in']);
  });
});

describe('buildBlunderSession', () => {
  // Every game move here loses 30% except in the "calm" position.
  const pos = (id: string, byUser: boolean, playedCp = -300) =>
    ({ id, byUser, played: { uci: 'b', san: 'b' }, moves: [move('a', 0), move('b', playedCp)] }) as BlunderPosition;
  const positions = [pos('seen', true), pos('missed', true), pos('theirs', false), pos('calm', true, 0)];
  const stats = {
    seen: { attempts: 3, failures: 0, lastSeen: Date.now(), lastFailed: false, streak: 3 },
    missed: { attempts: 1, failures: 1, lastSeen: Date.now(), lastFailed: true, streak: 0 },
  };
  const ids = (source: 'all' | 'mine' | 'missed', size = 10, threshold = 15) =>
    buildBlunderSession(positions, stats, { source, size, threshold }, () => 0.5).map((p) => p.id);

  it('puts unseen and missed positions first and filters by source', () => {
    expect(ids('all').slice(-1)).toEqual(['seen']);
    expect(ids('mine').sort()).toEqual(['missed', 'seen']);
    expect(ids('missed')).toEqual(['missed']);
    expect(ids('all', 2)).toHaveLength(2);
  });

  it('decides which game moves were blunders with the current threshold', () => {
    expect(ids('mine', 10, 40)).toEqual([]);
  });
});
