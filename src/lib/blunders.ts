import { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { makeSan, parseSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import { engineUci, positionFromFen } from './chess';
import type { Score, SearchLine } from './engine';
import type { LichessGame } from './lichess';
import { isWeak } from './progress';
import type { Color } from './study';
import { type LineStats, linePriority, shuffle } from './trainer';

/** A move the engine has evaluated, from the mover's point of view. */
export interface MoveEval {
  uci: string;
  san: string;
  score: Score;
  /** Engine line starting with this move. */
  pv: string[];
}

export type PositionKind = 'blunder' | 'calm';

export interface BlunderPosition {
  /** `${gameId}:${ply}` */
  id: string;
  /** Position before the move to find. */
  fen: string;
  /** Ply index of the move to find (0 = White's first move). */
  ply: number;
  color: Color;
  moveNumber: number;
  /** The move that led to this position, for the last-move highlight. */
  lastMove?: string;
  game: {
    id: string;
    white: string;
    black: string;
    whiteRating?: number;
    blackRating?: number;
    playedAt: number;
    speed: string;
    /** Which side the analyzed user had, if they played in the game. */
    userColor?: Color;
  };
  /** What was played in the game. */
  played: { uci: string; san: string };
  /** Whether the move to find was the analyzed user's own move in the game. */
  byUser: boolean;
  /** "blunder": the game move was a blunder. "calm": it wasn't, so there may be no trap at all. */
  kind: PositionKind;
  /** Every evaluated move, best first. Grows as moves are checked during training. */
  moves: MoveEval[];
  analyzedAt: number;
  /** "mine": from the user's own games (the default for older saves). "rated": other players' games for rated practice. */
  source?: 'mine' | 'rated';
}

export type BlunderSource = 'all' | 'mine' | 'missed';

/** Win-chance points (0–100) a move may lose compared with the best move before it counts as a blunder. */
export const BLUNDER_THRESHOLDS = { strict: 10, normal: 15, lenient: 22 } as const;

/** Lichess' win-chance curve, with centipawns capped at ±10 pawns. */
export function winPct(score: Score): number {
  if (score.mate !== undefined) return score.mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, score.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function negate(score: Score): Score {
  return score.mate !== undefined ? { mate: -score.mate } : { cp: -(score.cp ?? 0) };
}

/** Converts a score from White's point of view to `color`'s. */
export function scoreFor(whiteScore: Score, color: Color): Score {
  return color === 'white' ? whiteScore : negate(whiteScore);
}

/** Formats a score from the mover's point of view as seen by White, e.g. "+0.35" or "#-3". */
export function formatScore(score: Score, mover: Color): string {
  const s = scoreFor(score, mover);
  if (s.mate !== undefined) return `#${s.mate}`;
  const v = (s.cp ?? 0) / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
}

/** Turns engine lines into evaluated moves with SAN, keeping a short PV. */
export function toMoveEvals(fen: string, lines: SearchLine[], pvLength = 10): MoveEval[] {
  const pos = positionFromFen(fen);
  if (!pos) return [];
  const out: MoveEval[] = [];
  for (const line of lines) {
    const move = line.pv[0] ? parseUci(line.pv[0]) : undefined;
    if (!move || !pos.isLegal(move)) continue;
    out.push({ uci: line.pv[0], san: makeSan(pos, move), score: line.score, pv: line.pv.slice(0, pvLength) });
  }
  return out;
}

export function sortMoves(moves: MoveEval[]): MoveEval[] {
  return [...moves].sort((a, b) => winPct(b.score) - winPct(a.score));
}

/** Adds or replaces a move evaluation, keeping the list best first. */
export function withMove(moves: MoveEval[], move: MoveEval): MoveEval[] {
  return sortMoves([...moves.filter((m) => m.uci !== move.uci), move]);
}

export function bestWin(moves: MoveEval[]): number {
  return moves.reduce((best, m) => Math.max(best, winPct(m.score)), 0);
}

/** Win-chance points the move loses compared with the best evaluated move; undefined if not evaluated. */
export function moveLoss(moves: MoveEval[], uci: string): number | undefined {
  const m = moves.find((x) => x.uci === uci);
  return m ? Math.max(0, bestWin(moves) - winPct(m.score)) : undefined;
}

export function safeMoves(moves: MoveEval[], threshold: number): MoveEval[] {
  const best = bestWin(moves);
  return moves.filter((m) => best - winPct(m.score) < threshold);
}

export type BlunderVerdict = 'best' | 'safe' | 'blunder';

export interface Judgement {
  verdict: BlunderVerdict;
  loss: number;
  move: MoveEval;
}

/** Judges a move that has been evaluated. Returns null when the engine hasn't looked at it yet. */
export function judgeBlunder(moves: MoveEval[], uci: string, threshold: number): Judgement | null {
  const move = moves.find((m) => m.uci === uci);
  const loss = moveLoss(moves, uci);
  if (!move || loss === undefined) return null;
  const verdict: BlunderVerdict = loss >= threshold ? 'blunder' : loss < 1 ? 'best' : 'safe';
  return { verdict, loss, move };
}

export interface GamePly {
  ply: number;
  fenBefore: string;
  /** Engine UCI (castling as e1g1). */
  uci: string;
  san: string;
  color: Color;
  moveNumber: number;
}

export interface ReplayedGame {
  plies: GamePly[];
  finalFen: string;
}

/** Plays through space-separated SAN moves from the standard start, stopping at the first illegal one. */
export function replaySan(sanMoves: string): ReplayedGame {
  const pos = Chess.default();
  const plies: GamePly[] = [];
  for (const san of sanMoves.split(/\s+/).filter(Boolean)) {
    const move = parseSan(pos, san);
    if (!move) break;
    plies.push({
      ply: plies.length,
      fenBefore: makeFen(pos.toSetup()),
      uci: engineUci(pos, move),
      san: makeSan(pos, move),
      color: pos.turn,
      moveNumber: pos.fullmoves,
    });
    pos.play(move);
  }
  return { plies, finalFen: makeFen(pos.toSetup()) };
}

/** Score of a finished position for the side to move, or null if the game can go on. */
export function terminalScore(fen: string): Score | null {
  const pos = positionFromFen(fen);
  if (!pos) return null;
  if (pos.isCheckmate()) return { cp: -10_000 };
  if (pos.isEnd()) return { cp: 0 };
  return null;
}

export interface CandidateOptions {
  /** Skip the opening: only look at moves from this ply on. */
  minPly: number;
  /** Mover's win chance before the move must be in this range: a normal, undecided position. */
  band: [number, number];
  /** Win-chance loss (by the quick evaluation) that makes a move worth a closer look. */
  candidateLoss: number;
  /** At most this many blunder candidates per game, biggest losses first. */
  maxBlunders: number;
  /** Calm positions (no blunder played) to add per game. */
  calmPerGame: number;
}

export interface Candidate {
  ply: number;
  kind: PositionKind;
}

function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Picks plies worth a deep look from quick evaluations (White's view, one per position, `plies.length + 1`
 * entries): moves that lost a lot of win chance in a still-undecided position, plus a calm position or two.
 */
export function findCandidates(
  plies: GamePly[],
  evals: (Score | undefined)[],
  opts: CandidateOptions,
  preferColor?: Color,
): Candidate[] {
  const losses: (number | undefined)[] = plies.map((p, i) => {
    const before = evals[i];
    const after = evals[i + 1];
    if (!before || !after) return undefined;
    return winPct(scoreFor(before, p.color)) - winPct(scoreFor(after, p.color));
  });
  const inBand = (i: number) => {
    const before = evals[i];
    if (!before) return false;
    const w = winPct(scoreFor(before, plies[i].color));
    return w >= opts.band[0] && w <= opts.band[1];
  };

  const blunders: { ply: number; loss: number }[] = [];
  const calm: number[] = [];
  for (let i = opts.minPly; i < plies.length; i++) {
    const loss = losses[i];
    if (loss === undefined || !inBand(i)) continue;
    if (loss >= opts.candidateLoss) blunders.push({ ply: i, loss });
    // A calm position follows a normal move, so the side to move isn't simply cashing in on a blunder.
    else if (loss < 3 && (losses[i - 1] ?? 0) < opts.candidateLoss) calm.push(i);
  }

  const chosen = blunders
    .sort((a, b) => b.loss - a.loss)
    .slice(0, opts.maxBlunders)
    .map((b): Candidate => ({ ply: b.ply, kind: 'blunder' }));

  const preferred = calm.filter((i) => plies[i].color === preferColor);
  const pool = preferred.length ? preferred : calm;
  const seed = hashString(plies.map((p) => p.uci).join(''));
  for (let k = 0; k < opts.calmPerGame && pool.length; k++) {
    const [ply] = pool.splice((seed + k) % pool.length, 1);
    chosen.push({ ply, kind: 'calm' });
  }
  return chosen.sort((a, b) => a.ply - b.ply);
}

/** Whether the move played in the game counts as a blunder at this threshold. */
export function playedBlunder(p: BlunderPosition, threshold: number): boolean {
  return judgeBlunder(p.moves, p.played.uci, threshold)?.verdict === 'blunder';
}

export function matchesSource(
  p: BlunderPosition,
  source: BlunderSource,
  stats: Record<string, LineStats>,
  threshold: number,
): boolean {
  if (source === 'mine') return p.byUser && playedBlunder(p, threshold);
  if (source === 'missed') return !!stats[p.id] && isWeak(stats[p.id]);
  return true;
}

/** Positions for one session: unseen and recently missed positions first, in random order otherwise. */
export function buildBlunderSession(
  positions: BlunderPosition[],
  stats: Record<string, LineStats>,
  opts: { source: BlunderSource; size: number; threshold: number },
  rng: () => number = Math.random,
  now = Date.now(),
): BlunderPosition[] {
  return positions
    .filter((p) => matchesSource(p, opts.source, stats, opts.threshold))
    .map((p) => ({ p, priority: linePriority(stats[p.id], now), r: rng() }))
    .sort((a, b) => b.priority - a.priority || a.r - b.r)
    .slice(0, opts.size)
    .map((x) => x.p);
}

export interface PoolSummary {
  total: number;
  /** The analyzed user's game move was a blunder. */
  mine: number;
  /** Their opponent's game move was a blunder. */
  theirs: number;
  /** The game move was fine. */
  calm: number;
  missed: number;
  unseen: number;
}

export function summarizePool(
  positions: BlunderPosition[],
  stats: Record<string, LineStats>,
  threshold: number,
): PoolSummary {
  const s: PoolSummary = { total: positions.length, mine: 0, theirs: 0, calm: 0, missed: 0, unseen: 0 };
  for (const p of positions) {
    if (!playedBlunder(p, threshold)) s.calm++;
    else if (p.byUser) s.mine++;
    else s.theirs++;
    const st = stats[p.id];
    if (!st) s.unseen++;
    else if (isWeak(st)) s.missed++;
  }
  return s;
}

export const isRatedPosition = (p: BlunderPosition) => p.source === 'rated';

/** Lichess rating of the player who had to move in the game. */
export function moverRating(p: BlunderPosition): number | undefined {
  return p.color === 'white' ? p.game.whiteRating : p.game.blackRating;
}

export interface BlunderRating {
  rating: number;
  /** Rated answers so far. */
  count: number;
}

export const DEFAULT_RATING = 1500;
/** Rated positions come from players this far above your rating. */
export const RATED_BAND = { above: 100, upTo: 300 } as const;
/** A position where the player handled things fine counts as this much easier than their rating. */
export const CALM_DISCOUNT = 300;
/** Rating changes faster for the first answers, so a starting guess settles quickly. */
export const PROVISIONAL_ANSWERS = 30;

export function ratedBand(rating: number): [number, number] {
  return [rating + RATED_BAND.above, rating + RATED_BAND.upTo];
}

/** How hard a position is: its mover's rating if they blundered there, a bit less if they didn't. */
export function positionDifficulty(p: BlunderPosition, threshold: number): number {
  const base = moverRating(p) ?? DEFAULT_RATING;
  return playedBlunder(p, threshold) ? base : base - CALM_DISCOUNT;
}

/** Elo update for one answer: like a game against the position. */
export function applyRatedResult(r: BlunderRating, difficulty: number, safe: boolean): { next: BlunderRating; delta: number } {
  const k = r.count < PROVISIONAL_ANSWERS ? 40 : 20;
  const expected = 1 / (1 + 10 ** ((difficulty - r.rating) / 400));
  const delta = Math.round(k * ((safe ? 1 : 0) - expected));
  return { next: { rating: r.rating + delta, count: r.count + 1 }, delta };
}

function inBand(p: BlunderPosition, rating: number): boolean {
  const r = moverRating(p);
  const [lo, hi] = ratedBand(rating);
  return r !== undefined && r >= lo && r <= hi;
}

const unseenRated = (positions: BlunderPosition[], stats: Record<string, LineStats>) =>
  positions.filter((p) => isRatedPosition(p) && !stats[p.id] && moverRating(p) !== undefined);

/** Rated positions you haven't tried yet whose players are in your band. */
export function countReady(positions: BlunderPosition[], stats: Record<string, LineStats>, rating: number): number {
  return unseenRated(positions, stats).filter((p) => inBand(p, rating)).length;
}

/**
 * The next rated position: a random untried one from your band. With `nearestIfNone`, falls back to the
 * untried position closest to the band, for when no games at that level could be found.
 */
export function pickRated(
  positions: BlunderPosition[],
  stats: Record<string, LineStats>,
  rating: number,
  served: Set<string>,
  nearestIfNone = false,
  rng: () => number = Math.random,
): BlunderPosition | null {
  const fresh = unseenRated(positions, stats).filter((p) => !served.has(p.id));
  const band = fresh.filter((p) => inBand(p, rating));
  if (band.length) return band[Math.floor(rng() * band.length)];
  if (!nearestIfNone || !fresh.length) return null;
  const target = rating + (RATED_BAND.above + RATED_BAND.upTo) / 2;
  return fresh.reduce((a, b) => (Math.abs(moverRating(b)! - target) < Math.abs(moverRating(a)! - target) ? b : a));
}

const playableGame = (g: LichessGame, analyzed: Record<string, unknown>) =>
  !analyzed[g.id] && g.variant === 'standard' && !g.initialFen && g.rated !== false && g.moves.split(' ').length >= 20;

/**
 * Games from an arena worth analyzing: standard, rated, long enough, not analyzed before, with at least one player
 * in the rating band. Shuffled, so consecutive positions come from different players.
 */
export function selectArenaGames(
  games: LichessGame[],
  analyzed: Record<string, unknown>,
  band: [number, number],
  rng: () => number = Math.random,
): LichessGame[] {
  const ok = games.filter(
    (g) =>
      playableGame(g, analyzed) &&
      [g.players.white.rating, g.players.black.rating].some((r) => r !== undefined && r >= band[0] && r <= band[1]),
  );
  return shuffle(ok, rng);
}

/** Playable games whose stronger player is closest to `target`, closest first. */
export function nearestGames(games: LichessGame[], analyzed: Record<string, unknown>, target: number): LichessGame[] {
  const strongest = (g: LichessGame) => Math.max(g.players.white.rating ?? 0, g.players.black.rating ?? 0);
  return games
    .filter((g) => playableGame(g, analyzed))
    .sort((a, b) => Math.abs(strongest(a) - target) - Math.abs(strongest(b) - target));
}
