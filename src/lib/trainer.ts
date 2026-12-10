import { type Chapter, type Color, type Line, type LineMove, truncateLines } from './study';

export type SideSetting = 'auto' | 'white' | 'black' | 'both';
export type OrderSetting = 'study' | 'random' | 'weakest';
export type PlayerSide = Color | 'both';

export interface SessionLine {
  line: Line;
  chapter: Chapter;
  side: PlayerSide;
}

export interface LineStats {
  attempts: number;
  failures: number;
  lastSeen: number;
  lastFailed: boolean;
  /** Perfect runs in a row since the last miss. */
  streak?: number;
  /** Total wrong moves over all attempts. */
  mistakes?: number;
  /** How often each move (by ply index) was missed or needed a hint. */
  misses?: Record<string, number>;
}

export function resolveSide(setting: SideSetting, chapter: Chapter): PlayerSide {
  return setting === 'auto' ? chapter.orientation : setting;
}

export function isUserMove(side: PlayerSide, move: LineMove): boolean {
  return side === 'both' || move.color === side;
}

export function buildSessionLines(
  chapters: Chapter[],
  opts: { side: SideSetting; maxPly: number },
): SessionLine[] {
  const out: SessionLine[] = [];
  for (const chapter of chapters) {
    const side = resolveSide(opts.side, chapter);
    for (const line of truncateLines(chapter.lines, opts.maxPly)) {
      if (line.moves.some((m) => isUserMove(side, m))) out.push({ line, chapter, side });
    }
  }
  return out;
}

