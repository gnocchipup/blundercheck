/**
 * A deliberately slow Lichess API client.
 *
 * Lichess asks for: one request at a time, and a full minute of silence after
 * any HTTP 429. This client enforces both, plus a pause between requests.
 */

const BASE = 'https://lichess.org';

export type NetPhase = 'idle' | 'pausing' | 'fetching' | 'cooldown';
export interface NetState {
  phase: NetPhase;
  /** Epoch ms when the current pause/cooldown ends. */
  until: number;
  requests: number;
  rateLimited: number;
}

export class LichessError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const onAbort = () => {
      clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

interface Reply {
  status: number;
  ok: boolean;
  body: string;
}

export class LichessClient {
  /** Minimum silence between the end of one request and the start of the next. */
  gapMs = 1500;
  /** Silence after a 429, per Lichess' API guidelines (a full minute, plus margin). */
  cooldownMs = 65000;
  private chain: Promise<unknown> = Promise.resolve();
  private lastDone = 0;
  private cooldownUntil = 0;
  private state: NetState = { phase: 'idle', until: 0, requests: 0, rateLimited: 0 };
  private listeners = new Set<(s: NetState) => void>();

  subscribe(fn: (s: NetState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private set(patch: Partial<NetState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn(this.state));
  }

  /**
   * Queue a request and read its whole body. Requests never overlap, whatever
   * the caller does: the next one starts only after this body has been read
   * and the pause has elapsed.
   */
  private fetchText(path: string, init: RequestInit, signal?: AbortSignal): Promise<Reply> {
    const job = async (): Promise<Reply> => {
      try {
        for (let attempt = 0; ; attempt++) {
          const until = Math.max(this.lastDone + this.gapMs, this.cooldownUntil);
          const wait = until - Date.now();
          if (wait > 0) {
            this.set({ phase: this.cooldownUntil > Date.now() ? 'cooldown' : 'pausing', until });
            await sleep(wait, signal);
          }
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          this.set({ phase: 'fetching', until: 0, requests: this.state.requests + 1 });
          let res: Response;
          let body: string;
          try {
            res = await fetch(BASE + path, { ...init, signal });
            // The server limit belongs to the shared client even if the caller cancels.
            if (res.status === 429) {
              this.cooldownUntil = Date.now() + this.cooldownMs;
              this.set({ phase: 'cooldown', until: this.cooldownUntil, rateLimited: this.state.rateLimited + 1 });
            }
            body = await res.text();
          } catch (e) {
            if (isAbort(e)) throw e;
            throw new LichessError('Could not reach lichess.org. Check your connection and try again.', 0);
          } finally {
            this.lastDone = Date.now();
          }
          if (res.status !== 429) return { status: res.status, ok: res.ok, body };
          if (attempt >= 3) {
            throw new LichessError('Lichess is still rate-limiting this connection. Give it a few minutes before trying again.', 429);
          }
        }
      } finally {
        this.set({ phase: 'idle', until: 0 });
      }
    };
    const p = this.chain.then(job);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private check(r: Reply): Reply {
    if (r.status === 404) throw new LichessError('Lichess has no account by that name.', 404);
    if (!r.ok) throw new LichessError(`Lichess answered with an error (HTTP ${r.status}).`, r.status);
    return r;
  }

  private async ndjson(path: string, signal?: AbortSignal): Promise<unknown[]> {
    const r = this.check(await this.fetchText(path, { headers: { Accept: 'application/x-ndjson' } }, signal));
    const out: unknown[] = [];
    for (const line of r.body.split('\n')) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        /* a truncated last line is not worth failing over */
      }
    }
    return out;
  }

  private async json(path: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
    const r = this.check(await this.fetchText(path, init, signal));
    try {
      return JSON.parse(r.body);
    } catch {
      throw new LichessError('Lichess sent a reply this app could not read.', r.status);
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  user(name: string, signal?: AbortSignal): Promise<any> {
    return this.json(`/api/user/${encodeURIComponent(name)}`, { headers: { Accept: 'application/json' } }, signal);
  }

  /** Latest rated blitz games, newest first, with clocks and (where they exist) server evals. */
  games(name: string, opts: { max: number; analysedOnly?: boolean }, signal?: AbortSignal): Promise<unknown[]> {
    const q = new URLSearchParams({
      max: String(opts.max),
      rated: 'true',
      perfType: 'blitz',
      moves: 'true',
      clocks: 'true',
      evals: 'true',
      opening: 'false',
      tags: 'false',
    });
    if (opts.analysedOnly) q.set('analysed', 'true');
    return this.ndjson(`/api/games/user/${encodeURIComponent(name)}?${q}`, signal);
  }

  /** Public account status for up to 300 ids per call (one request). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async users(ids: string[], signal?: AbortSignal): Promise<any[]> {
    const data = await this.json('/api/users', { method: 'POST', body: ids.slice(0, 300).join(','), headers: { 'Content-Type': 'text/plain' } }, signal);
    return Array.isArray(data) ? data : [];
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  arenas(signal?: AbortSignal): Promise<any> {
    return this.json('/api/tournament', { headers: { Accept: 'application/json' } }, signal);
  }

  arenaResults(id: string, nb: number, signal?: AbortSignal): Promise<unknown[]> {
    return this.ndjson(`/api/tournament/${encodeURIComponent(id)}/results?nb=${nb}`, signal);
  }
}

export const lichess = new LichessClient();
