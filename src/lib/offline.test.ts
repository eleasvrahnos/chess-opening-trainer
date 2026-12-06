import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchStudyPgn = vi.fn();
vi.mock('./lichess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lichess')>()),
  fetchStudyPgn: (id: string) => fetchStudyPgn(id),
}));
vi.mock('./storage', () => ({ saveCachedStudy: vi.fn() }));

const { LichessError } = await import('./lichess');
const { downloadStudies } = await import('./offline');

const PGN = '[StudyName "S"]\n\n1. e4 e5 *';

describe('downloadStudies', () => {
  beforeEach(() => fetchStudyPgn.mockReset());

  it('skips studies that fail and reports progress', async () => {
    fetchStudyPgn.mockResolvedValueOnce(PGN).mockRejectedValueOnce(new LichessError('nope', 403)).mockResolvedValueOnce(PGN);
    const progress: number[] = [];
    expect(await downloadStudies(['a', 'b', 'c'], (d) => progress.push(d))).toEqual({ saved: 2, failed: 1 });
    expect(progress).toEqual([1, 2, 3]);
  });

  it('stops early when the connection drops or Lichess rate limits', async () => {
    fetchStudyPgn.mockResolvedValueOnce(PGN).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await downloadStudies(['a', 'b', 'c'], () => {})).toMatchObject({ saved: 1, stoppedEarly: 'Lost the connection.' });
    expect(fetchStudyPgn).toHaveBeenCalledTimes(2);

    fetchStudyPgn.mockReset().mockRejectedValueOnce(new LichessError('slow down', 429));
    expect((await downloadStudies(['a', 'b'], () => {})).stoppedEarly).toMatch(/slow down/);
  });
});
