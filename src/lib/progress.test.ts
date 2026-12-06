import { describe, expect, it } from 'vitest';
import { findLine, isWeak, practicedCount, updateStats, weakLines } from './progress';
import { lineToSan, parseStudy } from './study';
import type { LineStats } from './trainer';

const chapters = parseStudy(
  `[Event "Rep: Italian"]
[ChapterURL "https://lichess.org/study/AbCdEfGh/italian1"]

1. e4 e5 2. Nf3 Nc6 (2... d6 3. d4) 3. Bc4 *`,
  { id: 's', source: 'file' },
).chapters;
const [main, side] = chapters[0].lines;

describe('updateStats', () => {
  it('counts attempts, misses per move, and perfect streaks', () => {
    let s = updateStats(undefined, { failed: true, mistakes: 2, missed: [2, 4] }, 1);
    s = updateStats(s, { failed: true, mistakes: 1, missed: [4] }, 2);
    expect(s).toMatchObject({ attempts: 2, failures: 2, mistakes: 3, streak: 0, lastSeen: 2, misses: { 2: 1, 4: 2 } });
    expect(isWeak(s)).toBe(true);
    s = updateStats(s, { failed: false, mistakes: 0, missed: [] });
    expect(isWeak(s)).toBe(true);
    s = updateStats(s, { failed: false, mistakes: 0, missed: [] });
    expect(s.streak).toBe(2);
    expect(isWeak(s)).toBe(false);
  });
});

describe('findLine', () => {
  it('resolves full and depth-limited line ids', () => {
    expect(findLine(chapters, main.id)?.line).toBe(main);
    const short = findLine(chapters, 'italian1:e2e4 e7e5 g1f3');
    expect(short && lineToSan(short.line.moves)).toBe('1. e4 e5 2. Nf3');
    expect(findLine(chapters, 'italian1:d2d4')).toBeNull();
    expect(findLine(chapters, 'nope:e2e4')).toBeNull();
  });
});

describe('weakLines', () => {
  it('lists only weak lines, worst first, with the most-missed move', () => {
    const stats: Record<string, LineStats> = {
      [main.id]: { attempts: 4, failures: 1, lastSeen: 1, lastFailed: true, streak: 0, misses: { 4: 1 } },
      [side.id]: { attempts: 2, failures: 2, lastSeen: 1, lastFailed: true, streak: 0, misses: { 2: 1, 4: 2 } },
      'italian1:e2e4': { attempts: 3, failures: 1, lastSeen: 1, lastFailed: false, streak: 2 },
      'gone:e2e4': { attempts: 1, failures: 1, lastSeen: 1, lastFailed: true },
    };
    expect(weakLines(chapters, stats).map((w) => [w.line.id, w.missedPly])).toEqual([
      [side.id, 4],
      [main.id, 4],
    ]);
    expect(practicedCount(chapters, stats)).toBe(2);
  });
});
