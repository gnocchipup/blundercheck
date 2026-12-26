import { Chess } from 'chess.js';
import { MATE_CP, OPENING_PLIES, type Game } from './features';

/** Anything that speaks UCI one line at a time (a Web Worker here, a Node module in the test script). */
export interface UciEngine {
  send(cmd: string): void;
  onLine: ((line: string) => void) | null;
  terminate(): void;
}

export interface Prepared {
  ucis: string[];
  /** How the final position ends, if the game ended on the board. */
  end: 'mate' | 'draw' | null;
}

/** Replay SAN moves to get UCI moves. Returns null if the game cannot be replayed. */
export function prepare(moves: string[]): Prepared | null {
  const chess = new Chess();
  const ucis: string[] = [];
  try {
    for (const san of moves) {
      const m = chess.move(san);
      ucis.push(m.from + m.to + (m.promotion ?? ''));
    }
  } catch {
    return null;
  }
  return { ucis, end: chess.isCheckmate() ? 'mate' : chess.isStalemate() || chess.isInsufficientMaterial() ? 'draw' : null };
}

const aborted = () => new DOMException('Aborted', 'AbortError');

export function waitFor(engine: UciEngine, done: (line: string) => boolean, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(aborted());
    const finish = (err?: Error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      engine.onLine = null;
      if (err) reject(err);
      else resolve();
    };
    const onAbort = () => finish(aborted());
    const timer = setTimeout(() => finish(new Error('The engine stopped responding.')), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    engine.onLine = (line) => {
      if (done(line)) finish();
    };
  });
}

export async function handshake(engine: UciEngine, signal?: AbortSignal): Promise<void> {
  const ok = waitFor(engine, (l) => l.includes('uciok'), 15000, signal);
  engine.send('uci');
  await ok;
  const ready = waitFor(engine, (l) => l.includes('readyok'), 30000, signal);
  engine.send('setoption name Hash value 16');
  engine.send('isready');
  await ready;
}

/**
 * Evaluate every position from the end of the opening to the end of the game.
 * Returns white-POV centipawns indexed by plies played (null inside the opening).
 */
export async function evalGame(
  engine: UciEngine,
  game: Pick<Game, 'moves' | 'winner'>,
  nodes: number,
  onPosition?: () => void,
  signal?: AbortSignal,
): Promise<(number | null)[] | null> {
  const prep = prepare(game.moves);
  if (!prep) return null;
  const n = prep.ucis.length;
  const evals: (number | null)[] = new Array(n + 1).fill(null);
  engine.send('ucinewgame');
  for (let k = OPENING_PLIES; k <= n; k++) {
    if (k === n && prep.end) {
      evals[k] = prep.end === 'draw' ? 0 : n % 2 === 1 ? MATE_CP : -MATE_CP;
      onPosition?.();
      continue;
    }
    const sign = k % 2 === 0 ? 1 : -1;
    let score: number | null = null;
    const done = waitFor(
      engine,
      (line) => {
        if (line.startsWith('info')) {
          const m = / score (cp|mate) (-?\d+)/.exec(line);
          if (m) {
            const v = Number(m[2]);
            score = m[1] === 'cp' ? sign * v : sign * (v > 0 ? MATE_CP : -MATE_CP);
          }
          return false;
        }
        return line.startsWith('bestmove');
      },
      60000,
      signal,
    );
    engine.send(`position startpos moves ${prep.ucis.slice(0, k).join(' ')}`);
    engine.send(`go nodes ${nodes}`);
    try {
      await done;
    } catch (e) {
      engine.send('stop');
      throw e;
    }
    evals[k] = score;
    onPosition?.();
  }
  return evals;
}

/** Positions `evalGame` will search for a game of this many plies. */
export const positionsIn = (plies: number) => Math.max(0, plies - OPENING_PLIES + 1);

// ---------------------------------------------------------------- browser

let assets: Promise<{ js: string; wasmHref: string }> | null = null;

/** Stockfish 19 lite (single-threaded) ships inside the page; nothing is fetched from a CDN. */
function loadAssets() {
  assets ??= (async () => {
    const [{ default: js }, { default: wasmUrl }] = await Promise.all([
      import('stockfish/bin/stockfish-19-lite-single.js?raw'),
      import('stockfish/bin/stockfish-19-lite-single.wasm?url'),
    ]);
    // In the built page this is a data: URL; in dev it is a path that the worker needs in absolute form.
    return { js, wasmHref: wasmUrl.startsWith('data:') ? wasmUrl : new URL(wasmUrl, window.location.href).href };
  })();
  assets.catch(() => {
    assets = null;
  });
  return assets;
}

