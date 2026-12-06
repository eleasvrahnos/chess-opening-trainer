import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { type Account, type StudyMeta, fetchStudies, parseStudyRef } from '../lib/lichess';
import { type RecentStudy, forgetStudy, getRecentStudies, saveCachedStudy } from '../lib/storage';
import { parseStudy } from '../lib/study';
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
  const [list, setList] = useState<{ owner: string; studies?: StudyMeta[]; error?: string } | null>(null);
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
  }, []);

  useEffect(() => {
    if (!listOwner) return;
    let cancelled = false;
    fetchStudies(listOwner)
      .then((s) => !cancelled && setList({ owner: listOwner, studies: s }))
      .catch((e) => !cancelled && setList({ owner: listOwner, error: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelled = true;
    };
  }, [listOwner]);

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
          {listError && <p className="error">{listError}</p>}
          {studies && !studies.length && <p className="muted">No studies found.</p>}
          <ul className="study-list">
            {filtered.map((s) => (
              <li key={s.id}>
                <a href={`#/study/${s.id}`}>
                  <span className="study-name">{s.name}</span>
                  <span className="muted small">{formatDate(s.updatedAt)}</span>
                </a>
              </li>
            ))}
          </ul>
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
