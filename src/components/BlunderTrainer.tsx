import type { DrawShape } from 'chessground/draw';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ensureRatedPositions, evaluateMove, isRatedRunning, useRatedJob } from '../lib/blunderAnalysis';
import {
  type BlunderPosition,
  type BlunderRating,
  DEFAULT_RATING,
  type Judgement,
  applyRatedResult,
  formatScore,
  judgeBlunder,
  moverRating,
  pickRated,
  positionDifficulty,
  safeMoves,
  winPct,
  withMove,
} from '../lib/blunders';
import { boardInfo, dragToUci, fenAfterUci, isCaptureSan, toEngineUci, uciSquares, uciToSan } from '../lib/chess';
import { type Engine, createBrowserEngine } from '../lib/engine';
import { pvToSan } from '../lib/explain';
import { analysisUrl, gameUrl } from '../lib/lichess';
import { playSound } from '../lib/sound';
import {
  loadBlunderPositions,
  loadBlunderRating,
  loadBlunderStats,
  recordBlunderResult,
  saveBlunderPositions,
  saveBlunderRating,
  useSettings,
} from '../lib/storage';
import { type Color, formatMoveLabel } from '../lib/study';
import { shuffle } from '../lib/trainer';
import Board from './Board';
import Dialog from './Dialog';
import Icon from './Icon';

interface BlunderTrainerProps {
  /** Rated practice: fresh positions from other players' games keep coming, and your rating changes. */
  rated: boolean;
  queue: BlunderPosition[];
  onExit: () => void;
  onRestart: (queue: BlunderPosition[]) => void;
}

interface Attempt {
  uci: string;
  san: string;
  fenAfter: string;
  judgement?: Judgement;
  error?: string;
}

type Outcome = 'safe' | 'blunder';

const opposite = (c: Color): Color => (c === 'white' ? 'black' : 'white');
const sideName = (c: Color) => (c === 'white' ? 'White' : 'Black');
const pct = (n: number) => `${Math.round(n)}%`;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
const withRating = (name: string, rating?: number) => (rating ? `${name} (${rating})` : name);

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Engine UCI writes castling as the king's move (e1g1), so arrows point where the king lands. */
function arrow(uci: string, brush: string): DrawShape {
  return { orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush } as DrawShape;
}

