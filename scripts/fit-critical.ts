import fs from 'node:fs';
import { createRequire } from 'node:module';
import { gzipSync, gunzipSync } from 'node:zlib';
import current from '../src/data/critical-reference.json';
import { BAND_CENTERS, bandOf } from '../src/lib/baseline';
import { GAP_POINTS, LINES, PER_GAME } from '../src/lib/critical';
import { EXPERIMENTAL_VARIABLES, MIN_RATING, MAX_RATING, PEER_NODES, VARIABLES, prediction } from '../src/lib/criticalFeatures';
import { fitLogistic, mean } from '../src/lib/stats';
import type { RecordRow } from './search-critical';

const experimental = process.argv.includes('--experimental');
const variables = experimental ? EXPERIMENTAL_VARIABLES : VARIABLES;
const source = experimental ? 'scripts/data/critical-observations-v2.json.gz' : 'scripts/data/critical-observations.json';
const output = experimental ? 'src/data/critical-reference-v2.json' : 'src/data/critical-reference.json';
const work = experimental ? 'ref/critical-work/v2' : 'ref/critical-work';
const refresh = process.argv.includes('--refresh');
const input = fs.readFileSync(refresh ? work + '/observations.json' : source);
const raw = JSON.parse((experimental && !refresh ? gunzipSync(input) : input).toString('utf8'));
const { spec, rows } = raw as { spec: { months:string[]; bytes:number; nodes:number; engine:string; gap:number; lines:number; sample:number; variables:string[]; excludeRecaptures:boolean }; rows:RecordRow[] };
const version = createRequire(import.meta.url)('stockfish/package.json').version;
if (!spec.excludeRecaptures || version !== spec.engine || spec.nodes !== PEER_NODES || spec.gap !== GAP_POINTS || spec.lines !== LINES ||
    spec.sample !== PER_GAME || JSON.stringify(spec.variables) !== JSON.stringify(variables)) throw Error('Rebuild the searches for this configuration');
if (experimental && (spec.months.join() !== current.spec.months.join() || spec.bytes !== 100_000_000 ||
    spec.months.some(m => !rows.some(r => r.month === m)) || rows.some(r => r.searched !== r.complete)))
  throw Error('Experimental comparison requires all three complete searches.');
if (new Set(rows.map(r => r.id)).size !== rows.length || !rows.every(r =>
    r.rating >= MIN_RATING && r.rating <= MAX_RATING && spec.months.includes(r.month) &&
    r.complete <= r.searched && r.decisions.length <= r.complete &&
    r.decisions.every(d => (d.hit === 0 || d.hit === 1) && d.x.length === variables.length &&
      d.x[0] === (r.rating-1700)/500 && d.x.every(Number.isFinite)))) throw Error('Invalid observations');

const training = rows.filter(g => g.month !== spec.months.at(-1));
const holdout = rows.filter(g => g.month === spec.months.at(-1));
const train = training.flatMap(g => g.decisions);
const test = holdout.flatMap(g => g.decisions);
if (train.length < 500 || test.length < 100) throw Error('Insufficient observations');

// The December outcomes do not enter fitting or feature selection.
const y = train.map(d => d.hit);
const cols = variables.map((_,i) => train.map(d => d.x[i]));
const beta = fitLogistic(cols, y, 1);
const ratingOnly = fitLogistic(cols.slice(0,1), y, 1);
// Refit the nine original variables on exactly the same expanded training set
// so the feature comparison is separate from the benefit of more games.
const refit = experimental ? fitLogistic(cols.slice(0, VARIABLES.length), y, 1) : null;
const round = (n:number) => +n.toFixed(6);
function diagnostics(data: typeof test) {
  if (!data.length) return null;
  const probabilities = data.map(d => prediction(beta, d.x));
  const errors = data.map((d,i) => (d.hit - probabilities[i]) ** 2);
  const simple = data.map(d => (d.hit - prediction(ratingOnly, d.x)) ** 2);
  const brier = (b: number[]) => round(mean(data.map(d => (d.hit - prediction(b, d.x)) ** 2)));
  return { n:data.length, actual:round(mean(data.map(d => d.hit))), expected:round(mean(probabilities)),
    brier:round(mean(errors)), ratingOnlyBrier:round(mean(simple)),
    ...(refit && { currentBrier:brier(current.beta), refitBrier:brier(refit) }) };
}

function counts(games: RecordRow[]) {
  const active = games.filter(g => g.decisions.length);
  const decisions = active.flatMap(g => g.decisions);
  return {
    games:games.length, searched:games.reduce((s,g) => s+g.searched,0),
    complete:games.reduce((s,g) => s+g.complete,0), players:active.length,
    critical:decisions.length, hits:decisions.filter(d => d.hit).length,
  };
}

// Paired reductions in squared error. Cluster the standard error by game so
// multiple decisions by the same player do not count as independent games.
function improvement(other: number[]) {
  const games = holdout.filter(g => g.decisions.length).map(g => g.decisions.map(d =>
    (d.hit - prediction(other, d.x)) ** 2 - (d.hit - prediction(beta, d.x)) ** 2));
  const gain = mean(games.flat());
  const residuals = games.map(group => group.reduce((sum, d) => sum + d - gain, 0));
  const se = Math.sqrt(games.length / (games.length - 1) * residuals.reduce((s, d) => s + d*d, 0)) / test.length;
  return { gain:round(gain), se:round(se) };
}
const reference = {
  spec, beta:beta.map(round), training:counts(training), holdout:counts(holdout),
  bands:BAND_CENTERS.map((center,i) => ({
    center, ...counts(training.filter(g => bandOf(g.rating) === i)),
    validation:diagnostics(holdout.filter(g => bandOf(g.rating) === i).flatMap(g => g.decisions)),
  })),
  validation:diagnostics(test)!,
  ...(refit && { improvement:{ vsCurrent:improvement(current.beta), vsRefit:improvement(refit) } }),
  sampleValidation:diagnostics(test.filter(d => d.sample)),
  calibration:[0,0.5,0.7,0.85].map((lower,i) => {
    const upper = [0.5,0.7,0.85,1.01][i];
    return diagnostics(test.filter(d => {
      const p = prediction(beta,d.x);
      return p >= lower && p < upper;
    }));
  }),
};
if (!beta.every(Number.isFinite) || beta[1] <= 0) throw Error('Unusable rating model');
if (refresh) {
  fs.mkdirSync('scripts/data',{ recursive:true });
  // Drop source ordinals and game identifiers from the versioned observations.
  const lines = rows.map((row,i) => JSON.stringify({...row,id:String(i)}));
  const json = '{"spec":'+JSON.stringify(spec)+',"rows":[\n'+lines.join(',\n')+'\n]}\n';
  fs.writeFileSync(source, experimental ? gzipSync(json, { level:9 }) : json);
}
const json = JSON.stringify(reference,null,2)+'\n';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(output,'utf8').replaceAll('\r\n','\n') !== json) throw Error('Reference is stale');
} else fs.writeFileSync(output,json);
console.log({ training:reference.training,holdout:reference.holdout,validation:reference.validation,sampled:reference.sampleValidation });
console.table(reference.calibration);
