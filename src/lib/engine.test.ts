import { describe, expect, it } from 'vitest';
import { Engine } from './engine';

/** A fake engine that answers each command with scripted output. */
function scripted(replies: Record<string, string[]>): Engine {
  let emit: (line: string) => void = () => undefined;
  return new Engine({
    send: (cmd) => {
      const key = Object.keys(replies).find((k) => cmd.startsWith(k));
      if (key) queueMicrotask(() => replies[key].forEach((l) => emit(l)));
    },
    listen: (onLine) => {
      emit = onLine;
    },
    terminate: () => undefined,
  });
}

describe('Engine.search', () => {
  it('keeps the newest line per root move when the last iteration was cut off', async () => {
    const engine = scripted({
      uci: ['uciok'],
      isready: ['readyok'],
      go: [
        'info depth 10 multipv 1 score cp 40 nodes 1 pv e2e4 e7e5',
        'info depth 10 multipv 2 score cp 30 nodes 1 pv d2d4 d7d5',
        'info depth 10 multipv 3 score cp 20 nodes 1 pv c2c4 e7e5',
        // Depth 11 only got through two lines before the node limit: c4 moved up, d4 wasn't searched again.
        'info depth 11 multipv 1 score cp 45 nodes 2 pv e2e4 c7c5',
        'info depth 11 multipv 2 score cp 35 lowerbound nodes 2 pv c2c4 e7e5',
        'info depth 11 multipv 2 score cp 35 nodes 2 pv c2c4 e7e5',
        'bestmove e2e4',
      ],
    });
    const lines = await engine.search('startpos', { nodes: 100, multiPv: 3 });
    expect(lines.map((l) => [l.pv[0], l.score.cp])).toEqual([
      ['e2e4', 45],
      ['c2c4', 35],
    ]);
  });
});
