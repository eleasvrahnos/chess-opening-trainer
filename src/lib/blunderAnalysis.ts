import { useSyncExternalStore } from 'react';
import {
  BLUNDER_THRESHOLDS,
  type BlunderPosition,
  type CandidateOptions,
  DEFAULT_RATING,
  type GamePly,
  type MoveEval,
  bestWin,
  countReady,
  findCandidates,
  moveLoss,
  nearestGames,
  negate,
  ratedBand,
  replaySan,
  safeMoves,
  selectArenaGames,
  sortMoves,
  terminalScore,
  toMoveEvals,
  withMove,
} from './blunders';
import { positionFromFen } from './chess';
import { type Engine, type Score, createBrowserEngine } from './engine';
import {
  type GameSpeed,
  type LichessGame,
  LichessError,
  fetchFinishedArenas,
  fetchUserGames,
  isNetworkError,
  streamArenaGames,
} from './lichess';
import type { Color } from './study';
import {
  ARENA_USER,
  loadAnalyzedGames,
  loadBlunderPositions,
  loadBlunderRating,
  loadBlunderStats,
  markGameAnalyzed,
  saveBlunderPositions,
} from './storage';

export interface AnalysisOptions extends CandidateOptions {
  /** Node budget for the quick pass over every position. */
  quickNodes: number;
  /** Node budget for the top moves of a candidate position. */
  deepNodes: number;
  /** Node budget for checking a single move (the game move, or a move tried in training). */
  moveNodes: number;
  multiPv: number;
  /** A position only counts as normal if at least this many moves are safe even on the strictest setting. */
  minSafeMoves: number;
  /** Only look for positions where these sides are to move (all sides if unset). */
  colors?: Color[];
}

export const ANALYSIS: AnalysisOptions = {
  minPly: 8,
  band: [25, 85],
  candidateLoss: 8,
  maxBlunders: 6,
  calmPerGame: 1,
  quickNodes: 25_000,
  deepNodes: 600_000,
  moveNodes: 250_000,
  multiPv: 5,
  minSafeMoves: 3,
};

const STRICTEST = BLUNDER_THRESHOLDS.strict;

/** Evaluates one move in a position, from the mover's point of view. */
export async function evaluateMove(
  engine: Engine,
  fen: string,
  uci: string,
  nodes = ANALYSIS.moveNodes,
  signal?: AbortSignal,
): Promise<MoveEval | null> {
  const lines = await engine.search(fen, { nodes, searchMoves: [uci] }, signal);
  return toMoveEvals(fen, lines).find((m) => m.uci === uci) ?? null;
}

function playerName(p: LichessGame['players']['white']): string {
  return p.user?.name ?? (p.aiLevel ? `Stockfish level ${p.aiLevel}` : 'Anonymous');
}

function userColorIn(game: LichessGame, username: string): Color | undefined {
  const id = username.toLowerCase();
  if (game.players.white.user?.id === id) return 'white';
  if (game.players.black.user?.id === id) return 'black';
  return undefined;
}

/** White's-view evaluation of each position: Lichess' own analysis where present, then terminal positions. */
function knownEvals(game: LichessGame, plies: GamePly[], finalFen: string): (Score | undefined)[] {
  const evals: (Score | undefined)[] = new Array(plies.length + 1).fill(undefined);
  game.analysis?.forEach((a, i) => {
    if (i + 1 > plies.length) return;
    if (a.mate !== undefined) evals[i + 1] = { mate: a.mate };
    else if (a.eval !== undefined) evals[i + 1] = { cp: a.eval };
  });
  for (let i = 0; i <= plies.length; i++) {
    const t = terminalScore(fenAt(plies, finalFen, i));
    if (t) evals[i] = whiteView(t, sideToMove(i));
  }
  return evals;
}

const sideToMove = (ply: number): Color => (ply % 2 ? 'black' : 'white');
const fenAt = (plies: GamePly[], finalFen: string, i: number) => (i < plies.length ? plies[i].fenBefore : finalFen);
const whiteView = (s: Score, toMove: Color): Score => (toMove === 'white' ? s : negate(s));

