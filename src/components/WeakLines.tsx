import { useState } from 'react';
import { MASTERED_STREAK, type WeakLine, practicedCount } from '../lib/progress';
import { type Chapter, formatMoveLabel } from '../lib/study';
import type { LineStats } from '../lib/trainer';

interface WeakLinesProps {
  chapters: Chapter[];
  stats: Record<string, LineStats>;
  weak: WeakLine[];
  onPractice: (lines: WeakLine[]) => void;
  onReset: () => void;
}

const COLLAPSED = 5;

function timeAgo(ts: number): string {
  const days = Math.floor((Date.now() - ts) / 86_400_000);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

export default function WeakLines({ chapters, stats, weak, onPractice, onReset }: WeakLinesProps) {
  const [expanded, setExpanded] = useState(false);
  const total = chapters.reduce((n, c) => n + c.lines.length, 0);
  const practiced = practicedCount(chapters, stats);
  const shown = expanded ? weak : weak.slice(0, COLLAPSED);

  return (
    <section className="card weak-lines">
      <div className="section-head">
        <h2>
          Weak lines {weak.length > 0 && <span className="chip chip-bad">{weak.length}</span>}
        </h2>
        {practiced > 0 && (
          <button
            className="link-btn small"
            onClick={() => {
              if (confirm('Reset your progress for this study? This clears all line statistics.')) onReset();
            }}
          >
            Reset progress
          </button>
        )}
      </div>
      <p className="muted small">
        {practiced
          ? `You've practised ${practiced} of ${total} lines. `
          : 'Lines you miss or need a hint on will show up here. '}
        A line leaves this list after {MASTERED_STREAK} perfect runs in a row.
      </p>

      {weak.length > 0 && (
        <>
          <ul className="weak-list">
            {shown.map((w) => (
              <li key={w.line.id}>
                <button className="weak-row" onClick={() => onPractice([w])} title="Practise just this line">
                  <span className="weak-meta">
                    <span className="chip">{w.chapter.name}</span>
                    <span className="muted small">
                      missed {w.stats.failures} of {w.stats.attempts} · {timeAgo(w.stats.lastSeen)}
                    </span>
                  </span>
                  <span className="weak-moves mono small">
                    {w.line.moves.map((m, i) => (
                      <span key={i} className={i === w.missedPly ? 'missed-move' : undefined}>
                        {formatMoveLabel(m, i === 0)}{' '}
                      </span>
                    ))}
                  </span>
                  {w.missedPly !== undefined && w.line.moves[w.missedPly] && (
                    <span className="small weak-hint">
                      Usually missed: <strong>{formatMoveLabel(w.line.moves[w.missedPly], true)}</strong>
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <div className="weak-actions">
            {weak.length > COLLAPSED && (
              <button className="link-btn small" onClick={() => setExpanded((e) => !e)}>
                {expanded ? 'Show fewer' : `Show all ${weak.length}`}
              </button>
            )}
            <button className="btn btn-primary" onClick={() => onPractice(weak)}>
              Practice weak lines ({weak.length})
            </button>
          </div>
        </>
      )}
    </section>
  );
}
