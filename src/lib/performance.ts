import bundled from '../data/baseline.json';
import { BAND_CENTERS, bandOf, buildBaseline, peer, unpackRows, type Baseline } from './baseline';
import { MIN_RATING, MAX_RATING } from './criticalFeatures';
import type { summarize } from './criticalPeers';
import { extractRows, fromLichessJson, MIN_MOVES, OPENING_PLIES, type Game, type Row } from './features';
import { mean, sd } from './stats';

export const STUDY_GAMES = 30;
export const studyRequest = { max: 50, analysedOnly: true };
export const MIN_FIT = 40;
export const MIN_TEST = 10;
export const weights = { critical: 0.50, quality: 0.35, consistency: 0.15 };
// Descriptive cutoffs on the combined player rank. The move-level tail
// probability is never converted into odds of assistance.
export const ELEVATED = 90;
export const HIGH = 95;
export function performanceLevel(rank: number) {
  return rank >= HIGH ? 'Unusually strong performance' : rank >= ELEVATED ? 'Above typical performance' : 'Performance among peers';
}
const keys = Object.keys(weights) as (keyof typeof weights)[];

export function ratingBand(band: number) {
  const center = BAND_CENTERS[band];
  return (center - 100) + '–' + (center + 99);
}

// Both the account check and the study take the same slice of newest-first exports.
export function studyGames(raw: unknown[], id: string) {
  const seen = new Set<string>();
  const selected: { game: Game; row: Row }[] = [];
  for (const item of raw.slice(0, studyRequest.max)) {
    const game = fromLichessJson(item);
    if (!game?.evals || seen.has(game.id) || game.moves.length < OPENING_PLIES + 2 * MIN_MOVES ||
        game.white.title === 'BOT' || game.black.title === 'BOT') continue;
    const row = extractRows(game, game.evals, { board: null }).find(r => r.p === id.toLowerCase());
    if (!row || !inRange(row.r)) continue;
    seen.add(game.id);
    selected.push({ game, row });
    if (selected.length === STUDY_GAMES) break;
  }
  return selected;
}

export const inRange = (r: number) => Number.isFinite(r) && r >= MIN_RATING && r <= MAX_RATING;
export const playerBand = (rows: Row[]) => bandOf(mean(rows.map(r => r.r)));

let fixed: Baseline | undefined;
export function qualityBaseline() {
  // Local additions to the general study must never shift an existing player's score.
  return fixed ??= buildBaseline(unpackRows(bundled.rows));
}

function gameQuality(row: Row) {
  const base = qualityBaseline();
  const values: number[] = [];
  for (const key of ['acc', 'acpl', 'err', 'prec'] as const) {
    const value = row[key];
    const dist = peer(base, row.r, key);
    if (value == null || !dist || !dist.sd) continue;
    const direction = key === 'err' || key === 'acpl' ? -1 : 1;
    values.push(direction * (value - dist.mean) / dist.sd);
  }
  return mean(values);
}

export interface Performance {
  id: string;
  band: number;
  critical: number;
  quality: number;
  consistency: number;
  n: number;
  hits: number;
  expected: number;
}
export type Member = Performance & { holdout: boolean };
type Measures = Pick<Performance, keyof typeof weights>;
export type ReferencePlayer = Measures & { band: number; holdout: boolean; id?: string };

export function performance(rows: Row[], s: ReturnType<typeof summarize>): Performance | null {
  if (!s || rows.length !== STUDY_GAMES || rows.some(r => r.p !== rows[0].p || !inRange(r.r)) ||
      new Set(rows.map(r => r.g)).size !== STUDY_GAMES) return null;
  const quality = rows.map(gameQuality);
  if (!quality.every(Number.isFinite) || !Number.isFinite(s.z)) return null;
  return {
    id: rows[0].p, band: playerBand(rows), critical: s.z, quality: mean(quality),
    consistency: quality.filter(q => q > 0).length / quality.length,
    n: s.n, hits: s.hits, expected: s.expected,
  };
}

// Equal weight per account. Only the calibration players set the scales and ranks.
export function calibrate(members: ReferencePlayer[], band: number, exclude?: string) {
  const group = members.filter(m => m.band === band && (exclude == null || m.id !== exclude));
  const fit = group.filter(m => !m.holdout);
  const test = group.filter(m => m.holdout);
  const counts = { fit: fit.length, test: test.length };
  if (fit.length < MIN_FIT || test.length < MIN_TEST) return { ...counts, rank: null };
  const scales = keys.map(key => {
    const sample = fit.map(m => m[key]);
    return { key, center: mean(sample), spread: sd(sample), sample };
  });
  if (scales.some(s => !(s.spread > 0))) return { ...counts, rank: null };
  const contribution = (p: Measures, s: typeof scales[number]) =>
    weights[s.key] * (p[s.key] - s.center) / s.spread;
  const composite = (p: Measures) => scales.reduce((sum, s) => sum + contribution(p, s), 0);
  const breakdown = (p: Performance) => ({
    total: composite(p),
    components: scales.map(s => ({
      key: s.key, value: p[s.key], mean: s.center, sd: s.spread,
      adjusted: (p[s.key] - s.center) / s.spread,
      percentile: 100 * mean(s.sample.map(v => p[s.key] > v ? 1 : p[s.key] === v ? 0.5 : 0)),
      weight: weights[s.key], contribution: contribution(p, s),
    })),
  });
  const values = fit.map(composite);
  const compare = (p: Measures) => {
    const value = composite(p);
    const above = values.filter(v => v > value).length;
    const tied = values.filter(v => v === value).length;
    const score = 100 * (values.length - above - tied / 2) / values.length;
    return { score, level: performanceLevel(score), above, tied };
  };
  const rank = (p: Measures) => compare(p).score;
  const ranks = test.map(rank);
  return { ...counts, rank, compare, breakdown, testMean: mean(ranks), topDecile: ranks.filter(r => r >= ELEVATED).length };
}
