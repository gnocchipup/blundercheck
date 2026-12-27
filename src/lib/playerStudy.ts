import reference from '../data/critical-reference.json';
import bundled from '../data/baseline.json';
import { BAND_CENTERS, bandOf } from './baseline';
import { eligiblePositions, reviewPositions, type Review } from './critical';
import { PEER_NODES, positionInputs, type PositionInputs } from './criticalFeatures';
import { compareCritical } from './criticalPeers';
import { fromLichessJson } from './features';
import { lichess, LichessError } from './lichess';
import { inRange, performance, playerBand, ratingBand, STUDY_GAMES, studyGames, studyRequest, weights, type Member } from './performance';

type Seed = { id: string; band: number; checked?: boolean };
export type SavedDecision = [gameNumber: number, hit: number, ...PositionInputs];
type StudyMember = Member & { inputsV2?: SavedDecision[] };
export interface PlayerStudy {
  members: StudyMember[];
  queue: Seed[];
  tried: string[];
  target: number;
  focus: number;
}

export const studyVersion = ['v1', bundled.meta.generatedAt, ...reference.beta].join('/');
const key = 'blundercheck.players.' + studyVersion;
export const emptyStudy = (): PlayerStudy => ({ members: [], queue: [], tried: [], target: 1, focus: -1 });

// Keep the existing summary export small and compatible. The separate model
// export uses local game numbers within each player, never Lichess identifiers.
export function playerExport(study: PlayerStudy) {
  const members = study.members.map(({ id: _id, inputsV2: _inputs, ...summary }) => summary);
  return { studyVersion, gamesPerPlayer: STUDY_GAMES, weights, members };
}

export function modelExport(study: PlayerStudy) {
  const members = study.members.flatMap(({ band, quality, consistency, holdout, inputsV2, n, hits, critical }) =>
    inputsV2?.length === n ? [{ band, quality, consistency, holdout, n, hits, critical, decisions: inputsV2 }] : []);
  return { format: 'critical-inputs-v2', sourceVersion: studyVersion, gamesPerPlayer: STUDY_GAMES, members };
}

function saveDecisions(reviews: Iterable<Review>) {
  const games = new Map<string, number>();
  const decisions: SavedDecision[] = [];
  for (const r of reviews) {
    const inputs = positionInputs(r);
    if (!inputs) return null;
    const game = r.candidate.game;
    if (!games.has(game)) games.set(game, games.size);
    decisions.push([games.get(game)!, +(r.rank === 1), ...inputs]);
  }
  return decisions;
}

export function loadPlayers(): PlayerStudy {
  try {
    const s = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Array.isArray(s?.members) && Array.isArray(s.queue) && Array.isArray(s.tried)) return s;
  } catch { /* Storage is checked again before starting. */ }
  return emptyStudy();
}

export function savePlayers(s: PlayerStudy) {
  try {
    localStorage.setItem(key, JSON.stringify(s));
  } catch {
    throw Error('Study paused because the browser could not save progress. Free some site storage before resuming.');
  }
}

export function studyCounts(s: PlayerStudy) {
  return BAND_CENTERS.map((_, band) => s.members.filter(m => m.band === band).length);
}

export function remaining(s: PlayerStudy) {
  return studyCounts(s).reduce((sum, count, i) =>
    sum + (s.focus === -1 || s.focus === i ? Math.max(0, s.target - count) : 0), 0);
}

type Source = Pick<typeof lichess, 'arenas' | 'arenaResults' | 'games' | 'users'>;
type Entry = { username?: string; rating?: number; title?: string };
type Arena = { id: string; perf?: { key?: string }; variant?: { key?: string }; nbPlayers: number };

// The inline score and the calibration cohort use the same full engine review.
export async function reviewStudyGames(selected: ReturnType<typeof studyGames>, signal: AbortSignal,
  progress: (done: number, total: number) => void, review: typeof reviewPositions = reviewPositions) {
  if (selected.length !== STUDY_GAMES) return null;
  const positions = selected.flatMap(({game, row}) => eligiblePositions(game, row.color === 'white', game.evals!));
  let reviews: Review[] = [];
  await review(positions, PEER_NODES, signal, (done, values) => {
    reviews = values;
    if (done % 10 === 0 || done === positions.length) progress(done, positions.length);
  });
  signal.throwIfAborted();
  return compareCritical(reviews, PEER_NODES, reviews.length === positions.length, false);
}

