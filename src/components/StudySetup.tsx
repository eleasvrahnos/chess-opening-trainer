import { useEffect, useMemo, useState } from 'react';
import { isNetworkError, studyUrl } from '../lib/lichess';
import { downloadStudy } from '../lib/offline';
import { type WeakLine, weakLines } from '../lib/progress';
import {
  type CachedStudy,
  loadCachedStudy,
  loadChapterSelection,
  loadStats,
  resetStats,
  saveChapterSelection,
  updateSettings,
  useSettings,
} from '../lib/storage';
import { type Study, parseStudy, truncateLines } from '../lib/study';
import {
  type LineStats,
  type OrderSetting,
  type SessionLine,
  type SideSetting,
  buildSessionLines,
  isUserMove,
  orderLines,
  resolveSide,
} from '../lib/trainer';
import { useOnline } from '../lib/useOnline';
import Icon from './Icon';
import WeakLines from './WeakLines';

interface StudySetupProps {
  studyId: string;
  chapterHint?: string;
  onStart: (study: Study, queue: SessionLine[]) => void;
}

function parseCached(c: CachedStudy): Study {
  return parseStudy(c.pgn, { id: c.id, source: c.source, name: c.source === 'file' ? c.name : undefined });
}

function timeAgo(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const SIDES: { value: SideSetting; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'white', label: 'White' },
  { value: 'black', label: 'Black' },
  { value: 'both', label: 'Both' },
];

const ORDERS: { value: OrderSetting; label: string }[] = [
  { value: 'random', label: 'Shuffle' },
  { value: 'study', label: 'In order' },
  { value: 'weakest', label: 'Weakest first' },
];