/** Finds normal positions where someone blundered (plus a calm one) in a single game. */
export async function analyzeGame(
  engine: Engine,
  game: LichessGame,
  username: string,
  signal?: AbortSignal,
  opts: AnalysisOptions = ANALYSIS,
): Promise<BlunderPosition[]> {
  if (game.variant !== 'standard' || game.initialFen) return [];
  const { plies, finalFen } = replaySan(game.moves);
  if (plies.length <= opts.minPly) return [];
  const userColor = userColorIn(game, username);

  const evals = knownEvals(game, plies, finalFen);
  await engine.newGame();
  for (let i = opts.minPly; i <= plies.length; i++) {
    if (evals[i]) continue;
    const [line] = await engine.search(fenAt(plies, finalFen, i), { nodes: opts.quickNodes }, signal);
    if (line) evals[i] = whiteView(line.score, sideToMove(i));
  }

  const found: BlunderPosition[] = [];
  const preferColor = userColor ?? (opts.colors?.length === 1 ? opts.colors[0] : undefined);
  const candidates = findCandidates(plies, evals, opts, preferColor).filter(
    (c) => !opts.colors || opts.colors.includes(plies[c.ply].color),
  );
  for (const cand of candidates) {
    const p = plies[cand.ply];
    const pos = positionFromFen(p.fenBefore);
    if (!pos) continue;
    let legal = 0;
    for (const dests of pos.allDests().values()) legal += dests.size();
    if (legal < opts.minSafeMoves) continue;

    const lines = await engine.search(p.fenBefore, { nodes: opts.deepNodes, multiPv: Math.min(opts.multiPv, legal) }, signal);
    let moves = sortMoves(toMoveEvals(p.fenBefore, lines));
    if (!moves.some((m) => m.uci === p.uci)) {
      const played = await evaluateMove(engine, p.fenBefore, p.uci, opts.moveNodes, signal);
      if (played) moves = withMove(moves, played);
    }

    const best = bestWin(moves);
    const loss = moveLoss(moves, p.uci);
    if (loss === undefined || best < opts.band[0] || best > opts.band[1]) continue;
    if (safeMoves(moves, STRICTEST).length < opts.minSafeMoves) continue;
    if (cand.kind === 'blunder' ? loss < STRICTEST : loss >= 5) continue;

    found.push({
      id: `${game.id}:${p.ply}`,
      fen: p.fenBefore,
      ply: p.ply,
      color: p.color,
      moveNumber: p.moveNumber,
      lastMove: plies[p.ply - 1]?.uci,
      game: {
        id: game.id,
        white: playerName(game.players.white),
        black: playerName(game.players.black),
        whiteRating: game.players.white.rating,
        blackRating: game.players.black.rating,
        playedAt: game.createdAt,
        speed: game.speed,
        userColor,
      },
      played: { uci: p.uci, san: p.san },
      byUser: !!userColor && p.color === userColor,
      kind: cand.kind,
      moves,
      analyzedAt: Date.now(),
    });
  }
  return found;
}

/** A tiny observable value for job progress, readable from React with useSyncExternalStore. */
function observable<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
      listeners.forEach((l) => l());
    },
    use: () => useSyncExternalStore(subscribe, () => value),
  };
}

function describeError(e: unknown): string {
  if (isNetworkError(e)) return "Couldn't reach Lichess. Check your connection and try again.";
  if (e instanceof LichessError || e instanceof Error) return e.message;
  return String(e);
}

// ---------- Your own games ----------

export type AnalysisJob =
  | { status: 'idle' }
  | { status: 'fetching'; username: string }
  | { status: 'analyzing'; username: string; done: number; total: number; found: number }
  | {
      status: 'finished';
      username: string;
      analyzed: number;
      total: number;
      found: number;
      cancelled?: boolean;
      error?: string;
    };

const ownJob = observable<AnalysisJob>({ status: 'idle' });
let ownController: AbortController | null = null;

export const useAnalysisJob = ownJob.use;

export function isAnalysisRunning(j: AnalysisJob = ownJob.get()): boolean {
  return j.status === 'fetching' || j.status === 'analyzing';
}

/**
 * Downloads the user's newest games that haven't been analyzed yet and analyzes them one by one on this device.
 * Keeps running while the app is open, even when switching pages; each game is saved as soon as it's done.
 */