export function shuffle<T>(items: T[], rng: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Higher = should be practised sooner. Unseen lines and recently failed lines come first. */
export function linePriority(stats: LineStats | undefined, now = Date.now()): number {
  if (!stats || stats.attempts === 0) return 2;
  const failRate = stats.failures / stats.attempts;
  const daysSince = Math.max(0, (now - stats.lastSeen) / 86_400_000);
  return (stats.lastFailed ? 1.5 : 0) + failRate + Math.min(daysSince / 30, 0.5);
}

export function orderLines(
  lines: SessionLine[],
  order: OrderSetting,
  stats: Record<string, LineStats> = {},
  rng: () => number = Math.random,
): SessionLine[] {
  if (order === 'study') return [...lines];
  const shuffled = shuffle(lines, rng);
  if (order === 'random') return shuffled;
  const now = Date.now();
  return shuffled
    .map((l) => ({ l, p: linePriority(stats[l.line.id], now) }))
    .sort((a, b) => b.p - a.p)
    .map((x) => x.l);
}

export type Verdict = 'correct' | 'alternative' | 'wrong';

export function judgeMove(expected: LineMove, uci: string): Verdict {
  if (uci === expected.uci) return 'correct';
  if (expected.options.some((o) => o.uci === uci)) return 'alternative';
  return 'wrong';
}

export type Feedback =
  | { kind: 'correct'; san: string; seq: number }
  | { kind: 'wrong'; uci: string; seq: number }
  | { kind: 'alternative'; san: string; uci: string; seq: number }
  | { kind: 'complete'; perfect: boolean; seq: number };

export interface LineResult {
  mistakes: number;
  hints: number;
  completed: boolean;
  /** Ply indexes of moves that were played wrong or needed a hint. */
  missed: number[];
}

export interface TrainerState {
  queue: SessionLine[];
  index: number;
  /** Number of moves of the current line already played. */
  ply: number;
  /** Position shown on the board; can be behind `ply` while reviewing. */
  viewPly: number;
  /** Wrong attempts on the move currently expected. */
  mistakes: number;
  hint: 0 | 1 | 2;
  feedback: Feedback | null;
  seq: number;
  results: Record<string, LineResult>;
  finished: boolean;
  startedAt: number;
  finishedAt?: number;
}

export type TrainerAction =
  | { type: 'userMove'; uci: string; revealAfter: number }
  | { type: 'autoMove' }
  | { type: 'hint' }
  | { type: 'view'; ply: number }
  | { type: 'practiceFromView' }
  | { type: 'restartLine' }
  | { type: 'goto'; index: number }
  | { type: 'reset'; queue: SessionLine[] };

export function initTrainer(queue: SessionLine[], now = Date.now()): TrainerState {
  return {
    queue,
    index: 0,
    ply: 0,
    viewPly: 0,
    mistakes: 0,
    hint: 0,
    feedback: null,
    seq: 0,
    results: {},
    finished: queue.length === 0,
    startedAt: now,
  };
}

export function currentLine(state: TrainerState): SessionLine | undefined {
  return state.queue[state.index];
}

export function expectedMove(state: TrainerState): LineMove | undefined {
  return currentLine(state)?.line.moves[state.ply];
}

export function isLineComplete(state: TrainerState): boolean {
  const cur = currentLine(state);
  return !!cur && state.ply >= cur.line.moves.length;
}

export function isUserTurn(state: TrainerState): boolean {
  const cur = currentLine(state);
  const move = expectedMove(state);
  return !!cur && !!move && !state.finished && state.viewPly === state.ply && isUserMove(cur.side, move);
}

export function isAutoTurn(state: TrainerState): boolean {
  const cur = currentLine(state);
  const move = expectedMove(state);
  return !!cur && !!move && !state.finished && state.viewPly === state.ply && !isUserMove(cur.side, move);
}

export function lineResult(state: TrainerState, id: string): LineResult {
  return state.results[id] ?? { mistakes: 0, hints: 0, completed: false, missed: [] };
}

const addPly = (plies: number[], ply: number) => (plies.includes(ply) ? plies : [...plies, ply]);

function withResult(state: TrainerState, patch: (r: LineResult) => LineResult): Record<string, LineResult> {
  const id = currentLine(state)!.line.id;
  return { ...state.results, [id]: patch(lineResult(state, id)) };
}

function advance(state: TrainerState): TrainerState {
  const cur = currentLine(state)!;
  const move = cur.line.moves[state.ply];
  const ply = state.ply + 1;
  const seq = state.seq + 1;
  const base = { ...state, ply, viewPly: ply, mistakes: 0, hint: 0 as const, seq };
  if (ply >= cur.line.moves.length) {
    const results = withResult(state, (r) => ({ ...r, completed: true }));
    const r = results[cur.line.id];
    return { ...base, results, feedback: { kind: 'complete', perfect: r.mistakes === 0 && r.hints === 0, seq } };
  }
  if (isUserMove(cur.side, move)) return { ...base, feedback: { kind: 'correct', san: move.san, seq } };
  return { ...base, feedback: state.feedback };
}

function resetLine(state: TrainerState, index: number): TrainerState {
  return { ...state, index, ply: 0, viewPly: 0, mistakes: 0, hint: 0, feedback: null, seq: state.seq + 1 };
}

export function trainerReducer(state: TrainerState, action: TrainerAction): TrainerState {
  switch (action.type) {
    case 'userMove': {
      if (!isUserTurn(state)) return state;
      const move = expectedMove(state)!;
      const verdict = judgeMove(move, action.uci);
      const seq = state.seq + 1;
      if (verdict === 'correct') return advance(state);
      if (verdict === 'alternative') {
        const san = move.options.find((o) => o.uci === action.uci)!.san;
        return { ...state, seq, feedback: { kind: 'alternative', san, uci: action.uci, seq } };
      }
      const mistakes = state.mistakes + 1;
      const reveal = action.revealAfter > 0 && mistakes >= action.revealAfter;
      return {
        ...state,
        seq,
        mistakes,
        hint: reveal ? 2 : state.hint,
        results: withResult(state, (r) => ({ ...r, mistakes: r.mistakes + 1, missed: addPly(r.missed, state.ply) })),
        feedback: { kind: 'wrong', uci: action.uci, seq },
      };
    }
    case 'autoMove':
      return isAutoTurn(state) ? advance(state) : state;
    case 'hint': {
      if (!isUserTurn(state) || state.hint === 2) return state;
      return {
        ...state,
        hint: (state.hint + 1) as 1 | 2,
        // Count moves that needed help, not individual presses.
        results:
          state.hint === 0
            ? withResult(state, (r) => ({ ...r, hints: r.hints + 1, missed: addPly(r.missed, state.ply) }))
            : state.results,
      };
    }
    case 'view': {
      if (!currentLine(state)) return state;
      const viewPly = Math.max(0, Math.min(state.ply, action.ply));
      return viewPly === state.viewPly ? state : { ...state, viewPly };
    }
    case 'practiceFromView': {
      if (state.viewPly >= state.ply) return state;
      return { ...state, ply: state.viewPly, mistakes: 0, hint: 0, feedback: null, seq: state.seq + 1 };
    }
    case 'restartLine':
      return currentLine(state) ? resetLine(state, state.index) : state;
    case 'goto': {
      if (action.index < 0) return state;
      if (action.index >= state.queue.length) {
        return { ...state, finished: true, finishedAt: state.finishedAt ?? Date.now() };
      }
      return { ...resetLine(state, action.index), finished: false };
    }
    case 'reset':
      return initTrainer(action.queue);
  }
}

export interface SessionSummary {
  total: number;
  completed: number;
  perfect: number;
  failed: SessionLine[];
  skipped: number;
  mistakes: number;
  hints: number;
  accuracy: number;
  elapsedMs: number;
}

export function summarize(state: TrainerState, now = Date.now()): SessionSummary {
  let completed = 0;
  let perfect = 0;
  let mistakes = 0;
  let hints = 0;
  let userMoves = 0;
  const failed: SessionLine[] = [];
  for (const sl of state.queue) {
    const r = state.results[sl.line.id];
    if (!r?.completed) continue;
    completed++;
    mistakes += r.mistakes;
    hints += r.hints;
    userMoves += sl.line.moves.filter((m) => isUserMove(sl.side, m)).length;
    if (r.mistakes === 0 && r.hints === 0) perfect++;
    else failed.push(sl);
  }
  return {
    total: state.queue.length,
    completed,
    perfect,
    failed,
    skipped: state.queue.length - completed,
    mistakes,
    hints,
    accuracy: userMoves ? userMoves / (userMoves + mistakes) : 1,
    elapsedMs: (state.finishedAt ?? now) - state.startedAt,
  };
}
