import fs from 'node:fs';
import { createRequire } from 'node:module';
import { BAND_CENTERS, bandOf } from '../src/lib/baseline';
import { GAP_POINTS, LINES, PER_GAME } from '../src/lib/critical';
import { MIN_RATING, MAX_RATING, PEER_NODES, VARIABLES, prediction } from '../src/lib/criticalFeatures';
import { fitLogistic, mean } from '../src/lib/stats';
import type { RecordRow } from './search-critical';

const source = 'scripts/data/critical-observations.json';
const output = 'src/data/critical-reference.json';
const refresh = process.argv.includes('--refresh');
const raw = JSON.parse(fs.readFileSync(refresh ? 'ref/critical-work/observations.json' : source, 'utf8'));
const { spec, rows } = raw as { spec: { months:string[]; nodes:number; engine:string; gap:number; lines:number; sample:number; variables:string[]; excludeRecaptures:boolean }; rows:RecordRow[] };
const version = createRequire(import.meta.url)('stockfish/package.json').version;
if (!spec.excludeRecaptures || version !== spec.engine || spec.nodes !== PEER_NODES || spec.gap !== GAP_POINTS || spec.lines !== LINES ||
    spec.sample !== PER_GAME || JSON.stringify(spec.variables) !== JSON.stringify(VARIABLES)) throw Error('Rebuild the searches for this configuration');
if (new Set(rows.map(r => r.id)).size !== rows.length || !rows.every(r =>
    r.rating >= MIN_RATING && r.rating <= MAX_RATING && spec.months.includes(r.month) &&
    r.complete <= r.searched && r.decisions.length <= r.complete &&
    r.decisions.every(d => (d.hit === 0 || d.hit === 1) && d.x.length === VARIABLES.length &&
      d.x[0] === (r.rating-1700)/500 && d.x.every(Number.isFinite)))) throw Error('Invalid observations');

const training = rows.filter(g => g.month !== spec.months.at(-1));
const holdout = rows.filter(g => g.month === spec.months.at(-1));
const train = training.flatMap(g => g.decisions);
const test = holdout.flatMap(g => g.decisions);
if (train.length < 500 || test.length < 100) throw Error('Insufficient observations');

// The December outcomes do not enter fitting or feature selection.
const y = train.map(d => d.hit);
const cols = VARIABLES.map((_,i) => train.map(d => d.x[i]));
const beta = fitLogistic(cols, y, 1);
const ratingOnly = fitLogistic(cols.slice(0,1), y, 1);
const round = (n:number) => +n.toFixed(6);
function diagnostics(data: typeof test) {
  if (!data.length) return null;
  const probabilities = data.map(d => prediction(beta, d.x));
  const errors = data.map((d,i) => (d.hit - probabilities[i]) ** 2);
  const simple = data.map(d => (d.hit - prediction(ratingOnly, d.x)) ** 2);
  return { n:data.length, actual:round(mean(data.map(d => d.hit))), expected:round(mean(probabilities)),
    brier:round(mean(errors)), ratingOnlyBrier:round(mean(simple)) };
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
const reference = {
  spec, beta:beta.map(round), training:counts(training), holdout:counts(holdout),
  bands:BAND_CENTERS.map((center,i) => ({
    center, ...counts(training.filter(g => bandOf(g.rating) === i)),
    validation:diagnostics(holdout.filter(g => bandOf(g.rating) === i).flatMap(g => g.decisions)),
  })),
  validation:diagnostics(test)!,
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
  fs.writeFileSync(source, '{"spec":'+JSON.stringify(spec)+',"rows":[\n'+lines.join(',\n')+'\n]}\n');
}
const json = JSON.stringify(reference,null,2)+'\n';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(output,'utf8').replaceAll('\r\n','\n') !== json) throw Error('Reference is stale');
} else fs.writeFileSync(output,json);
console.log({ training:reference.training,holdout:reference.holdout,validation:reference.validation,sampled:reference.sampleValidation });
console.table(reference.calibration);
