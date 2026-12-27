import reference from '../data/critical-reference.json';
import { bandOf } from './baseline';
import { GAP_POINTS, LINES, PER_GAME, type Review } from './critical';
import { criticalFeatures, MAX_RATING, MIN_RATING, PEER_NODES, prediction, VARIABLES } from './criticalFeatures';

export const MIN_CRITICAL = 10;
export const MIN_GAMES = 5;

const spec = reference.spec;
const compatible = spec.excludeRecaptures && spec.nodes === PEER_NODES && spec.gap === GAP_POINTS && spec.lines === LINES &&
  spec.sample === PER_GAME && spec.variables.join() === VARIABLES.join() &&
  reference.beta.length === VARIABLES.length + 1 && reference.beta.every(Number.isFinite);

export function expectedMatch(r: Review) {
  const rating = r.candidate.rating;
  if (!compatible || !r.critical || !Number.isFinite(rating) || rating < MIN_RATING || rating > MAX_RATING) return null;
  const band = reference.bands[bandOf(rating)];
  if (!band || band.players < 20 || band.critical < 50) return null;
  const p = prediction(reference.beta,criticalFeatures(r));
  return Number.isFinite(p) ? p : null;
}

export interface Decision {
  game: string;
  hit: boolean;
  expected: number;
}

// Poisson-binomial upper tail. The last bin absorbs all counts >= hits,
// avoiding cancellation for particularly small tail probabilities.
export function upperTail(probabilities: number[], hits: number) {
  const mass = new Float64Array(hits + 1);
  mass[0] = 1;
  if (!hits) return 1;
  for (const p of probabilities) {
    mass[hits] += mass[hits - 1] * p;
    for (let k = hits - 1; k > 0; k--) mass[k] = mass[k] * (1 - p) + mass[k - 1] * p;
    mass[0] *= 1 - p;
  }
  return Math.min(1, mass[hits]);
}

// Each peer is scored on the same mix of positions as the account. Dropping one
// game at a time measures sensitivity to individual games, not statistical significance.
export function summarize(decisions: Decision[]) {
  const games = new Map<string, { n:number; residual:number }>();
  let hits = 0, expected = 0, variance = 0;
  for (const d of decisions) {
    hits += +d.hit;
    expected += d.expected;
    variance += d.expected * (1 - d.expected);
    const g = games.get(d.game) ?? { n:0, residual:0 };
    g.n++;
    g.residual += +d.hit - d.expected;
    games.set(d.game,g);
  }
  const n = decisions.length;
  if (n < MIN_CRITICAL || games.size < MIN_GAMES || !(variance > 0)) return null;
  const differences = [...games.values()].map(g => (hits - expected - g.residual) / (n - g.n));
  return {
    n, hits, expected, games:games.size,
    z:(hits - expected) / Math.sqrt(variance), tail:upperTail(decisions.map(d => d.expected), hits),
    actualRate:hits / n, expectedRate:expected / n, difference:(hits - expected) / n,
    low:Math.min(...differences), high:Math.max(...differences),
  };
}

export function compareCritical(reviews: Review[], nodes: number, complete: boolean, bot: boolean) {
  if (bot || !complete || nodes !== PEER_NODES || !compatible) return null;
  const probabilities = new Map<Review,number>();
  const decisions: Decision[] = [];
  let excluded = 0;
  for (const r of reviews) {
    if (!r.critical) continue;
    const expected = expectedMatch(r);
    if (expected == null) { excluded++; continue; }
    probabilities.set(r, expected);
    decisions.push({ game:r.candidate.game, hit:r.rank === 1, expected });
  }
  return {
    probabilities, decisions, excluded, n:decisions.length,
    games:new Set(decisions.map(d => d.game)).size,
    summary:summarize(decisions),
  };
}

// Recompute expectation and variance on the matched games, even when the
// original review covered more games. Never rescale a 40-game Z to 30 games.
export function summaryForGames(decisions: Decision[], games: string[]) {
  const ids = new Set(games);
  return summarize(decisions.filter(d => ids.has(d.game)));
}
