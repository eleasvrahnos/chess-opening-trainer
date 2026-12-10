const LICHESS = 'https://lichess.org';
const EXPLORER = 'https://explorer.lichess.ovh';
const CLIENT_ID = 'chess-opening-trainer';
const SCOPES = ['study:read'];
const TOKEN_KEY = 'cot.lichessToken';
const PKCE_KEY = 'cot.pkce';

export class LichessError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** True for requests that failed or timed out for lack of a working connection. */
export function isNetworkError(e: unknown): boolean {
  if (e instanceof TypeError) return true;
  if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) return true;
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

// Wi-Fi without real internet (e.g. on a plane) can leave requests hanging, so give up eventually.
const REQUEST_TIMEOUT_MS = 20_000;

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

function redirectUri(): string {
  return `${location.origin}${location.pathname}`;
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function randomString(byteLength = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

async function sha256(input: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)));
}

/** Redirects to lichess to authorize read access to studies (OAuth 2 PKCE, no client secret needed). */
export async function startLogin(returnHash = location.hash): Promise<void> {
  const verifier = randomString(48);
  const state = randomString(16);
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state, returnHash }));
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: base64Url(await sha256(verifier)),
    scope: SCOPES.join(' '),
    state,
  });
  location.assign(`${LICHESS}/oauth?${params}`);
}

/** Completes the OAuth flow if the current URL is a lichess redirect. Returns true if a login happened. */
export async function handleLoginRedirect(): Promise<boolean> {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  if (!code && !error) return false;

  const saved = JSON.parse(sessionStorage.getItem(PKCE_KEY) ?? 'null') as {
    verifier: string;
    state: string;
    returnHash: string;
  } | null;
  sessionStorage.removeItem(PKCE_KEY);
  history.replaceState(null, '', `${url.pathname}${saved?.returnHash ?? ''}`);

  if (error) throw new Error(url.searchParams.get('error_description') ?? `Lichess login failed: ${error}`);
  if (!saved || saved.state !== url.searchParams.get('state')) throw new Error('Login failed: state mismatch. Please try again.');

  const res = await fetch(`${LICHESS}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: code!,
      code_verifier: saved.verifier,
      redirect_uri: redirectUri(),
      client_id: CLIENT_ID,
    }),
  });
  if (!res.ok) throw new Error(`Login failed (${res.status}). Please try again.`);
  const data = (await res.json()) as { access_token: string };
  setToken(data.access_token);
  return true;
}

export async function logout(): Promise<void> {
  const token = getToken();
  setToken(null);
  if (token) {
    await fetch(`${LICHESS}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(
      () => undefined,
    );
  }
}

async function lichessFetch(
  path: string,
  opts: { auth?: boolean; base?: string; accept?: string; timeoutMs?: number } = {},
): Promise<Response> {
  const token = opts.auth === false ? null : getToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.accept) headers.Accept = opts.accept;
  const res = await fetch(`${opts.base ?? LICHESS}${path}`, {
    headers,
    signal: AbortSignal.timeout(opts.timeoutMs ?? REQUEST_TIMEOUT_MS),
  });
  if (res.status === 401 && token) {
    setToken(null);
    throw new LichessError('Your Lichess session expired. Please log in again.', 401);
  }
  if (res.status === 429) throw new LichessError('Lichess is rate limiting requests. Wait a minute and try again.', 429);
  if (!res.ok) {
    const msg =
      res.status === 404
        ? 'Not found (it may be private — log in to access your private studies).'
        : res.status === 403
          ? "Lichess won't let this study be downloaded (its owner turned off PGN downloads)."
          : '';
    throw new LichessError(msg || `Lichess request failed (${res.status})`, res.status);
  }
  return res;
}

export interface Account {
  id: string;
  username: string;
}

export async function fetchAccount(): Promise<Account> {
  return (await lichessFetch('/api/account')).json();
}

export interface StudyMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export async function fetchStudies(username: string): Promise<StudyMeta[]> {
  const text = await (await lichessFetch(`/api/study/by/${encodeURIComponent(username)}`)).text();
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as StudyMeta)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function fetchStudyPgn(studyId: string): Promise<string> {
  const params = new URLSearchParams({ clocks: 'false', comments: 'true', variations: 'true', orientation: 'true' });
  return (await lichessFetch(`/api/study/${studyId}.pgn?${params}`)).text();
}

/** Accepts a study URL (optionally with a chapter) or a bare 8-character study id. */
export function parseStudyRef(input: string): { studyId: string; chapterId?: string } | null {
  const s = input.trim();
  const m = s.match(/study\/([A-Za-z0-9]{8})(?:\/([A-Za-z0-9]{8}))?/);
  if (m) return { studyId: m[1], chapterId: m[2] };
  if (/^[A-Za-z0-9]{8}$/.test(s)) return { studyId: s };
  return null;
}

export interface CloudEvalPv {
  moves: string;
  cp?: number;
  mate?: number;
}

export interface CloudEval {
  fen: string;
  depth: number;
  pvs: CloudEvalPv[];
}

