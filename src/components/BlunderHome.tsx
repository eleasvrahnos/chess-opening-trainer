import { type FormEvent, useEffect, useMemo, useState } from 'react';
import {
  cancelAnalysis,
  ensureRatedPositions,
  isAnalysisRunning,
  isRatedRunning,
  startAnalysis,
  useAnalysisJob,
  useRatedJob,
} from '../lib/blunderAnalysis';
import {
  BLUNDER_THRESHOLDS,
  type BlunderPosition,
  type BlunderRating,
  type BlunderSource,
  DEFAULT_RATING,
  PROVISIONAL_ANSWERS,
  buildBlunderSession,
  countReady,
  isRatedPosition,
  matchesSource,
  ratedBand,
  summarizePool,
} from '../lib/blunders';
import { type Account, type GameSpeed, LichessError, fetchUserRating, isNetworkError } from '../lib/lichess';
import {
  clearBlunderData,
  loadBlunderPositions,
  loadBlunderRating,
  loadBlunderStats,
  resetBlunderRating,
  resetBlunderStats,
  saveBlunderRating,
  updateSettings,
  useSettings,
} from '../lib/storage';
import type { LineStats } from '../lib/trainer';
import { useOnline } from '../lib/useOnline';
import Icon from './Icon';

interface BlunderHomeProps {
  account: Account | null;
  onStart: (queue: BlunderPosition[], rated: boolean) => void;
}

const SPEEDS: { value: GameSpeed; label: string }[] = [
  { value: 'bullet', label: 'Bullet' },
  { value: 'blitz', label: 'Blitz' },
  { value: 'rapid', label: 'Rapid' },
  { value: 'classical', label: 'Classical' },
];

const SOURCES: { value: BlunderSource; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'mine', label: 'My blunders' },
  { value: 'missed', label: 'Missed' },
];

const STRICTNESS: { value: number; label: string }[] = [
  { value: BLUNDER_THRESHOLDS.strict, label: 'Strict' },
  { value: BLUNDER_THRESHOLDS.normal, label: 'Normal' },
  { value: BLUNDER_THRESHOLDS.lenient, label: 'Lenient' },
];

const SESSION_SIZES = [10, 20, 50];
const GAME_COUNTS = [10, 20, 50, 100];
/** New games analyzed every time rated practice starts, so each session brings in games you haven't seen. */
const NEW_GAMES_PER_START = 3;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function errorText(e: unknown): string {
  if (isNetworkError(e)) return "Couldn't reach Lichess. Check your connection and try again.";
  return e instanceof LichessError || e instanceof Error ? e.message : String(e);
}