export default function BlunderTrainer({ rated, queue, onExit, onRestart }: BlunderTrainerProps) {
  const settings = useSettings();
  const threshold = settings.blunderThreshold;
  const speeds = settings.blunderSpeeds;
  const ratedJob = useRatedJob();
  const [positions, setPositions] = useState(queue);
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [results, setResults] = useState<Record<string, Outcome>>({});
  const [deltas, setDeltas] = useState<Record<string, number>>({});
  const [rating, setRating] = useState<BlunderRating | null>(null);
  const [sessionStart, setSessionStart] = useState<number | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [showSafe, setShowSafe] = useState(false);
  const [finished, setFinished] = useState(!rated && queue.length === 0);
  const [resultsClosed, setResultsClosed] = useState(false);
  const engine = useRef<Engine | null>(null);
  // Bumped whenever the board moves on, so a late engine answer for an old attempt is ignored.
  const seq = useRef(0);

  useEffect(() => {
    engine.current = createBrowserEngine();
    return () => {
      engine.current?.terminate();
      engine.current = null;
    };
  }, []);

  useEffect(() => {
    if (!rated) return;
    let cancelled = false;
    void loadBlunderRating().then((r) => {
      if (cancelled) return;
      const current = r ?? { rating: DEFAULT_RATING, count: 0 };
      setRating(current);
      setSessionStart(current.rating);
    });
    return () => {
      cancelled = true;
    };
  }, [rated]);

  const pos: BlunderPosition | undefined = positions[index];
  const waiting = rated && !pos;
  const stuck = waiting && ratedJob.status === 'done' && (!!ratedJob.exhausted || !!ratedJob.error);

  // Rated: past the last position, take the next fresh one, or wait for the background analysis to find one.
  useEffect(() => {
    if (!waiting) return;
    let cancelled = false;
    void (async () => {
      const [all, stats, r] = await Promise.all([loadBlunderPositions(), loadBlunderStats(), loadBlunderRating()]);
      if (cancelled) return;
      const idle = !isRatedRunning(ratedJob);
      const served = new Set(positions.map((p) => p.id));
      const next = pickRated(all, stats, r?.rating ?? DEFAULT_RATING, served, idle && ratedJob.status === 'done');
      if (next) setPositions((ps) => (ps.some((p) => p.id === next.id) ? ps : [...ps, next]));
      else if (idle && !stuck) void ensureRatedPositions({ speeds });
    })();
    return () => {
      cancelled = true;
    };
  }, [waiting, ratedJob, positions, speeds, stuck]);

  const judgement = attempt?.judgement;
  const answered = !!judgement;
  const showingSafe = answered && showSafe;
  const fen = !pos ? '' : !attempt || showingSafe ? pos.fen : attempt.fenAfter;
  const { dests, check } = useMemo(() => boardInfo(fen), [fen]);
  const safe = useMemo(() => (pos ? safeMoves(pos.moves, threshold) : []), [pos, threshold]);

  const retry = () => {
    seq.current++;
    setAttempt(null);
    setShowSafe(false);
  };

  const goto = (i: number) => {
    if (i < 0) return;
    seq.current++;
    setAttempt(null);
    setShowSafe(false);
    setFlipped(false);
    if (rated) setIndex(Math.min(i, positions.length));
    else if (i >= positions.length) {
      setFinished(true);
      setResultsClosed(false);
    } else {
      setIndex(i);
      setFinished(false);
    }
  };

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
      const k = e.key;
      if (k === 'n' || (k === 'Enter' && answered)) goto(index + 1);
      else if (k === 'p') goto(index - 1);
      else if (k === 'r') retry();
      else if (k === 'f') setFlipped((f) => !f);
      else if (k === 's' && answered) setShowSafe((v) => !v);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!pos) {
    let detail = 'Getting ready…';
    if (ratedJob.status === 'running') detail = ratedJob.step;
    else if (ratedJob.status === 'done' && ratedJob.error) detail = ratedJob.error;
    else if (stuck)
      detail =
        "Recent Lichess arenas have no new games for your level and time controls. Arenas run every hour, so try again later, or allow more time controls.";
    return (
      <div className="page">
        <section className="card">
          <h2>{stuck ? 'No new positions right now' : 'Finding a fresh position…'}</h2>
          <p className={`small ${ratedJob.status === 'done' && ratedJob.error ? 'error' : 'muted'}`}>{detail}</p>
          {!stuck && (
            <p className="muted small">
              Games are analyzed on this device. The first position usually takes a few seconds on a computer.
            </p>
          )}
          <div className="row">
            {stuck && (
              <button className="btn btn-primary" onClick={() => void ensureRatedPositions({ speeds, minNewGames: 1 })}>
                Try again
              </button>
            )}
            <button className="btn btn-ghost" onClick={onExit}>
              Back
            </button>
          </div>
        </section>
      </div>
    );
  }

  const record = (j: Judgement) => {
    const failed = j.verdict === 'blunder';
    if (settings.sound) setTimeout(() => playSound(failed ? 'error' : 'success'), 120);
    if (results[pos.id]) return;
    setResults((r) => ({ ...r, [pos.id]: failed ? 'blunder' : 'safe' }));
    void recordBlunderResult(pos.id, failed);
    if (rated) {
      const { next, delta } = applyRatedResult(rating ?? { rating: DEFAULT_RATING, count: 0 }, positionDifficulty(pos, threshold), !failed);
      setRating(next);
      setDeltas((d) => ({ ...d, [pos.id]: delta }));
      void saveBlunderRating(next);
      void ensureRatedPositions({ speeds });
    }
  };

  const onMove = (from: string, to: string) => {
    if (attempt || finished) return;
    const raw = dragToUci(pos.fen, from, to);
    const uci = raw && toEngineUci(pos.fen, raw);
    const fenAfter = uci && fenAfterUci(pos.fen, uci);
    const san = uci && uciToSan(pos.fen, uci);
    if (!uci || !fenAfter || !san) return;
    if (settings.sound) playSound(isCaptureSan(san) ? 'capture' : 'move');

    const known = judgeBlunder(pos.moves, uci, threshold);
    if (known) {
      setAttempt({ uci, san, fenAfter, judgement: known });
      record(known);
      return;
    }

    // Not analyzed yet: ask the engine (about a second), then remember the answer for next time.
    const mine = ++seq.current;
    setAttempt({ uci, san, fenAfter });
    const current = pos;
    const eng = engine.current ?? (engine.current = createBrowserEngine());
    evaluateMove(eng, current.fen, uci)
      .then((evaluated) => {
        if (!evaluated) throw new Error("The engine couldn't evaluate that move.");
        const updated = { ...current, moves: withMove(current.moves, evaluated) };
        void saveBlunderPositions([updated]);
        setPositions((ps) => ps.map((p) => (p.id === updated.id ? updated : p)));
        if (seq.current !== mine) return;
        const j = judgeBlunder(updated.moves, uci, threshold)!;
        setAttempt({ uci, san, fenAfter, judgement: j });
        record(j);
      })
      .catch((e: unknown) => {
        if (seq.current !== mine) return;
        setAttempt({ uci, san, fenAfter, error: e instanceof Error ? e.message : String(e) });
      });
  };

  const orientation = flipped ? opposite(pos.color) : pos.color;
  const best = pos.moves[0];
  const shapes: DrawShape[] = [];
  if (showingSafe) safe.slice(0, 4).forEach((m) => shapes.push(arrow(m.uci, 'green')));
  else if (judgement?.verdict === 'blunder' && judgement.move.pv[1]) shapes.push(arrow(judgement.move.pv[1], 'red'));

  const total = positions.length;
  const safeCount = Object.values(results).filter((r) => r === 'safe').length;
  const blunderCount = Object.values(results).filter((r) => r === 'blunder').length;
  const missed = positions.filter((p) => results[p.id] === 'blunder');
  const delta = deltas[pos.id];
  const sessionDelta = rating && sessionStart !== null ? rating.rating - sessionStart : 0;

  let status: { tone: string; text: string; caption?: string };
  if (finished) status = { tone: 'done', text: 'Session complete!' };
  else if (!attempt) status = { tone: 'turn', caption: 'Find a safe move', text: `Your move · ${sideName(pos.color)}` };
  else if (attempt.error) status = { tone: 'warn', text: attempt.error };
  else if (!judgement) status = { tone: 'info', text: `Checking ${attempt.san}…` };
  else if (judgement.verdict === 'blunder') status = { tone: 'bad', text: `${attempt.san} is a blunder` };
  else if (judgement.verdict === 'best') status = { tone: 'good', text: `${attempt.san} is the best move!` };
  else status = { tone: 'good', text: `${attempt.san} is safe` };
  if (judgement && delta !== undefined) status.text += ` · ${signed(delta)}`;

  const label = (san: string) => formatMoveLabel({ san, color: pos.color, moveNumber: pos.moveNumber }, true);
  const mover = pos.color === 'white' ? pos.game.white : pos.game.black;
  const who = pos.byUser ? 'you' : pos.game.userColor ? 'your opponent' : withRating(mover, moverRating(pos));
  const playedJudgement = judgeBlunder(pos.moves, pos.played.uci, threshold);

  return (
    <div className="trainer">
      <div className="trainer-board">
        <div className={`board-wrap board-theme-${settings.boardTheme}`}>
          <Board
            fen={fen}
            orientation={orientation}
            turnColor={showingSafe || !attempt ? pos.color : opposite(pos.color)}
            movableColor={!attempt && !finished ? pos.color : undefined}
            dests={dests}
            lastMove={attempt && !showingSafe ? uciSquares(attempt.uci) : pos.lastMove ? uciSquares(pos.lastMove) : undefined}
            check={check}
            shapes={shapes}
            showDests={settings.showDests}
            animationMs={settings.animationMs}
            onMove={onMove}
          />
        </div>
        {!rated && (
          <div className="progress" aria-label={`Position ${index + 1} of ${total}`}>
            <div className="progress-fill" style={{ width: `${((index + (answered || finished ? 1 : 0)) / total) * 100}%` }} />
          </div>
        )}
      </div>

      <aside className="trainer-panel">
        <div className="line-header">
          <div>
            <div className="line-chapter">
              {withRating(pos.game.white, pos.game.whiteRating)} vs {withRating(pos.game.black, pos.game.blackRating)}
            </div>
            <div className="muted small">
              {rated ? `Rated · position ${index + 1}` : `Position ${index + 1} of ${total}`} · {pos.game.speed} ·{' '}
              {formatDate(pos.game.playedAt)}
            </div>
          </div>
          <div className="score-chips">
            {rated && rating && (
              <span className="chip rating-chip" title="Your Don't blunder rating (change this session)">
                {rating.rating}
                {sessionDelta !== 0 && (
                  <span className={sessionDelta > 0 ? 'good' : 'error'}>&nbsp;{signed(sessionDelta)}</span>
                )}
              </span>
            )}
            <span className="chip chip-good" title="Safe moves">
              <Icon name="check" size={14} /> {safeCount}
            </span>
            <span className="chip chip-bad" title="Blunders">
              <Icon name="close" size={14} /> {blunderCount}
            </span>
          </div>
        </div>

        <div
          key={judgement?.verdict === 'blunder' ? `bad-${pos.id}-${attempt?.uci}` : 'status'}
          className={`status status-${status.tone}`}
          role="status"
        >
          <div className="status-text">
            {status.caption && <span className="status-caption">{status.caption}</span>}
            <span className={status.caption ? 'status-main' : undefined}>{status.text}</span>
          </div>
          <div className="status-actions">
            {(judgement?.verdict === 'blunder' || attempt?.error) && (
              <button className="btn btn-small btn-secondary" onClick={retry}>
                Try again
              </button>
            )}
            {answered && !finished && (
              <button className="btn btn-small btn-primary" onClick={() => goto(index + 1)}>
                {rated || index + 1 < total ? 'Next' : 'Finish'} <Icon name="next" size={16} />
              </button>
            )}
            {finished && (
              <button className="btn btn-small btn-primary" onClick={() => setResultsClosed(false)}>
                Results
              </button>
            )}
          </div>
        </div>

        <div className="controls">
          <button className="icon-btn" title="Previous position (p)" onClick={() => goto(index - 1)} disabled={index === 0}>
            <Icon name="skipPrev" />
          </button>
          <button className="icon-btn" title="Try again (r)" onClick={retry} disabled={!attempt}>
            <Icon name="restart" />
          </button>
          <button className="icon-btn" title="Show safe moves (s)" onClick={() => setShowSafe((v) => !v)} disabled={!answered}>
            <Icon name="hint" />
          </button>
          <button className="icon-btn" title="Flip board (f)" onClick={() => setFlipped((f) => !f)}>
            <Icon name="flip" />
          </button>
          <button className="icon-btn" title="Skip to next position (n)" onClick={() => goto(index + 1)}>
            <Icon name="skipNext" />
          </button>
        </div>

        {attempt && judgement && (
          <section className="card comment blunder-info">
            <h3>
              {judgement.verdict === 'blunder'
                ? `${label(attempt.san)} loses ${pct(judgement.loss)} winning chances`
                : judgement.verdict === 'best'
                  ? `${label(attempt.san)} is the engine's top move`
                  : `${label(attempt.san)} keeps the game going`}
            </h3>
            <p>
              Your winning chances:{' '}
              {best && best.uci !== attempt.uci && (
                <>
                  {pct(winPct(best.score))} with the best move, <strong>{best.san}</strong>{' '}
                  <span className="eval">{formatScore(best.score, pos.color)}</span>, and{' '}
                </>
              )}
              {pct(winPct(judgement.move.score))} after {attempt.san}{' '}
              <span className="eval">{formatScore(judgement.move.score, pos.color)}</span>
            </p>
            {judgement.verdict === 'blunder' && judgement.move.pv.length > 1 && (
              <p>
                <span className="muted">Punished by: </span>
                <span className="mono small">{pvToSan(pos.fen, judgement.move.pv.join(' '), 8)}</span>
              </p>
            )}
            <p>
              <span className="muted">Safe moves: </span>
              {safe.map((m) => m.san).join(', ')}
              {' · '}
              <button className="link-btn" onClick={() => setShowSafe((v) => !v)}>
                {showSafe ? 'Hide arrows' : 'Show on board'}
              </button>
            </p>
            <p className="muted small">
              In the game, {who} played {label(pos.played.san)}
              {playedJudgement?.verdict === 'blunder' ? `, losing ${pct(playedJudgement.loss)}.` : ', which was fine.'}
            </p>
          </section>
        )}

        {(answered || finished) && (
          <div className="links">
            <a href={analysisUrl(pos.fen, pos.color)} target="_blank" rel="noreferrer">
              <Icon name="analysis" size={16} /> Analyze on Lichess
            </a>
            <a href={gameUrl(pos.game.id, pos.game.userColor ?? pos.color, pos.ply)} target="_blank" rel="noreferrer">
              <Icon name="external" size={16} /> Open game
            </a>
          </div>
        )}
      </aside>

      {!rated && (
        <Dialog
          open={finished && !resultsClosed}
          title="Session complete"
          onClose={() => setResultsClosed(true)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={onExit}>
                Back
              </button>
              <button className="btn btn-secondary" onClick={() => onRestart(shuffle(positions, Math.random))}>
                Train again
              </button>
              {missed.length > 0 && (
                <button className="btn btn-primary" onClick={() => onRestart(missed)}>
                  Retry {missed.length} missed
                </button>
              )}
            </>
          }
        >
          <div className="results-hero">
            <div
              className="results-score"
              style={{ ['--pct' as string]: safeCount + blunderCount ? Math.round((safeCount / (safeCount + blunderCount)) * 100) : 0 }}
            >
              <span>
                {safeCount}/{safeCount + blunderCount}
              </span>
            </div>
            <div className="results-stats">
              <div>
                <strong>{safeCount}</strong> safe move{safeCount === 1 ? '' : 's'}
              </div>
              <div>
                <strong>{blunderCount}</strong> blunder{blunderCount === 1 ? '' : 's'}
              </div>
              {total - safeCount - blunderCount > 0 && (
                <div>
                  <strong>{total - safeCount - blunderCount}</strong> skipped
                </div>
              )}
            </div>
          </div>
          {missed.length > 0 && (
            <p className="muted small">Missed positions come first next time, until you get each one right twice in a row.</p>
          )}
        </Dialog>
      )}
    </div>
  );
}