/** Engine evaluation from lichess' cloud cache. Returns null when the position is not cached. */
export async function fetchCloudEval(fen: string, multiPv = 3): Promise<CloudEval | null> {
  try {
    return await (await lichessFetch(`/api/cloud-eval?${new URLSearchParams({ fen, multiPv: String(multiPv) })}`, { auth: false })).json();
  } catch (e) {
    if (e instanceof LichessError && e.status === 404) return null;
    throw e;
  }
}

export interface ExplorerMove {
  uci: string;
  san: string;
  white: number;
  draws: number;
  black: number;
  averageRating?: number;
  opening?: { eco: string; name: string } | null;
}

export interface ExplorerResult {
  white: number;
  draws: number;
  black: number;
  moves: ExplorerMove[];
  opening?: { eco: string; name: string } | null;
}

export async function fetchMastersExplorer(fen: string): Promise<ExplorerResult> {
  const params = new URLSearchParams({ fen, moves: '8', topGames: '0' });
  return (await lichessFetch(`/masters?${params}`, { auth: false, base: EXPLORER })).json();
}

export function analysisUrl(fen: string, color: 'white' | 'black'): string {
  return `${LICHESS}/analysis/standard/${fen.replace(/ /g, '_')}?color=${color}`;
}

export interface LichessGamePlayer {
  user?: { name: string; id: string };
  rating?: number;
  aiLevel?: number;
}

export interface LichessGame {
  id: string;
  rated?: boolean;
  variant: string;
  speed: string;
  createdAt: number;
  players: { white: LichessGamePlayer; black: LichessGamePlayer };
  /** Space-separated SAN. */
  moves: string;
  initialFen?: string;
  /** Lichess server analysis, if the game was analyzed: White's view after each move. */
  analysis?: { eval?: number; mate?: number }[];
}

export type GameSpeed = 'bullet' | 'blitz' | 'rapid' | 'classical';

/** A user's most recent finished games, newest first. */
export async function fetchUserGames(username: string, opts: { max: number; speeds: GameSpeed[] }): Promise<LichessGame[]> {
  const params = new URLSearchParams({
    max: String(opts.max),
    perfType: opts.speeds.join(','),
    moves: 'true',
    evals: 'true',
    clocks: 'false',
    opening: 'false',
    finished: 'true',
  });
  try {
    const res = await lichessFetch(`/api/games/user/${encodeURIComponent(username)}?${params}`, {
      accept: 'application/x-ndjson',
      timeoutMs: 90_000,
    });
    return parseNdjson<LichessGame>(await res.text());
  } catch (e) {
    if (e instanceof LichessError && e.status === 404) throw new LichessError(`No Lichess user called "${username}".`, 404);
    throw e;
  }
}

export function gameUrl(gameId: string, color: 'white' | 'black', ply: number): string {
  return `${LICHESS}/${gameId}${color === 'black' ? '/black' : ''}#${ply}`;
}

function parseNdjson<T>(text: string): T[] {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);
}

/** A user's current Lichess rating for a time control, or null if they haven't played it. */
export async function fetchUserRating(username: string, perf: GameSpeed): Promise<number | null> {
  try {
    const user = (await (await lichessFetch(`/api/user/${encodeURIComponent(username)}`, { auth: false })).json()) as {
      perfs?: Record<string, { rating: number; games: number }>;
    };
    const p = user.perfs?.[perf];
    return p && p.games > 0 ? p.rating : null;
  } catch (e) {
    if (e instanceof LichessError && e.status === 404) throw new LichessError(`No Lichess user called "${username}".`, 404);
    throw e;
  }
}

export interface ArenaSummary {
  id: string;
  fullName: string;
  rated: boolean;
  status: number;
  finishesAt: number;
  nbPlayers: number;
  variant: { key: string };
  perf: { key: string };
  maxRating?: { rating: number };
  minRating?: { rating: number };
}

/** Lichess' most recently finished arenas (hourly arenas run around the clock at every level). */
export async function fetchFinishedArenas(): Promise<ArenaSummary[]> {
  const res = await lichessFetch('/api/tournament', { auth: false });
  const data = (await res.json()) as { finished?: ArenaSummary[] };
  return [...(data.finished ?? [])].sort((a, b) => b.finishesAt - a.finishesAt);
}

/**
 * Streams an arena's games, calling `onGame` as each one arrives (Lichess sends about 25 games a second).
 * Return false from `onGame` to stop the download.
 */
export async function streamArenaGames(arenaId: string, onGame: (game: LichessGame) => boolean): Promise<void> {
  const params = new URLSearchParams({ moves: 'true', evals: 'true', clocks: 'false', opening: 'false' });
  const res = await lichessFetch(`/api/tournament/${arenaId}/games?${params}`, {
    auth: false,
    accept: 'application/x-ndjson',
    timeoutMs: 120_000,
  });
  if (!res.body) {
    for (const g of parseNdjson<LichessGame>(await res.text())) if (!onGame(g)) return;
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line && !onGame(JSON.parse(line) as LichessGame)) return;
      }
      if (done) break;
    }
    if (buffer.trim()) onGame(JSON.parse(buffer) as LichessGame);
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

export function studyUrl(studyId: string, chapterId?: string): string {
  return `${LICHESS}/study/${studyId}${chapterId ? `/${chapterId}` : ''}`;
}
