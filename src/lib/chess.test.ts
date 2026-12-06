import { describe, expect, it } from 'vitest';
import { dragToUci } from './chess';

describe('dragToUci', () => {
  const castleFen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';

  it('maps king two-square drags and king-onto-rook drags to the study castling format', () => {
    expect(dragToUci(castleFen, 'e1', 'g1')).toBe('e1h1');
    expect(dragToUci(castleFen, 'e1', 'h1')).toBe('e1h1');
    expect(dragToUci(castleFen, 'e1', 'c1')).toBe('e1a1');
  });

  it('promotes to the piece the expected move uses, otherwise a queen', () => {
    const fen = '8/4P3/8/8/8/8/k7/4K3 w - - 0 1';
    expect(dragToUci(fen, 'e7', 'e8', 'e7e8n')).toBe('e7e8n');
    expect(dragToUci(fen, 'e7', 'e8', 'e1d1')).toBe('e7e8q');
  });

  it('rejects illegal drags', () => {
    expect(dragToUci(castleFen, 'e1', 'e3')).toBeNull();
  });
});