export async function startAnalysis(opts: { username: string; games: number; speeds: GameSpeed[] }): Promise<void> {
  if (isAnalysisRunning()) return;
  const username = opts.username.trim();
  const ctrl = new AbortController();
  ownController = ctrl;
  ownJob.set({ status: 'fetching', username });
  let engine: Engine | null = null;
  let analyzed = 0;
  let found = 0;
  let total = 0;
  try {
    const done = await loadAnalyzedGames();
    const doneForUser = Object.values(done).filter((g) => g.user === username.toLowerCase()).length;
    // Ask for enough games to get past the ones already analyzed.
    const games = await fetchUserGames(username, { max: Math.min(opts.games + doneForUser, 300), speeds: opts.speeds });
    const todo = games.filter((g) => !done[g.id] && g.variant === 'standard' && !g.initialFen).slice(0, opts.games);
    total = todo.length;
    if (ctrl.signal.aborted) throw ctrl.signal.reason;
    ownJob.set({ status: 'analyzing', username, done: 0, total, found });
    if (todo.length) engine = createBrowserEngine();
    for (const game of todo) {
      const positions = await analyzeGame(engine!, game, username, ctrl.signal);
      await saveBlunderPositions(positions);
      await markGameAnalyzed(game.id, { user: username.toLowerCase(), analyzedAt: Date.now(), found: positions.length });
      analyzed++;
      found += positions.length;
      ownJob.set({ status: 'analyzing', username, done: analyzed, total, found });
    }
    ownJob.set({ status: 'finished', username, analyzed, total, found });
  } catch (e) {
    const cancelled = ctrl.signal.aborted;
    ownJob.set({ status: 'finished', username, analyzed, total, found, cancelled, error: cancelled ? undefined : describeError(e) });
  } finally {
    engine?.terminate();
    if (ownController === ctrl) ownController = null;
  }
}

export function cancelAnalysis() {
  ownController?.abort();
}

// ---------- Rated practice: other players' games ----------

/** Keep this many untried positions from your rating band ready, so practice never waits. */
export const RATED_READY_TARGET = 12;
/** Start analyzing more once fewer than this many are left. */
export const RATED_LOW_WATER = 6;
/** Arenas to download per run at most, to go easy on Lichess. */
const MAX_ARENAS_PER_RUN = 4;

export type RatedJob =
  | { status: 'idle' }
  | { status: 'running'; step: string; ready: number; analyzed: number }
  | { status: 'done'; ready: number; analyzed: number; exhausted?: boolean; error?: string };

const ratedJob = observable<RatedJob>({ status: 'idle' });
let ratedController: AbortController | null = null;
let ratedStarting = false;

export const useRatedJob = ratedJob.use;

export function isRatedRunning(j: RatedJob = ratedJob.get()): boolean {
  return j.status === 'running';
}

async function readyCount(): Promise<{ ready: number; rating: number }> {
  const [positions, stats, r] = await Promise.all([loadBlunderPositions(), loadBlunderStats(), loadBlunderRating()]);
  const rating = r?.rating ?? DEFAULT_RATING;
  return { ready: countReady(positions, stats, rating), rating };
}

/**
 * Makes sure fresh rated positions are on the way. Analyzes new games when the buffer runs low, or at least
 * `minNewGames` new games (so every session brings in games you've never seen). Safe to call often.
 */
export async function ensureRatedPositions(opts: { speeds: GameSpeed[]; minNewGames?: number }): Promise<void> {
  if (isRatedRunning() || ratedStarting) return;
  ratedStarting = true;
  try {
    const { ready } = await readyCount();
    if (!opts.minNewGames && ready >= RATED_LOW_WATER) return;
    void topUpRated(opts.speeds, opts.minNewGames ?? 0);
  } finally {
    ratedStarting = false;
  }
}

export function cancelRated() {
  ratedController?.abort();
}

/**
 * Downloads games from Lichess' recent rated arenas where a player is in your band, and analyzes them until enough
 * positions are ready. Arena games stream in (Lichess sends about 25 a second), so analysis starts with the first
 * suitable game instead of waiting for the whole download. Works while you practice.
 */
