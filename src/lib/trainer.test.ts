import { describe, expect, it } from 'vitest';
import { parseStudy } from './study';
import {
  buildSessionLines,
  initTrainer,
  isAutoTurn,
  isUserTurn,
  orderLines,
  summarize,
  trainerReducer,
  type TrainerAction,
  type TrainerState,
} from './trainer';

const PGN = `[Event "Rep: Italian"]
[ChapterName "Italian"]
[Orientation "white"]

1. e4 e5 2. Nf3 Nc6 (2... d6 3. d4) 3. Bc4 *

[Event "Rep: Caro"]
[ChapterName "Caro"]
[Orientation "black"]

1. e4 c6 2. d4 d5 *
`;

const chapters = parseStudy(PGN, { id: 's', source: 'file' }).chapters;

const run = (state: TrainerState, ...actions: TrainerAction[]) => actions.reduce(trainerReducer, state);
const move = (uci: string): TrainerAction => ({ type: 'userMove', uci, revealAfter: 2 });
const auto: TrainerAction = { type: 'autoMove' };

describe('buildSessionLines', () => {
  it('uses chapter orientation for auto side and drops lines with no user moves', () => {
    const lines = buildSessionLines(chapters, { side: 'auto', maxPly: 0 });
    expect(lines.map((l) => [l.chapter.name, l.side, l.line.moves.length])).toEqual([
      ['Italian', 'white', 5],
      ['Italian', 'white', 5],
      ['Caro', 'black', 4],
    ]);
    // A 1-ply line only contains white's move, so black has nothing to play.
    expect(buildSessionLines(chapters, { side: 'black', maxPly: 1 })).toEqual([]);
  });
});

describe('orderLines', () => {
  const lines = buildSessionLines(chapters, { side: 'auto', maxPly: 0 });

  it('keeps study order or shuffles deterministically with a given rng', () => {
    expect(orderLines(lines, 'study')).toEqual(lines);
    const shuffled = orderLines(lines, 'random', {}, () => 0);
    expect(shuffled).toHaveLength(3);
    expect(new Set(shuffled)).toEqual(new Set(lines));
  });

  it('puts unseen and recently failed lines first', () => {
    const now = Date.now();
    const stats = {
      [lines[0].line.id]: { attempts: 5, failures: 0, lastSeen: now, lastFailed: false },
      [lines[1].line.id]: { attempts: 5, failures: 1, lastSeen: now, lastFailed: true },
    };
    expect(orderLines(lines, 'weakest', stats, () => 0.5).map((l) => l.line.id)).toEqual([
      lines[2].line.id,
      lines[1].line.id,
      lines[0].line.id,
    ]);
  });
});

describe('trainerReducer', () => {
  const white = () => initTrainer(buildSessionLines([chapters[0]], { side: 'white', maxPly: 0 }));

  it('accepts correct moves and lets the opponent reply automatically', () => {
    let s = white();
    expect(isUserTurn(s)).toBe(true);
    s = run(s, move('e2e4'));
    expect(s.ply).toBe(1);
    expect(s.feedback).toMatchObject({ kind: 'correct', san: 'e4' });
    expect(isAutoTurn(s)).toBe(true);
    s = run(s, auto, move('g1f3'), auto, move('f1c4'));
    expect(s.feedback).toMatchObject({ kind: 'complete', perfect: true });
    expect(s.results[s.queue[0].line.id]).toEqual({ mistakes: 0, hints: 0, completed: true, missed: [] });
  });

  it('counts wrong moves and reveals the answer after repeated mistakes', () => {
    let s = run(white(), move('d2d4'));
    expect(s).toMatchObject({ ply: 0, mistakes: 1, hint: 0, feedback: { kind: 'wrong' } });
    s = run(s, move('c2c4'));
    expect(s.hint).toBe(2);
    s = run(s, move('e2e4'), auto, { type: 'hint' });
    expect(s.results[s.queue[0].line.id].missed).toEqual([0, 2]);
    s = run(s, move('g1f3'), auto, move('f1c4'));
    expect(s.feedback).toMatchObject({ kind: 'complete', perfect: false });
  });

  it('treats other study moves as alternatives without penalty', () => {
    const both = initTrainer(buildSessionLines([chapters[0]], { side: 'both', maxPly: 0 }));
    const s = run(both, move('e2e4'), move('e7e5'), move('g1f3'), move('d7d6'));
    expect(s.feedback).toMatchObject({ kind: 'alternative', san: 'd6' });
    expect(s.mistakes).toBe(0);
    expect(s.ply).toBe(3);
  });

  it('ignores moves when it is not the user turn or while reviewing', () => {
    let s = run(white(), move('e2e4'));
    expect(run(s, move('e7e5'))).toBe(s);
    s = run(s, auto, { type: 'view', ply: 0 });
    expect(s.viewPly).toBe(0);
    expect(isUserTurn(s)).toBe(false);
    expect(run(s, move('g1f3'))).toBe(s);
  });

  it('navigates within played moves and can practise again from an earlier position', () => {
    let s = run(white(), move('e2e4'), auto, move('g1f3'), auto);
    s = run(s, { type: 'view', ply: 10 });
    expect(s.viewPly).toBe(4);
    s = run(s, { type: 'view', ply: 1 }, { type: 'practiceFromView' });
    expect(s).toMatchObject({ ply: 1, viewPly: 1 });
    expect(isAutoTurn(s)).toBe(true);
  });

  it('gives two levels of hints and counts one hinted move', () => {
    const s = run(white(), { type: 'hint' }, { type: 'hint' }, { type: 'hint' });
    expect(s.hint).toBe(2);
    expect(s.results[s.queue[0].line.id].hints).toBe(1);
  });

  it('moves between lines and finishes the session', () => {
    let s = run(white(), move('e2e4'), { type: 'goto', index: 1 });
    expect(s).toMatchObject({ index: 1, ply: 0, finished: false });
    s = run(s, { type: 'goto', index: 2 });
    expect(s.finished).toBe(true);
  });
});

describe('summarize', () => {
  it('reports perfect, failed, and skipped lines', () => {
    const queue = buildSessionLines([chapters[0]], { side: 'white', maxPly: 0 });
    let s = initTrainer(queue, 0);
    s = run(s, move('e2e4'), auto, move('g1f3'), auto, move('f1c4'), { type: 'goto', index: 1 });
    s = run(s, move('a2a3'), move('e2e4'), auto, move('g1f3'), auto, move('d2d4'));
    const sum = summarize(s, 1000);
    expect(sum).toMatchObject({ total: 2, completed: 2, perfect: 1, mistakes: 1, skipped: 0, elapsedMs: 1000 });
    expect(sum.failed.map((l) => l.line.id)).toEqual([queue[1].line.id]);
    expect(sum.accuracy).toBeCloseTo(6 / 7);
  });
});
