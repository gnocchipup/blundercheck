import current from '../data/critical-reference-v2.json';
import reference from '../data/critical-reference.json';
import { bandOf } from './baseline';
import { GAP_POINTS, LINES, PER_GAME, type Review } from './critical';
import { criticalFeatures, EXPERIMENTAL_VARIABLES, featuresFromInputs, positionInputs, type PositionInputs, MAX_RATING, MIN_RATING, PEER_NODES, prediction, VARIABLES } from './criticalFeatures';

export const MIN_CRITICAL = 10;
export const MIN_GAMES = 5;

export function compatibleModel({ spec, beta }: Pick<typeof reference, 'spec' | 'beta'>, variables: readonly string[]) {
  return spec.excludeRecaptures && spec.nodes === PEER_NODES && spec.gap === GAP_POINTS && spec.lines === LINES &&
    spec.sample === PER_GAME && spec.variables.join() === variables.join() &&
    beta.length === variables.length + 1 && beta.every(Number.isFinite);
}
export type PeerModel = 'v1' | 'v2';
const compatible = { v1: compatibleModel(reference, VARIABLES), v2: compatibleModel(current, EXPERIMENTAL_VARIABLES) };

export function supportedRating(rating: number, bands: { players: number; critical: number }[]) {
  if (!Number.isFinite(rating) || rating < MIN_RATING || rating > MAX_RATING) return false;
  const band = bands[bandOf(rating)];
  return !!band && band.players >= 20 && band.critical >= 50;
}

export function v2Probability(inputs: PositionInputs) {
  if (!compatible.v2 || !supportedRating(inputs[0], current.bands)) return null;
  const x = featuresFromInputs(inputs);
  return x.every(Number.isFinite) ? prediction(current.beta, x) : null;
}

export function expectedMatch(r: Review, model: PeerModel = 'v2') {
  if (model === 'v2') {
    const inputs = r.critical && positionInputs(r);
    return inputs ? v2Probability(inputs) : null;
  }
  if (!compatible.v1 || !r.critical || !supportedRating(r.candidate.rating, reference.bands)) return null;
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
export function summarize(decisions: Decision[], model: PeerModel = 'v2') {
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
    model, n, hits, expected, games:games.size,
    z:(hits - expected) / Math.sqrt(variance), tail:upperTail(decisions.map(d => d.expected), hits),
    actualRate:hits / n, expectedRate:expected / n, difference:(hits - expected) / n,
    low:Math.min(...differences), high:Math.max(...differences),
  };
}

// Display only. Grouping does not change the score or which positions qualify.
export function matchGroups(probabilities: ReadonlyMap<Review, number>) {
  const groups = [
    { name: 'Less common', range: 'Under 50%', n: 0, hits: 0, expected: 0 },
    { name: 'Challenging', range: '50% to under 70%', n: 0, hits: 0, expected: 0 },
    { name: 'Common', range: '70% or more', n: 0, hits: 0, expected: 0 },
  ];
  for (const [review, p] of probabilities) {
    const group = groups[p < 0.5 ? 0 : p < 0.7 ? 1 : 2];
    group.n++;
    group.hits += +(review.rank === 1);
    group.expected += p;
  }
  return groups;
}

export type PositionOrder = 'unexpected' | 'gap' | 'time';

export function orderPositions(reviews: Review[], order: PositionOrder, dates: ReadonlyMap<string, number>,
  probabilities?: ReadonlyMap<Review, number>) {
  const chronological = (a: Review, b: Review) =>
    (dates.get(a.candidate.game) ?? 0) - (dates.get(b.candidate.game) ?? 0) ||
    a.candidate.game.localeCompare(b.candidate.game) || a.candidate.ply - b.candidate.ply;
  if (order === 'unexpected' && probabilities) {
    return reviews.filter(r => r.rank === 1 && probabilities.has(r))
      .sort((a,b) => probabilities.get(a)! - probabilities.get(b)! || chronological(a,b));
  }
  return [...reviews].sort(order === 'time' ? chronological : (a,b) => b.gap - a.gap || chronological(a,b));
}

export function compareCritical(reviews: Review[], nodes: number, complete: boolean, bot: boolean, model: PeerModel = 'v2') {
  if (bot || !complete || nodes !== PEER_NODES || !compatible[model]) return null;
  const probabilities = new Map<Review,number>();
  const decisions: Decision[] = [];
  let excluded = 0;
  for (const r of reviews) {
    if (!r.critical) continue;
    const expected = expectedMatch(r, model);
    // Never score a partial set or substitute V1 for isolated V2 decisions.
    if (expected == null && model === 'v2' && supportedRating(r.candidate.rating, current.bands)) return null;
    if (expected == null) { excluded++; continue; }
    probabilities.set(r, expected);
    decisions.push({ game:r.candidate.game, hit:r.rank === 1, expected });
  }
  return {
    model, probabilities, excluded, n:decisions.length,
    games:new Set(decisions.map(d => d.game)).size,
    summary:summarize(decisions, model),
  };
}
