import type { Chapter, Line } from './study';
import type { LineStats } from './trainer';

/** A line stops being "weak" after this many perfect runs in a row. */
export const MASTERED_STREAK = 2;

export interface LineOutcome {
  failed: boolean;
  mistakes: number;
  missed: number[];
}

export function updateStats(prev: LineStats | undefined, outcome: LineOutcome, now = Date.now()): LineStats {
  const p = prev ?? { attempts: 0, failures: 0, lastSeen: 0, lastFailed: false };
  const misses = { ...p.misses };
  for (const ply of new Set(outcome.missed)) misses[ply] = (misses[ply] ?? 0) + 1;
  return {
    attempts: p.attempts + 1,
    failures: p.failures + (outcome.failed ? 1 : 0),
    lastSeen: now,
    lastFailed: outcome.failed,
    streak: outcome.failed ? 0 : streakOf(p) + 1,
    mistakes: (p.mistakes ?? 0) + outcome.mistakes,
    misses,
  };
}

// Stats saved before streaks were tracked only know whether the last run failed.
const streakOf = (s: LineStats) => s.streak ?? (s.lastFailed || s.attempts === 0 ? 0 : 1);

export function isWeak(s: LineStats): boolean {
  return s.failures > 0 && streakOf(s) < MASTERED_STREAK;
}

/** The ply index missed most often, if any. */
export function mostMissedPly(s: LineStats): number | undefined {
  let best: number | undefined;
  let bestCount = 0;
  for (const [ply, count] of Object.entries(s.misses ?? {})) {
    if (count > bestCount) {
      best = Number(ply);
      bestCount = count;
    }
  }
  return best;
}

function parseLineId(lineId: string): { chapterId: string; path: string[] } {
  const sep = lineId.indexOf(':');
  return { chapterId: lineId.slice(0, sep), path: lineId.slice(sep + 1).split(' ').filter(Boolean) };
}

/**
 * Finds the line a stats key refers to. Keys of depth-limited lines are prefixes of full lines,
 * so those are rebuilt by cutting a matching full line to the same length.
 */
export function findLine(chapters: Chapter[], lineId: string): { chapter: Chapter; line: Line } | null {
  const { chapterId, path } = parseLineId(lineId);
  const chapter = chapters.find((c) => c.id === chapterId);
  if (!chapter || !path.length) return null;
  for (const line of chapter.lines) {
    if (line.moves.length < path.length || !path.every((uci, i) => line.moves[i].uci === uci)) continue;
    if (line.moves.length === path.length) return { chapter, line };
    return { chapter, line: { id: lineId, chapterId, moves: line.moves.slice(0, path.length) } };
  }
  return null;
}

export interface WeakLine {
  chapter: Chapter;
  line: Line;
  stats: LineStats;
  missedPly?: number;
}

/** Weak lines, worst first: no recent perfect run, then highest miss rate, then most misses. */
export function weakLines(chapters: Chapter[], stats: Record<string, LineStats>): WeakLine[] {
  const out: WeakLine[] = [];
  for (const [id, s] of Object.entries(stats)) {
    if (!isWeak(s)) continue;
    const found = findLine(chapters, id);
    if (found) out.push({ ...found, stats: s, missedPly: mostMissedPly(s) });
  }
  const rate = (s: LineStats) => s.failures / s.attempts;
  return out.sort(
    (a, b) =>
      streakOf(a.stats) - streakOf(b.stats) ||
      rate(b.stats) - rate(a.stats) ||
      b.stats.failures - a.stats.failures ||
      b.stats.lastSeen - a.stats.lastSeen,
  );
}

/** How many of the study's full lines have been played at least once (at any depth). */
export function practicedCount(chapters: Chapter[], stats: Record<string, LineStats>): number {
  const keys = Object.keys(stats);
  let n = 0;
  for (const chapter of chapters) {
    for (const line of chapter.lines) {
      if (keys.some((k) => line.id === k || line.id.startsWith(`${k} `))) n++;
    }
  }
  return n;
}
