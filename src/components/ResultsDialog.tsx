import { lineToSan } from '../lib/study';
import type { SessionSummary } from '../lib/trainer';
import Dialog from './Dialog';

interface ResultsDialogProps {
  open: boolean;
  summary: SessionSummary;
  onClose: () => void;
  onRetryFailed: () => void;
  onRestart: () => void;
  onExit: () => void;
}

function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  return m ? `${m}m ${s % 60}s` : `${s}s`;
}

export default function ResultsDialog({ open, summary, onClose, onRetryFailed, onRestart, onExit }: ResultsDialogProps) {
  const pct = Math.round(summary.accuracy * 100);
  return (
    <Dialog
      open={open}
      title="Session complete"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onExit}>
            Back to chapters
          </button>
          <button className="btn btn-secondary" onClick={onRestart}>
            Train again
          </button>
          {summary.failed.length > 0 && (
            <button className="btn btn-primary" onClick={onRetryFailed}>
              Retry {summary.failed.length} missed
            </button>
          )}
        </>
      }
    >
      <div className="results-hero">
        <div className="results-score" style={{ ['--pct' as string]: pct }}>
          <span>{pct}%</span>
        </div>
        <div className="results-stats">
          <div>
            <strong>{summary.perfect}</strong> / {summary.completed} lines perfect
          </div>
          <div>
            <strong>{summary.mistakes}</strong> mistake{summary.mistakes === 1 ? '' : 's'} · <strong>{summary.hints}</strong>{' '}
            hint{summary.hints === 1 ? '' : 's'}
          </div>
          {summary.skipped > 0 && (
            <div>
              <strong>{summary.skipped}</strong> skipped
            </div>
          )}
          <div className="muted">Time: {formatDuration(summary.elapsedMs)}</div>
        </div>
      </div>
      {summary.failed.length > 0 && (
        <>
          <h3 className="section-title">Lines to review</h3>
          <ul className="failed-lines">
            {summary.failed.map((sl) => (
              <li key={sl.line.id}>
                <span className="chip">{sl.chapter.name}</span>
                <span className="mono small">{lineToSan(sl.line.moves)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}
