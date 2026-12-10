/** An engine score from the point of view of the side to move. */
export interface Score {
  cp?: number;
  mate?: number;
}

export interface SearchLine {
  multipv: number;
  depth: number;
  score: Score;
  /** Principal variation in engine UCI, starting with the root move. */
  pv: string[];
}

export interface SearchOptions {
  nodes: number;
  multiPv?: number;
  /** Only search these root moves (engine UCI). */
  searchMoves?: string[];
}

/** A way to talk UCI to an engine: a Web Worker in the browser, the npm module in tests. */
export interface UciTransport {
  send(command: string): void;
  listen(onLine: (line: string) => void, onError: (error: Error) => void): void;
  terminate(): void;
}

export const ENGINE_FILE = 'stockfish-19-lite-single.js';

/** Parses a final `info` line with a score and PV. Bound-only and progress lines return null. */
export function parseInfo(line: string): SearchLine | null {
  if (!line.startsWith('info ')) return null;
  const t = line.split(' ');
  const scoreAt = t.indexOf('score');
  const pvAt = t.indexOf('pv');
  if (scoreAt < 0 || pvAt < 0 || t.includes('lowerbound') || t.includes('upperbound')) return null;
  const num = (key: string, fallback: number) => {
    const i = t.indexOf(key);
    return i >= 0 ? Number(t[i + 1]) : fallback;
  };
  const value = Number(t[scoreAt + 2]);
  return {
    multipv: num('multipv', 1),
    depth: num('depth', 0),
    score: t[scoreAt + 1] === 'mate' ? { mate: value } : { cp: value },
    pv: t.slice(pvAt + 1).filter(Boolean),
  };
}

/** Runs one UCI command at a time, so callers can share an engine without interleaving searches. */
export class Engine {
  private readonly transport: UciTransport;
  private chain: Promise<unknown> = Promise.resolve();
  private onLine: ((line: string) => void) | null = null;
  private onFail: ((error: Error) => void) | null = null;
  private error: Error | null = null;

  constructor(transport: UciTransport) {
    this.transport = transport;
    transport.listen(
      (line) => this.onLine?.(line),
      (error) => {
        this.error ??= error;
        this.onFail?.(error);
      },
    );
    void this.exclusive(async () => {
      await this.command('uci', (l) => l === 'uciok');
      transport.send('setoption name Hash value 32');
      await this.command('isready', (l) => l === 'readyok');
    }).catch(() => undefined);
  }

  /** Resolves once the engine has loaded; rejects if it couldn't. */
  ready(): Promise<void> {
    return this.exclusive(async () => undefined);
  }

  /** Clears the hash so results don't depend on earlier, unrelated searches. */
  newGame(): Promise<void> {
    return this.exclusive(async () => {
      this.transport.send('ucinewgame');
      await this.command('isready', (l) => l === 'readyok');
    });
  }

  /** Searches a position. Lines come back best first (by MultiPV rank), one per root move. */
  search(fen: string, opts: SearchOptions, signal?: AbortSignal): Promise<SearchLine[]> {
    return this.exclusive(async () => {
      signal?.throwIfAborted();
      const lines = new Map<number, { line: SearchLine; seq: number }>();
      let seq = 0;
      this.transport.send(`setoption name MultiPV value ${opts.multiPv ?? 1}`);
      this.transport.send(`position fen ${fen}`);
      const stop = () => this.transport.send('stop');
      signal?.addEventListener('abort', stop, { once: true });
      try {
        const restrict = opts.searchMoves?.length ? ` searchmoves ${opts.searchMoves.join(' ')}` : '';
        await this.command(
          `go nodes ${opts.nodes}${restrict}`,
          (l) => l.startsWith('bestmove'),
          (l) => {
            const info = parseInfo(l);
            if (info) lines.set(info.multipv, { line: info, seq: seq++ });
          },
        );
      } finally {
        signal?.removeEventListener('abort', stop);
      }
      signal?.throwIfAborted();
      // A search cut off mid-iteration can leave an older line for a move that has since moved to another rank.
      const newest = new Map<string, { line: SearchLine; seq: number }>();
      for (const entry of lines.values()) {
        const prev = newest.get(entry.line.pv[0]);
        if (!prev || entry.seq > prev.seq) newest.set(entry.line.pv[0], entry);
      }
      return [...newest.values()].map((e) => e.line).sort((a, b) => a.multipv - b.multipv);
    });
  }

  terminate() {
    this.error ??= new Error('The engine was stopped.');
    this.onFail?.(this.error);
    this.transport.terminate();
  }

  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(() => {
      if (this.error) throw this.error;
      return task();
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  private command(cmd: string, isDone: (line: string) => boolean, onLine?: (line: string) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.error) {
        reject(this.error);
        return;
      }
      const finish = () => {
        this.onLine = null;
        this.onFail = null;
      };
      this.onLine = (line) => {
        onLine?.(line);
        if (isDone(line)) {
          finish();
          resolve();
        }
      };
      this.onFail = (error) => {
        finish();
        reject(error);
      };
      this.transport.send(cmd);
    });
  }
}

/** Stockfish (lite, single-threaded WASM) in a Web Worker. Works on any static host and offline once cached. */
export function createBrowserEngine(): Engine {
  const worker = new Worker(`${import.meta.env.BASE_URL}stockfish/${ENGINE_FILE}`);
  return new Engine({
    send: (cmd) => worker.postMessage(cmd),
    listen: (onLine, onError) => {
      worker.onmessage = (e: MessageEvent) => {
        if (typeof e.data === 'string') onLine(e.data);
      };
      worker.onerror = (e) => {
        e.preventDefault();
        onError(new Error("The chess engine couldn't load. If you're offline, open the app online once so it can be saved."));
      };
    },
    terminate: () => worker.terminate(),
  });
}