async function createWorkerEngine(signal?: AbortSignal): Promise<UciEngine> {
  const { js, wasmHref } = await loadAssets();
  // The loader looks for its .wasm next to the script, or at a path given in
  // the URL hash. The script runs from a Blob here, so write the location of
  // the wasm into it. A data: URL works on any origin, including pages opened
  // from disk or sandboxed iframes, where a worker cannot read the page's Blobs.
  const needle = 'self.location.hash.substr(1)';
  if (!js.includes(needle)) throw new Error('The bundled Stockfish loader is not the version this page expects.');
  const patched = js.replace(needle, () => JSON.stringify(encodeURIComponent(wasmHref)));
  const jsUrl = URL.createObjectURL(new Blob([patched], { type: 'text/javascript' }));
  const worker = new Worker(jsUrl);
  const engine: UciEngine = {
    onLine: null,
    send: (cmd) => worker.postMessage(cmd),
    terminate: () => {
      worker.terminate();
      URL.revokeObjectURL(jsUrl);
    },
  };
  let failed: ((e: Error) => void) | null = null;
  worker.onmessage = (ev) => {
    if (typeof ev.data !== 'string') return;
    for (const line of ev.data.split('\n')) engine.onLine?.(line);
  };
  worker.onerror = (ev) => failed?.(new Error(ev.message || 'The engine failed to start.'));
  try {
    await Promise.race([handshake(engine, signal), new Promise<never>((_, reject) => (failed = reject))]);
  } catch (e) {
    engine.terminate();
    throw e;
  }
  return engine;
}

export class EnginePool {
  private constructor(private engines: UciEngine[]) {}

  get size() {
    return this.engines.length;
  }

  static async create(signal?: AbortSignal): Promise<EnginePool> {
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    const want = Math.min(4, Math.max(1, cores - 1));
    // Start one first: if it cannot run here, there is no point trying four.
    const first = await createWorkerEngine(signal);
    const rest = await Promise.allSettled(Array.from({ length: want - 1 }, () => createWorkerEngine(signal)));
    const engines = [first];
    for (const r of rest) if (r.status === 'fulfilled') engines.push(r.value);
    if (signal?.aborted) {
      engines.forEach((e) => e.terminate());
      throw aborted();
    }
    return new EnginePool(engines);
  }

  async forEach<T>(items: T[], run: (engine: UciEngine, item: T) => Promise<void>, signal?: AbortSignal) {
    let next = 0;
    await Promise.all(this.engines.map(async engine => {
      while (next < items.length) {
        if (signal?.aborted || !this.engines.length) throw aborted();
        await run(engine, items[next++]);
      }
    }));
  }

  /** Analyse games across all engines. `onGame` fires as each game finishes (evals null if it could not be replayed). */
  async analyse(
    games: Game[],
    nodes: number,
    onPosition: () => void,
    onGame: (game: Game, evals: (number | null)[] | null) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.forEach(games, async (engine, game) => {
      const evals = await evalGame(engine, game, nodes, onPosition, signal);
      onGame(game, evals);
    }, signal);
  }

  dispose() {
    this.engines.forEach((e) => e.terminate());
    this.engines = [];
  }
}

// ---------------------------------------------------------------- cache

const CACHE_KEY = 'fairplay.evals.v1';
const CACHE_MAX = 250;
type Cache = Record<string, { n: number; t: number; e: (number | null)[] }>;

function readCache(): Cache {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') ?? {};
  } catch {
    return {};
  }
}

/** Evals from an earlier run, if they were searched at least this deeply. */
export function cachedEvals(ids: string[], nodes: number): Map<string, (number | null)[]> {
  const c = readCache();
  const out = new Map<string, (number | null)[]>();
  for (const id of ids) if (c[id] && c[id].n >= nodes) out.set(id, c[id].e);
  return out;
}

export function storeEvals(entries: [string, (number | null)[]][], nodes: number) {
  if (!entries.length) return;
  const c = readCache();
  for (const [id, e] of entries) c[id] = { n: nodes, t: Date.now(), e };
  const keys = Object.keys(c);
  if (keys.length > CACHE_MAX) {
    keys.sort((a, b) => c[a].t - c[b].t);
    for (const k of keys.slice(0, keys.length - CACHE_MAX)) delete c[k];
  }
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(c));
  } catch {
    // A full or unavailable store must not destroy the previous cache.
  }
}
