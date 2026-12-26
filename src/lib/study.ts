import { BAND_CENTERS, bandOf } from './baseline';
import type { DiffModel } from './difficulty';
import { extractRows, fromLichessJson, slimRow, type Row } from './features';
import { isAbort, LichessError, type LichessClient } from './lichess';

export interface StudyConfig {
  /** Seed players to sample in each 200-point rating band. */
  perBand: number;
  /** Analysed rated blitz games to request per seed player. */
  gamesPerPlayer: number;
  /** Accounts marked by Lichess to follow up on. */
  maxFlagged: number;
}

export interface StudyProgress {
  stage: 'seeds' | 'games' | 'flags' | 'flagged' | 'done';
  note: string;
  seedsDone: number;
  seedsTarget: number;
  rowsAdded: number;
  flaggedFound: number;
  rows: Row[];
}

interface Candidate {
  name: string;
  rating: number;
}

/**
 * Extends the baseline through the Lichess API, one slow request at a time:
 *  1. take players of every strength from recent blitz arenas,
 *  2. pull each one's already-analysed rated blitz games (server evals included),
 *  3. ask Lichess which of the accounts seen have since been marked for a ToS violation,
 *  4. pull those accounts' analysed games as a comparison cohort.
 */
export async function runStudy(
  client: LichessClient,
  cfg: StudyConfig,
  existing: Row[],
  onProgress: (p: StudyProgress) => void,
  signal: AbortSignal,
  model?: DiffModel | null,
): Promise<Row[]> {
  const rows = [...existing];
  const seen = new Set(rows.map((r) => r.g + '/' + r.p));
  const fetched = new Set<string>();
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.p, (counts.get(r.p) ?? 0) + 1);
  for (const [p, n] of counts) if (n >= 5) fetched.add(p);

  const target = cfg.perBand * BAND_CENTERS.length;
  const state: StudyProgress = { stage: 'seeds', note: 'Looking for recent blitz arenas…', seedsDone: 0, seedsTarget: target, rowsAdded: 0, flaggedFound: 0, rows };
  const report = (patch: Partial<StudyProgress>) => onProgress(Object.assign(state, patch, { rows }));
  report({});

  const add = (r: Row, flagged = false) => {
    const key = r.g + '/' + r.p;
    if (seen.has(key)) return false;
    seen.add(key);
    const s = slimRow(r);
    if (flagged) s.fl = 1;
    rows.push(s);
    state.rowsAdded++;
    return true;
  };

  // 1 — seed players from arenas, where every rating band shows up.
  const pools: Candidate[][] = BAND_CENTERS.map(() => []);
  const list = await client.arenas(signal);
  const arenas = [...(Array.isArray(list?.finished) ? list.finished : []), ...(Array.isArray(list?.started) ? list.started : [])]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .filter((t: any) => t?.id && t?.perf?.key === 'blitz' && (t?.variant?.key ?? 'standard') === 'standard' && (t?.nbPlayers ?? 0) >= 30)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .sort((a: any, b: any) => b.nbPlayers - a.nbPlayers)
    .slice(0, 3);
  if (!arenas.length) throw new LichessError('No recent blitz arenas to draw players from. Try again a little later.', 0);
  for (const t of arenas) {
    report({ note: `Reading the standings of “${t.fullName ?? t.id}”…` });
    const standings = await client.arenaResults(t.id, 300, signal);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const p of standings as any[]) {
      if (typeof p?.username === 'string' && typeof p?.rating === 'number' && p.title !== 'BOT') pools[bandOf(p.rating)].push({ name: p.username, rating: p.rating });
    }
  }

  // 2 — analysed games of seed players; their opponents become new candidates.
  const done = BAND_CENTERS.map(() => 0);
  let budget = target * 2;
  while (budget > 0) {
    let b = -1;
    for (let i = 0; i < pools.length; i++) {
      if (done[i] < cfg.perBand && pools[i].length && (b < 0 || done[i] < done[b])) b = i;
    }
    if (b < 0) break;
    const cand = pools[b].splice(Math.floor(Math.random() * pools[b].length), 1)[0];
    const id = cand.name.toLowerCase();
    if (fetched.has(id)) continue;
    fetched.add(id);
    budget--;
    report({ stage: 'games', note: `Analysed blitz games of a ${cand.rating}-rated player…` });
    let raw: unknown[];
    try {
      raw = await client.games(cand.name, { max: cfg.gamesPerPlayer, analysedOnly: true }, signal);
    } catch (e) {
      if (isAbort(e) || !(e instanceof LichessError) || e.status === 429 || e.status === 0) throw e;
      continue;
    }
    let own = 0;
    for (const o of raw) {
      const g = fromLichessJson(o);
      if (!g) continue;
      for (const r of extractRows(g, g.evals, { model })) {
        const fresh = add(r);
        if (r.p === id) own += fresh ? 1 : 0;
        else pools[bandOf(r.r)].push({ name: r.p, rating: r.r });
      }
    }
    if (own >= 3) {
      done[b]++;
      state.seedsDone++;
    }
    report({});
  }

  // 3 — which of these accounts has Lichess marked since?
  const ids = [...new Set(rows.filter((r) => !r.p.startsWith('#')).map((r) => r.p))];
  const flagged = new Set<string>();
  for (let i = 0; i < ids.length; i += 300) {
    report({ stage: 'flags', note: `Checking account status (${Math.min(i + 300, ids.length)} of ${ids.length})…` });
    const users = await client.users(ids.slice(i, i + 300), signal);
    for (const u of users) if (u?.tosViolation && typeof u.id === 'string') flagged.add(u.id);
  }
  for (const r of rows) {
    if (flagged.has(r.p)) r.fl = 1;
  }
  report({ flaggedFound: flagged.size });

  // 4 — more games from the marked accounts, so they can be scored as a cohort.
  let followed = 0;
  for (const id of flagged) {
    if (followed >= cfg.maxFlagged) break;
    if (rows.filter((r) => r.p === id).length >= 20) continue;
    followed++;
    report({ stage: 'flagged', note: `Analysed games of marked account ${followed} of ${Math.min(flagged.size, cfg.maxFlagged)}…` });
    let raw: unknown[];
    try {
      raw = await client.games(id, { max: 40, analysedOnly: true }, signal);
    } catch (e) {
      if (isAbort(e) || !(e instanceof LichessError) || e.status === 429 || e.status === 0) throw e;
      continue;
    }
    for (const o of raw) {
      const g = fromLichessJson(o);
      if (!g) continue;
      for (const r of extractRows(g, g.evals, { model })) if (r.p === id) add(r, true);
    }
    report({});
  }

  report({ stage: 'done', note: 'Study extended.' });
  return rows;
}

const KEY = 'fairplay.study.v1';

export function loadStudyRows(): Row[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? (v as Row[]).filter((r) => r && typeof r.acc === 'number' && typeof r.r === 'number') : [];
  } catch {
    return [];
  }
}

export function saveStudyRows(rows: Row[]): boolean {
  try {
    if (rows.length) localStorage.setItem(KEY, JSON.stringify(rows));
    else localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