export default function BlunderHome({ account, onStart }: BlunderHomeProps) {
  const s = useSettings();
  const online = useOnline();
  const job = useAnalysisJob();
  const running = isAnalysisRunning(job);
  const ratedJob = useRatedJob();
  const [positions, setPositions] = useState<BlunderPosition[] | null>(null);
  const [stats, setStats] = useState<Record<string, LineStats>>({});
  // undefined while loading, null when no rating has been set up yet.
  const [rating, setRating] = useState<BlunderRating | null | undefined>(undefined);
  const [userEdit, setUser] = useState<string | null>(null);
  const user = userEdit ?? (s.blunderUser || account?.username || '');
  const [ratingBusy, setRatingBusy] = useState(false);
  const [ratingNote, setRatingNote] = useState<{ text: string; error?: boolean } | null>(null);

  // Reload whenever either analysis saves another game.
  const progressKey = [
    job.status,
    job.status === 'analyzing' ? job.done : '',
    ratedJob.status,
    ratedJob.status === 'idle' ? '' : ratedJob.analyzed,
  ].join(':');
  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadBlunderPositions(), loadBlunderStats(), loadBlunderRating()]).then(([p, st, r]) => {
      if (cancelled) return;
      setPositions(p);
      setStats(st);
      setRating(r ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [progressKey]);

  const own = useMemo(() => (positions ?? []).filter((p) => !isRatedPosition(p)), [positions]);
  const ratedMissed = useMemo(
    () => (positions ?? []).filter((p) => isRatedPosition(p) && matchesSource(p, 'missed', stats, s.blunderThreshold)),
    [positions, stats, s.blunderThreshold],
  );
  const ready = rating ? countReady(positions ?? [], stats, rating.rating) : 0;
  const summary = useMemo(() => summarizePool(own, stats, s.blunderThreshold), [own, stats, s.blunderThreshold]);
  const available = useMemo(
    () => own.filter((p) => matchesSource(p, s.blunderSource, stats, s.blunderThreshold)).length,
    [own, stats, s.blunderSource, s.blunderThreshold],
  );
  const sessionCount = Math.min(available, s.blunderSessionSize);

  const rememberUser = (username: string) =>
    updateSettings({ blunderUser: account && username.toLowerCase() === account.id ? '' : username });

  const setStartingRating = async (e: FormEvent) => {
    e.preventDefault();
    const username = user.trim();
    if (!username) return;
    setRatingBusy(true);
    setRatingNote(null);
    try {
      const rapid = await fetchUserRating(username, 'rapid');
      const next = { rating: rapid ?? DEFAULT_RATING, count: 0 };
      await saveBlunderRating(next);
      setRating(next);
      rememberUser(username);
      if (rapid === null) setRatingNote({ text: `${username} has no rated rapid games yet, so you start at ${DEFAULT_RATING}.` });
    } catch (err) {
      setRatingNote({ text: errorText(err), error: true });
    } finally {
      setRatingBusy(false);
    }
  };

  const startAtDefault = async () => {
    const next = { rating: DEFAULT_RATING, count: 0 };
    await saveBlunderRating(next);
    setRating(next);
    setRatingNote(null);
  };

  const startRated = () => {
    if (online) void ensureRatedPositions({ speeds: s.blunderSpeeds, minNewGames: NEW_GAMES_PER_START });
    onStart([], true);
  };

  const analyze = (e: FormEvent) => {
    e.preventDefault();
    const username = user.trim();
    if (!username || !s.blunderSpeeds.length) return;
    rememberUser(username);
    void startAnalysis({ username, games: s.blunderGames, speeds: s.blunderSpeeds });
  };

  const toggleSpeed = (speed: GameSpeed) => {
    const next = s.blunderSpeeds.includes(speed) ? s.blunderSpeeds.filter((x) => x !== speed) : [...s.blunderSpeeds, speed];
    updateSettings({ blunderSpeeds: SPEEDS.map((x) => x.value).filter((v) => next.includes(v)) });
  };

  const startOwn = () => {
    const queue = buildBlunderSession(own, stats, {
      source: s.blunderSource,
      size: s.blunderSessionSize,
      threshold: s.blunderThreshold,
    });
    if (queue.length) onStart(queue, false);
  };

  let ratedStatus = `${plural(ready, 'fresh position')} ready.`;
  if (ratedJob.status === 'running') ratedStatus = `${ratedStatus} ${ratedJob.step}`;
  else if (ratedJob.status === 'done' && ratedJob.error) ratedStatus = `${ratedStatus} ${ratedJob.error}`;
  else if (!online) ratedStatus = `${ratedStatus} You're offline, so new games can't be downloaded.`;

  let progress: { text: string; pct?: number; tone?: 'error' | 'good' } | null = null;
  if (job.status === 'fetching') progress = { text: `Downloading ${job.username}'s games from Lichess…`, pct: 0 };
  else if (job.status === 'analyzing')
    progress = {
      text: job.total
        ? `Analyzing game ${Math.min(job.done + 1, job.total)} of ${job.total} · ${plural(job.found, 'position')} found`
        : 'No new games to analyze.',
      pct: job.total ? job.done / job.total : 1,
    };
  else if (job.status === 'finished') {
    if (job.error) progress = { text: job.error, tone: 'error' };
    else if (job.cancelled)
      progress = { text: `Stopped after ${plural(job.analyzed, 'game')}. ${job.found} new positions saved.` };
    else if (!job.total) progress = { text: `No new ${job.username} games to analyze. Try more games or other time controls.` };
    else
      progress = {
        text: `Analyzed ${plural(job.analyzed, 'game')} and found ${plural(job.found, 'new position')}.`,
        tone: 'good',
      };
  }

  const [lo, hi] = rating ? ratedBand(rating.rating) : [0, 0];

  return (
    <div className="page">
      <div className="setup-head">
        <div>
          <h1>Don't blunder</h1>
          <p className="muted small">
            Normal positions from real games. Play any move that doesn't throw the game away: there's no single right
            answer, and sometimes there's no trap at all.
          </p>
        </div>
      </div>

      <section className="card">
        <div className="section-head">
          <h2>Rated</h2>
          {rating && (
            <button
              className="link-btn small"
              onClick={() => {
                if (confirm('Reset your rating? You can then pick a new starting rating.'))
                  void resetBlunderRating().then(() => setRating(null));
              }}
            >
              Reset rating
            </button>
          )}
        </div>
        {rating === undefined ? (
          <p className="muted">Loading…</p>
        ) : rating === null ? (
          <>
            <p className="muted small">
              Fresh positions from other Lichess players' games, rated like puzzles. Your rating starts at your Lichess
              rapid rating.
            </p>
            <form className="inline-form" onSubmit={setStartingRating}>
              <input
                placeholder="Lichess username"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                autoCapitalize="off"
                autoCorrect="off"
                aria-label="Lichess username for your starting rating"
              />
              <button className="btn btn-primary" type="submit" disabled={!user.trim() || ratingBusy || !online}>
                {ratingBusy ? 'Checking…' : 'Use my rapid rating'}
              </button>
            </form>
            <button className="link-btn small" onClick={() => void startAtDefault()}>
              Start at {DEFAULT_RATING} instead
            </button>
            {ratingNote && <p className={`small ${ratingNote.error ? 'error' : 'muted'}`}>{ratingNote.text}</p>}
          </>
        ) : (
          <>
            <div className="rating-row">
              <span className="rating-value">{rating.rating}</span>
              <span className="muted small">
                {rating.count < PROVISIONAL_ANSWERS ? 'provisional · ' : ''}
                {plural(rating.count, 'rated answer')}
              </span>
            </div>
            {ratingNote && <p className="small muted">{ratingNote.text}</p>}
            <p className="muted small">
              Positions from recent rated Lichess arenas where a player rated {lo}–{hi} had to move. A safe move raises your
              rating and a blunder lowers it, more so against lower-rated positions. New games are analyzed in the
              background while you play.
            </p>
            <p className={`small ${ratedJob.status === 'done' && ratedJob.error ? 'error' : 'muted'}`} role="status">
              {ratedStatus}
            </p>
            <div className="row rated-actions">
              <button className="btn btn-primary btn-large" onClick={startRated} disabled={!online && !ready}>
                <Icon name="play" /> Start rated
              </button>
              {ratedMissed.length > 0 && (
                <button
                  className="btn btn-secondary"
                  onClick={() =>
                    onStart(
                      buildBlunderSession(ratedMissed, stats, { source: 'missed', size: 20, threshold: s.blunderThreshold }),
                      false,
                    )
                  }
                  title="Unrated: doesn't change your rating"
                >
                  Review {ratedMissed.length} missed
                </button>
              )}
            </div>
          </>
        )}
      </section>

      <section className="card options">
        <h2>Options</h2>
        <div className="option">
          <span>Time controls</span>
          <div className="segmented">
            {SPEEDS.map((sp) => (
              <button
                key={sp.value}
                type="button"
                className={s.blunderSpeeds.includes(sp.value) ? 'active' : ''}
                aria-pressed={s.blunderSpeeds.includes(sp.value)}
                onClick={() => toggleSpeed(sp.value)}
                disabled={running || isRatedRunning(ratedJob)}
              >
                {sp.label}
              </button>
            ))}
          </div>
        </div>
        <div className="option">
          <span>Counts as a blunder</span>
          <div className="segmented">
            {STRICTNESS.map((o) => (
              <button key={o.value} className={s.blunderThreshold === o.value ? 'active' : ''} onClick={() => updateSettings({ blunderThreshold: o.value })}>
                {o.label}
              </button>
            ))}
          </div>
        </div>
        <p className="muted small option-help">
          A move is a blunder if it loses at least {s.blunderThreshold}% winning chances compared with the best move.
        </p>
      </section>

      <section className="card options">
        <div className="section-head">
          <h2>Your own games</h2>
          {own.length > 0 && (
            <div className="row small">
              {own.some((p) => stats[p.id]) && (
                <button
                  className="link-btn"
                  onClick={() => {
                    if (confirm('Reset your results for your own games? Positions stay saved.'))
                      void resetBlunderStats(own.map((p) => p.id)).then(() => loadBlunderStats().then(setStats));
                  }}
                >
                  Reset progress
                </button>
              )}
              <button
                className="link-btn"
                disabled={running}
                onClick={() => {
                  if (confirm('Delete your analyzed games, positions and results from this device? Rated practice is kept.'))
                    void clearBlunderData('mine').then(() =>
                      Promise.all([loadBlunderPositions(), loadBlunderStats()]).then(([p, st]) => {
                        setPositions(p);
                        setStats(st);
                      }),
                    );
                }}
              >
                Delete all
              </button>
            </div>
          )}
        </div>
        <p className="muted small">Unrated practice with positions from your own Lichess games, including your opponents' blunders.</p>
        <form onSubmit={analyze}>
          <div className="inline-form">
            <input
              placeholder="Lichess username"
              value={user}
              onChange={(e) => setUser(e.target.value)}
              autoCapitalize="off"
              autoCorrect="off"
              aria-label="Lichess username"
              disabled={running}
            />
            <select
              value={s.blunderGames}
              onChange={(e) => updateSettings({ blunderGames: Number(e.target.value) })}
              aria-label="Number of games"
              disabled={running}
            >
              {GAME_COUNTS.map((n) => (
                <option key={n} value={n}>
                  {n} games
                </option>
              ))}
            </select>
          </div>
          <div className="row analyze-row">
            {running ? (
              <button type="button" className="btn btn-secondary" onClick={cancelAnalysis}>
                Stop
              </button>
            ) : (
              <button className="btn btn-secondary" type="submit" disabled={!online || !user.trim() || !s.blunderSpeeds.length}>
                <Icon name="search" size={18} /> Analyze new games
              </button>
            )}
            {!online && !running && <span className="muted small">Needs a connection to download games.</span>}
          </div>
        </form>
        {progress && (
          <div className="analysis-progress" role="status">
            {progress.pct !== undefined && (
              <div className="progress">
                <div className="progress-fill" style={{ width: `${progress.pct * 100}%` }} />
              </div>
            )}
            <p className={`small ${progress.tone ?? 'muted'}`}>{progress.text}</p>
          </div>
        )}

        {positions === null ? (
          <p className="muted">Loading…</p>
        ) : own.length === 0 ? (
          <p className="muted small">
            No positions from your games yet. Analysis runs on this device: around 5 seconds per game on a computer,
            longer on a phone. Keep the app open until it finishes.
          </p>
        ) : (
          <>
            <p className="muted small">
              {plural(summary.total, 'position')}: {summary.mine} where you blundered, {summary.theirs} where your opponent
              did, {summary.calm} where the game move was fine. {summary.unseen} not tried yet
              {summary.missed ? `, ${summary.missed} missed recently` : ''}.
            </p>
            <div className="option">
              <span>Positions</span>
              <div className="segmented">
                {SOURCES.map((o) => (
                  <button key={o.value} className={s.blunderSource === o.value ? 'active' : ''} onClick={() => updateSettings({ blunderSource: o.value })}>
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="option">
              <span>Session length</span>
              <div className="segmented">
                {SESSION_SIZES.map((n) => (
                  <button key={n} className={s.blunderSessionSize === n ? 'active' : ''} onClick={() => updateSettings({ blunderSessionSize: n })}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="row own-start">
              <span className="muted small">
                {plural(sessionCount, 'position')}
                {available > sessionCount ? ` of ${available}` : ''}
              </span>
              <button className="btn btn-primary" onClick={startOwn} disabled={!sessionCount}>
                <Icon name="play" size={18} /> Practice my games
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
