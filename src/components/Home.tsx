import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { type Account, type StudyMeta, fetchStudies, isNetworkError, parseStudyRef } from '../lib/lichess';
import { downloadStudies } from '../lib/offline';
import {
  type RecentStudy,
  cachedStudyIds,
  forgetStudy,
  getRecentStudies,
  loadStudyList,
  saveCachedStudy,
  saveStudyList,
} from '../lib/storage';
import { parseStudy } from '../lib/study';
import { useOnline } from '../lib/useOnline';
import Icon from './Icon';

interface HomeProps {
  account: Account | null;
  authReady: boolean;
  onLogin: () => void;
}

function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function Home({ account, authReady, onLogin }: HomeProps) {
  const [owner, setOwner] = useState<string | null>(null);
  const [list, setList] = useState<{
    owner: string;
    studies?: StudyMeta[];
    error?: string;
    /** Showing the copy saved on this device: still refreshing, or Lichess couldn't be reached. */
    saved?: 'refreshing' | 'unreachable';
  } | null>(null);
  const [downloaded, setDownloaded] = useState<Set<string>>(new Set());
  const [download, setDownload] = useState<{ done: number; total: number; message?: string } | null>(null);
  const online = useOnline();
  const [filter, setFilter] = useState('');
  const [ref, setRef] = useState('');
  const [refError, setRefError] = useState<string | null>(null);
  const [userInput, setUserInput] = useState('');
  const [recent, setRecent] = useState<RecentStudy[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const listOwner = owner ?? account?.username ?? null;
  const currentList = list?.owner === listOwner ? list : null;
  const studies = currentList?.studies ?? null;
  const listError = currentList?.error ?? null;
  const listLoading = !!listOwner && !currentList;

  useEffect(() => {
    void getRecentStudies().then(setRecent);
    void cachedStudyIds().then(setDownloaded);
  }, []);

  // Show the saved study list straight away, then replace it with a fresh one from Lichess.
  useEffect(() => {
    if (!listOwner) return;
    let cancelled = false;
    let fresh = false;
    void loadStudyList(listOwner).then((saved) => {
      if (!cancelled && !fresh && saved) setList({ owner: listOwner, studies: saved, saved: 'refreshing' });
    });
    fetchStudies(listOwner)
      .then((s) => {
        fresh = true;
        if (cancelled) return;
        setList({ owner: listOwner, studies: s });
        void saveStudyList(listOwner, s);
      })
      .catch(async (e) => {
        const saved = await loadStudyList(listOwner);
        if (cancelled) return;
        if (saved) setList({ owner: listOwner, studies: saved, saved: 'unreachable' });
        else
          setList({
            owner: listOwner,
            error: isNetworkError(e)
              ? "You're offline. Your study list will show here after you've loaded it once online."
              : e instanceof Error
                ? e.message
                : String(e),
          });
      });
    return () => {
      cancelled = true;
    };
  }, [listOwner, online]);

  const downloadAll = async () => {
    if (!studies?.length) return;
    const ids = studies.map((s) => s.id);
    setDownload({ done: 0, total: ids.length });
    const result = await downloadStudies(ids, (done) => setDownload({ done, total: ids.length }));
    setDownloaded(await cachedStudyIds());
    const parts = [`Saved ${result.saved} of ${ids.length} studies on this device.`];
    if (result.failed) parts.push(`${result.failed} couldn't be downloaded.`);
    if (result.stoppedEarly) parts.push(result.stoppedEarly);
    setDownload({ done: ids.length, total: ids.length, message: parts.join(' ') });
  };
  const downloading = !!download && !download.message;
  // "Online" can be true on Wi-Fi without internet, so also trust a failed list fetch.
  const reachable = online && currentList?.saved !== 'unreachable';
  const missingCount = studies?.filter((s) => !downloaded.has(s.id)).length ?? 0;

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (studies ?? []).filter((s) => !q || s.name.toLowerCase().includes(q));
  }, [studies, filter]);

  const openRef = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseStudyRef(ref);
    if (!parsed) {
      setRefError('Paste a Lichess study link like lichess.org/study/abcd1234');
      return;
    }
    location.hash = `#/study/${parsed.studyId}${parsed.chapterId ? `?ch=${parsed.chapterId}` : ''}`;
  };

  const browseUser = (e: FormEvent) => {
    e.preventDefault();
    const u = userInput.trim();
    if (!u) return;
    setFilter('');
    setOwner(u);
  };

  const importFile = async (file: File) => {
    setImportError(null);
    const pgn = await file.text();
    const id = `file-${hashString(pgn)}`;
    const name = file.name.replace(/\.pgn$/i, '');
    const parsed = parseStudy(pgn, { id, name, source: 'file' });
    if (!parsed.chapters.some((c) => c.lines.length)) {
      setImportError('No playable moves found in that file.');
      return;
    }
    await saveCachedStudy({ id, name, source: 'file', pgn, fetchedAt: Date.now() });
    location.hash = `#/study/${id}`;
  };

  const removeRecent = async (id: string) => {
    await forgetStudy(id);
    setRecent(await getRecentStudies());
  };

  return (
    <div className="page home">
      <section className="hero">
        <h1>Train your openings</h1>
        <p className="muted">Drill the lines in your Lichess studies, move by move.</p>
      </section>

      {authReady && !account && (
        <section className="card login-card">
          <div>
            <h2>Connect Lichess</h2>
            <p className="muted small">Read-only access, so the trainer can list and load your studies, including private ones.</p>
          </div>
          <button className="btn btn-primary btn-large" onClick={onLogin}>
            Log in with Lichess
          </button>
        </section>
      )}

      <section className="card login-card">
        <div>
          <h2>Don't blunder</h2>
          <p className="muted small">Practice finding a safe move in normal positions from real Lichess games, with a rating.</p>
        </div>
        <a className="btn btn-secondary" href="#/blunders">
          Open <Icon name="next" size={16} />
        </a>
      </section>

      {listOwner && (
        <section className="card">
          <div className="section-head">
            <h2>{owner && owner !== account?.username ? `${owner}'s studies` : 'Your studies'}</h2>
            {account && owner && owner !== account.username && (
              <button className="link-btn small" onClick={() => setOwner(null)}>
                Show mine
              </button>
            )}
          </div>
          {(studies?.length ?? 0) > 6 && (
            <div className="search">
              <Icon name="search" size={16} />
              <input placeholder="Filter studies" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </div>
          )}
          {listLoading && !studies && <p className="muted">Loading studies…</p>}
          {listError && <p className={online ? 'error' : 'muted'}>{listError}</p>}
          {currentList?.saved === 'unreachable' && (
            <p className="muted small">
              {online ? "Couldn't reach Lichess" : "You're offline"}, so this is your saved list. Studies marked{' '}
              <Icon name="check" size={12} /> are on this device.
            </p>
          )}
          {currentList?.saved === 'refreshing' && <p className="muted small">Checking Lichess for updates…</p>}
          {studies && !studies.length && <p className="muted">No studies found.</p>}
          <ul className="study-list">
            {filtered.map((s) => {
              const isSaved = downloaded.has(s.id);
              if (!reachable && !isSaved) {
                return (
                  <li key={s.id} className="unavailable">
                    <span className="study-row">
                      <span className="study-name">{s.name}</span>
                      <span className="muted small">not downloaded</span>
                    </span>
                  </li>
                );
              }
              return (
                <li key={s.id}>
                  <a href={`#/study/${s.id}`}>
                    <span className="study-name">{s.name}</span>
                    <span className="muted small study-date">
                      {isSaved && (
                        <span className="saved-badge" title="Available offline">
                          <Icon name="check" size={14} />
                        </span>
                      )}
                      {formatDate(s.updatedAt)}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
          {reachable && studies && studies.length > 0 && (
            <div className="download-bar">
              <span className="muted small">
                {download?.message ??
                  (downloading
                    ? `Downloading ${Math.min(download.done + 1, download.total)} of ${download.total}…`
                    : missingCount
                      ? `${studies.length - missingCount} of ${studies.length} saved for offline use.`
                      : 'All studies are saved for offline use.')}
              </span>
              <button className="btn btn-secondary btn-small" onClick={downloadAll} disabled={downloading}>
                {missingCount ? 'Download all for offline' : 'Update offline copies'}
              </button>
            </div>
          )}
        </section>
      )}

      <section className="card">
        <h2>Open a study</h2>
        <form className="inline-form" onSubmit={openRef}>
          <input
            placeholder="https://lichess.org/study/…"
            value={ref}
            onChange={(e) => {
              setRef(e.target.value);
              setRefError(null);
            }}
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
          />
          <button className="btn btn-secondary" type="submit">
            Open
          </button>
        </form>
        {refError && <p className="error small">{refError}</p>}
        <form className="inline-form" onSubmit={browseUser}>
          <input
            placeholder="Browse a Lichess user's studies"
            value={userInput}
            onChange={(e) => setUserInput(e.target.value)}
            autoCapitalize="off"
            autoCorrect="off"
          />
          <button className="btn btn-secondary" type="submit">
            Browse
          </button>
        </form>
        <div className="row">
          <button className="btn btn-ghost" onClick={() => fileInput.current?.click()}>
            <Icon name="upload" size={18} /> Import PGN file
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".pgn,application/x-chess-pgn,text/plain"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void importFile(f);
            }}
          />
        </div>
        {importError && <p className="error small">{importError}</p>}
      </section>

      {recent.length > 0 && (
        <section className="card">
          <h2>Recent</h2>
          <ul className="study-list">
            {recent.map((r) => (
              <li key={r.id}>
                <a href={`#/study/${r.id}`}>
                  <span className="study-name">{r.name}</span>
                  <span className="muted small">{r.source === 'file' ? 'PGN file' : 'Lichess'} · available offline</span>
                </a>
                <button className="icon-btn" title="Remove from this device" onClick={() => removeRecent(r.id)}>
                  <Icon name="close" size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