// Checkpoint a copy before searching a player and after completing one. If the
// engine stops mid-player, the queue still contains that account on resume.
export async function runPlayerStudy(initial: PlayerStudy, signal: AbortSignal,
  save: (s: PlayerStudy) => void, report: (note: string) => void,
  client: Source = lichess, review: typeof reviewPositions = reviewPositions) {
  const state = structuredClone(initial);
  const checkpoint = () => save(structuredClone(state));
  checkpoint();
  const known = new Set([...state.tried, ...state.queue.map(s => s.id), ...state.members.map(m => m.id)]);
  const queued = BAND_CENTERS.map((_, i) => state.queue.filter(s => s.band === i).length);
  const add = (name?: string, rating?: number, title?: string) => {
    if (!name || title === 'BOT' || rating == null || !inRange(rating)) return;
    const id = name.toLowerCase(), band = bandOf(rating);
    if (known.has(id) || queued[band] >= 350) return;
    known.add(id);
    queued[band]++;
    state.queue.push({ id, band });
  };
  let seeded = false;
  let attempts = 0;
  const budget = Math.max(60, remaining(state) * 12);
  while (remaining(state)) {
    signal.throwIfAborted();
    if (++attempts > budget) throw Error('Paused after many candidate checks. Resume to continue with the remaining names.');
    const counts = studyCounts(state);
    const wanted = (band: number) => (state.focus === -1 || state.focus === band) && counts[band] < state.target;
    const pool = state.queue.filter(s => wanted(s.band)).sort((a,b) => counts[a.band] - counts[b.band]);
    if (!pool.length && !seeded) {
      report('Finding players in recent blitz arenas…');
      const list = await client.arenas(signal);
      const arenas: Arena[] = [...(list.finished ?? []), ...(list.started ?? [])];
      const blitz = arenas.filter(t => t.perf?.key === 'blitz' && (t.variant?.key ?? 'standard') === 'standard')
        .sort((a,b) => b.nbPlayers - a.nbPlayers).slice(0, 5);
      for (const [i, t] of blitz.entries()) {
        report('Reading blitz arena ' + (i + 1) + ' of ' + blitz.length + '…');
        const entries = await client.arenaResults(t.id, 300, signal) as Entry[];
        // Avoid always starting with the best performers in each arena.
        for (let j = entries.length - 1; j > 0; j--) {
          const k = Math.floor(Math.random() * (j + 1));
          [entries[j], entries[k]] = [entries[k], entries[j]];
        }
        for (const p of entries) add(p.username, p.rating, p.title);
        checkpoint();
      }
      seeded = true;
      continue;
    }
    // When an edge band is empty, look for opponents of nearby players.
    if (!pool.length) {
      const distance = (s: Seed) => Math.min(...counts.map((_, i) => wanted(i) ? Math.abs(s.band - i) : Infinity));
      pool.push(...state.queue.filter(s => distance(s) === 1));
    }
    if (!pool.length) throw Error('No more candidates near the remaining bands. Resume later when new blitz arenas are available.');
    const next = pool[0];
    if (!next.checked) {
      report('Checking public account status…');
      const batch = pool.filter(s => !s.checked).slice(0, 100);
      const accounts = await client.users(batch.map(s => s.id), signal);
      const allowed = new Set(accounts.filter(u => u.title !== 'BOT' && !u.tosViolation && !u.disabled).map(u => u.id));
      const rejected = new Set<Seed>();
      for (const s of batch) {
        if (allowed.has(s.id)) s.checked = true;
        else { rejected.add(s); queued[s.band]--; state.tried.push(s.id); }
      }
      state.queue = state.queue.filter(s => !rejected.has(s));
      checkpoint();
      if (!next.checked) continue;
    }
    report('Looking for 30 qualifying games · ' + ratingBand(next.band));
    let raw: unknown[] = [];
    try {
      raw = await client.games(next.id, studyRequest, signal);
    } catch (e) {
      if (!(e instanceof LichessError) || ![403, 404].includes(e.status)) throw e;
    }
    for (const item of raw) {
      const game = fromLichessJson(item);
      if (!game) continue;
      const opponent = game.white.name.toLowerCase() === next.id ? game.black : game.white;
      add(opponent.name, opponent.rating, opponent.title);
    }
    const selected = studyGames(raw, next.id);
    const rows = selected.map(s => s.row);
    const band = playerBand(rows);
    if (rows.length === STUDY_GAMES && wanted(band)) {
      const result = await reviewStudyGames(selected, signal, (done, total) => {
        report(ratingBand(band) + ' · ' + done + ' / ' + total + ' positions');
      }, review);
      const member = performance(rows, result?.summary ?? null);
      if (member && result) {
        const inputsV2 = saveDecisions(result.probabilities.keys());
        state.members.push({ ...member, holdout: counts[band] % 5 === 4, ...(inputsV2 && { inputsV2 }) });
      }
    }
    signal.throwIfAborted();
    state.queue.splice(state.queue.indexOf(next), 1);
    queued[next.band]--;
    state.tried.push(next.id);
    checkpoint();
  }
  report('Target reached. Completed players count toward larger targets.');
}