async function topUpRated(speeds: GameSpeed[], minNewGames: number): Promise<void> {
  const ctrl = new AbortController();
  ratedController = ctrl;
  let analyzed = 0;
  let ready = 0;
  let rating = DEFAULT_RATING;
  const running = (step: string) => ratedJob.set({ status: 'running', step, ready, analyzed });
  // Marked as running before the first await, so a second call can't start a parallel run.
  running('Looking for recent Lichess arenas…');
  let engine: Engine | null = null;

  // Games from the arena being downloaded, waiting to be analyzed.
  const queue: LichessGame[] = [];
  const fetched: LichessGame[] = [];
  let streaming = false;
  let streamError: unknown = null;
  let wake: (() => void) | null = null;
  const notify = () => {
    wake?.();
    wake = null;
  };
  const nextGame = async (): Promise<LichessGame | null> => {
    while (!queue.length && streaming) await new Promise<void>((r) => (wake = r));
    return queue.shift() ?? null;
  };

  try {
    const arenas = (await fetchFinishedArenas()).filter(
      (a) => a.rated && a.variant.key === 'standard' && speeds.includes(a.perf.key as GameSpeed),
    );
    const tried = new Set<string>();
    let widened = false;
    for (;;) {
      ({ ready, rating } = await readyCount());
      if (ready >= RATED_READY_TARGET && analyzed >= minNewGames) break;
      const [lo, hi] = ratedBand(rating);
      const game = await nextGame();
      if (!game) {
        if (streamError) throw streamError;
        const analyzedGames = await loadAnalyzedGames();
        // Rating-capped arenas (e.g. "≤1700 Blitz") can't have players above the cap.
        const arena = arenas.find((a) => !tried.has(a.id) && (a.maxRating?.rating ?? Infinity) >= lo && (a.minRating?.rating ?? 0) <= hi);
        if (arena && tried.size < MAX_ARENAS_PER_RUN) {
          tried.add(arena.id);
          running(`Downloading games from ${arena.fullName}…`);
          streaming = true;
          void streamArenaGames(
            arena.id,
            (g) => {
              fetched.push(g);
              if (selectArenaGames([g], analyzedGames, [lo, hi]).length) {
                queue.push(g);
                notify();
              }
              return !ctrl.signal.aborted && ratedController === ctrl;
            },
          )
            .catch((e: unknown) => {
              streamError = e;
            })
            .finally(() => {
              streaming = false;
              notify();
            });
          continue;
        }
        if (!widened) {
          // Nobody in your band played recently (common at the extremes): take the closest-rated games instead.
          widened = true;
          queue.push(...nearestGames(fetched, analyzedGames, (lo + hi) / 2).slice(0, RATED_READY_TARGET));
          continue;
        }
        ratedJob.set({ status: 'done', ready, analyzed, exhausted: true });
        return;
      }

      if (ctrl.signal.aborted) throw ctrl.signal.reason;
      running(`Analyzing ${playerName(game.players.white)} vs ${playerName(game.players.black)}…`);
      engine ??= createBrowserEngine();
      // Only the in-band player's positions are useful now (both players for widened games). A calm position
      // (no blunder played) comes from every third game only, so most rated positions hide a real trap.
      const inBand = (['white', 'black'] as const).filter((c) => {
        const r = game.players[c].rating;
        return r !== undefined && r >= lo && r <= hi;
      });
      const opts = { ...ANALYSIS, colors: inBand.length ? inBand : undefined, calmPerGame: analyzed % 3 === 0 ? 1 : 0 };
      const positions = (await analyzeGame(engine, game, '', ctrl.signal, opts)).map((p) => ({
        ...p,
        source: 'rated' as const,
      }));
      await saveBlunderPositions(positions);
      await markGameAnalyzed(game.id, { user: ARENA_USER, analyzedAt: Date.now(), found: positions.length });
      analyzed++;
    }
    ratedJob.set({ status: 'done', ready, analyzed });
  } catch (e) {
    ratedJob.set({ status: 'done', ready, analyzed, error: ctrl.signal.aborted ? undefined : describeError(e) });
  } finally {
    engine?.terminate();
    // Stops the download: the stream callback checks this.
    if (ratedController === ctrl) ratedController = null;
  }
}