export default function StudySetup({ studyId, chapterHint, onStart }: StudySetupProps) {
  const settings = useSettings();
  const online = useOnline();
  const [study, setStudy] = useState<Study | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [stats, setStats] = useState<Record<string, LineStats>>({});

  useEffect(() => {
    let cancelled = false;
    void loadStats(studyId).then((s) => !cancelled && setStats(s));
    return () => {
      cancelled = true;
    };
  }, [studyId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      const cached = await loadCachedStudy(studyId);
      if (cancelled) return;
      if (cached) {
        setStudy(parseCached(cached));
        setFetchedAt(cached.fetchedAt);
      }
      if (studyId.startsWith('file-')) {
        if (!cached) setError('This imported file is no longer stored on this device. Import it again.');
        setLoading(false);
        return;
      }
      try {
        const parsed = await downloadStudy(studyId);
        if (cancelled) return;
        setStudy(parsed);
        setFetchedAt(Date.now());
        setOffline(false);
      } catch (e) {
        if (cancelled) return;
        if (cached) setOffline(true);
        else if (isNetworkError(e))
          setError(
            "You're offline and this study isn't saved on this device yet. Next time you're online, open it once or use \"Download all for offline\" on the home screen.",
          );
        else setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [studyId, reloadKey]);

  // Until the user changes it: the linked chapter, the last selection, or every trainable chapter.
  const sel = useMemo(() => {
    if (selected) return selected;
    if (!study) return new Set<string>();
    const trainable = study.chapters.filter((c) => c.lines.length).map((c) => c.id);
    if (chapterHint && trainable.includes(chapterHint)) return new Set([chapterHint]);
    const saved = loadChapterSelection(study.id)?.filter((id) => trainable.includes(id));
    return new Set(saved?.length ? saved : trainable);
  }, [selected, study, chapterHint]);

  const chosen = useMemo(() => study?.chapters.filter((c) => sel.has(c.id)) ?? [], [study, sel]);
  const lines = useMemo(
    () => buildSessionLines(chosen, { side: settings.side, maxPly: settings.maxPly }),
    [chosen, settings.side, settings.maxPly],
  );

  const setSelection = (ids: string[]) => {
    const next = new Set(ids);
    setSelected(next);
    if (study) saveChapterSelection(study.id, ids);
  };
  const toggle = (id: string) => {
    const next = new Set(sel);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelection([...next]);
  };

  const weak = useMemo(() => (study ? weakLines(study.chapters, stats) : []), [study, stats]);
  const weakByChapter = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of weak) m.set(w.chapter.id, (m.get(w.chapter.id) ?? 0) + 1);
    return m;
  }, [weak]);

  const start = () => {
    if (!study || !lines.length) return;
    onStart(study, orderLines(lines, settings.order, stats));
  };

  const practiceWeak = (list: WeakLine[]) => {
    if (!study) return;
    const queue = list
      .map((w) => ({ line: w.line, chapter: w.chapter, side: resolveSide(settings.side, w.chapter) }))
      .filter((sl) => sl.line.moves.some((m) => isUserMove(sl.side, m)));
    if (queue.length) onStart(study, queue);
    else alert(`None of these lines have moves for you to play as ${settings.side}. Change "Play as" and try again.`);
  };

  if (!study) {
    return (
      <div className="page">
        {loading && <p className="muted center">Loading study…</p>}
        {error && (
          <div className="card">
            <p className="error">{error}</p>
            <a className="btn btn-secondary" href="#/">
              Back
            </a>
          </div>
        )}
      </div>
    );
  }

  const trainable = study.chapters.filter((c) => c.lines.length);
  const weakCard = (
    <WeakLines
      chapters={study.chapters}
      stats={stats}
      weak={weak}
      onPractice={practiceWeak}
      onReset={() => void resetStats(study.id).then(() => setStats({}))}
    />
  );

  return (
    <div className="page setup">
      <div className="setup-head">
        <div>
          <h1>{study.name}</h1>
          <p className="muted small">
            {study.chapters.length} chapter{study.chapters.length === 1 ? '' : 's'}
            {fetchedAt && ` · updated ${timeAgo(fetchedAt)}`}
            {(offline || !online) && ' · saved copy (offline)'}
            {loading && ' · refreshing…'}
          </p>
        </div>
        <div className="row">
          {study.source === 'lichess' && (
            <>
              <button className="icon-btn" title="Refresh from Lichess" onClick={() => setReloadKey((k) => k + 1)} disabled={loading || !online}>
                <Icon name="refresh" />
              </button>
              <a className="icon-btn" title="Open on Lichess" href={studyUrl(study.id)} target="_blank" rel="noreferrer">
                <Icon name="external" />
              </a>
            </>
          )}
        </div>
      </div>

      {weak.length > 0 && weakCard}

      <section className="card">
        <div className="section-head">
          <h2>Chapters</h2>
          <div className="row small">
            <button className="link-btn" onClick={() => setSelection(trainable.map((c) => c.id))}>
              All
            </button>
            <button className="link-btn" onClick={() => setSelection([])}>
              None
            </button>
            <button className="link-btn" onClick={() => setSelection(trainable.filter((c) => c.orientation === 'white').map((c) => c.id))}>
              White
            </button>
            <button className="link-btn" onClick={() => setSelection(trainable.filter((c) => c.orientation === 'black').map((c) => c.id))}>
              Black
            </button>
          </div>
        </div>
        <ul className="chapter-list">
          {study.chapters.map((c) => {
            const count = truncateLines(c.lines, settings.maxPly).length;
            return (
              <li key={c.id} className={c.lines.length ? '' : 'disabled'}>
                <label>
                  <input type="checkbox" checked={sel.has(c.id)} disabled={!c.lines.length} onChange={() => toggle(c.id)} />
                  <span className={`side-dot side-${c.orientation}`} title={`Played from ${c.orientation}'s side`} />
                  <span className="chapter-name">{c.name}</span>
                  {weakByChapter.get(c.id) && <span className="chip chip-bad">{weakByChapter.get(c.id)} weak</span>}
                  <span className="muted small">{c.lines.length ? `${count} line${count === 1 ? '' : 's'}` : 'no moves'}</span>
                </label>
                {c.error && <p className="error small">{c.error}</p>}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card options">
        <h2>Training</h2>
        <div className="option">
          <span>Play as</span>
          <div className="segmented">
            {SIDES.map((s) => (
              <button key={s.value} className={settings.side === s.value ? 'active' : ''} onClick={() => updateSettings({ side: s.value })}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <p className="muted small option-help">
          Auto uses each chapter's board orientation. Both means you play every move.
        </p>
        <div className="option">
          <span>Line order</span>
          <div className="segmented">
            {ORDERS.map((o) => (
              <button key={o.value} className={settings.order === o.value ? 'active' : ''} onClick={() => updateSettings({ order: o.value })}>
                {o.label}
              </button>
            ))}
          </div>
        </div>
        <div className="option">
          <label htmlFor="maxPly">Max depth</label>
          <div className="row">
            <input
              id="maxPly"
              type="range"
              min={0}
              max={25}
              value={Math.ceil(settings.maxPly / 2)}
              onChange={(e) => updateSettings({ maxPly: Number(e.target.value) * 2 })}
            />
            <span className="range-value">{settings.maxPly ? `${settings.maxPly / 2} moves` : 'Full lines'}</span>
          </div>
        </div>
        <label className="option toggle">
          <span>Auto-advance to next line</span>
          <input type="checkbox" checked={settings.autoAdvance} onChange={(e) => updateSettings({ autoAdvance: e.target.checked })} />
        </label>
      </section>

      {weak.length === 0 && weakCard}

      <div className="start-bar">
        <span>
          <strong>{lines.length}</strong> line{lines.length === 1 ? '' : 's'} from {chosen.length} chapter
          {chosen.length === 1 ? '' : 's'}
        </span>
        <button className="btn btn-primary btn-large" onClick={start} disabled={!lines.length}>
          <Icon name="play" /> Start training
        </button>
      </div>
    </div>
  );
}
