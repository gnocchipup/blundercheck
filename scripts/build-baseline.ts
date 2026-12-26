/**
 * Builds the bundled baseline from a slice of the Lichess open database
 * (https://database.lichess.org). Only rated blitz games that already carry
 * Lichess server evals are used. Player names are replaced by indices.
 *
 *   npx tsx scripts/build-baseline.ts /tmp/db/dump.zst 2025-11
 */
import fs from 'node:fs';
import * as fzstd from 'fzstd';
import { extractRows, MATE_CP, slimRow, type Game, type Row } from '../src/lib/features';
import { boardFeatures, ctxVector, FEATURE_COUNT, FEATURE_NAMES, tierOf, type DiffModel } from '../src/lib/difficulty';
import { BAND_CENTERS, bandLabel, bandOf, buildBaseline, FEATS, packRows, type PackedRow } from '../src/lib/baseline';
import { fitLogistic, mean, sd, sigmoid } from '../src/lib/stats';

const [file, month] = process.argv.slice(2);
const PER_BAND = Number(process.env.PER_BAND ?? 1000);

let scanned = 0, blitz = 0, evald = 0;
const rows: Row[] = [];
const samples: Game[] = [];
// Every scored move in a still-undecided position, for the difficulty model.
const cols: number[][] = Array.from({ length: FEATURE_COUNT }, () => []);
const hit: number[] = [];
const isWhite: number[] = [];
const owner: number[] = [];

function handle(h: Record<string, string>, line: string) {
  scanned++;
  if (!h.Event?.startsWith('Rated Blitz')) return;
  blitz++;
  if (!line.includes('%eval')) return;
  if (h.WhiteTitle === 'BOT' || h.BlackTitle === 'BOT') return;
  const wr = Number(h.WhiteElo), br = Number(h.BlackElo);
  if (!wr || !br) return;
  const moves: string[] = [];
  const evals: (number | null)[] = [15];
  const clocks: number[] = [];
  const re = /([A-Za-z][A-Za-z0-9+#=-]*)[!?]*\s*\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    moves.push(m[1]);
    const e = /%eval (#?)(-?[\d.]+)/.exec(m[2]);
    evals.push(!e ? null : e[1] ? (e[2].startsWith('-') ? -MATE_CP : MATE_CP) : Math.round(parseFloat(e[2]) * 100));
    const c = /%clk (\d+):(\d+):(\d+)/.exec(m[2]);
    clocks.push(c ? (Number(c[1]) * 3600 + Number(c[2]) * 60 + Number(c[3])) * 100 : NaN);
  }
  if (!moves.length) return;
  const winner = h.Result === '1-0' ? 'white' : h.Result === '0-1' ? 'black' : null;
  if (evals[moves.length] == null && moves[moves.length - 1].endsWith('#') && winner) evals[moves.length] = winner === 'white' ? MATE_CP : -MATE_CP;
  const tc = /^(\d+)\+(\d+)$/.exec(h.TimeControl ?? '');
  const game: Game = {
    id: (h.Site ?? '').split('/').pop() ?? String(scanned),
    t: Date.parse(`${(h.UTCDate ?? '').replace(/\./g, '-')}T${h.UTCTime ?? '00:00:00'}Z`) || 0,
    white: { name: h.White, rating: wr },
    black: { name: h.Black, rating: br },
    winner,
    moves,
    evals,
    clocks: clocks.some(Number.isNaN) ? null : clocks,
    initial: tc ? Number(tc[1]) : 0,
    increment: tc ? Number(tc[2]) : 0,
  };
  // Replaying a game to count its legal moves is the slow part of this script, so
  // every other evaluated game carries difficulty data. That still leaves about
  // 30,000 player-games for the model and the rating tables.
  const wantBoard = evald % 2 === 0;
  const board = wantBoard ? boardFeatures(moves) : null;
  if (wantBoard && !board) return;
  const first = owner.length;
  const out = extractRows(
    game,
    game.evals,
    board
      ? {
          board,
          collect: (white, ctx, ok) => {
            const v = ctxVector(ctx);
            for (let j = 0; j < v.length; j++) cols[j].push(v[j]);
            hit.push(ok ? 1 : 0);
            isWhite.push(white ? 1 : 0);
            owner.push(-1);
          },
        }
      : { board: null },
  );
  if (board) for (const r of out) r.d = [0, 0, 0, 0, 0, 0];
  const wRow = out.length === 2 || (out.length === 1 && out[0].p === game.white.name.toLowerCase()) ? rows.length : -1;
  const bRow = out.length === 2 ? rows.length + 1 : out.length === 1 && wRow < 0 ? rows.length : -1;
  for (let i = first; i < owner.length; i++) owner[i] = isWhite[i] ? wRow : bRow;
  if (out.length) evald++;
  if (out.length === 2 && evald % 700 === 0) samples.push(game);
  for (const r of out) rows.push(slimRow(r));
}

let hdr: Record<string, string> = {};
let rest = '';
const td = new TextDecoder();
const dec = new fzstd.Decompress((chunk) => {
  const text = rest + td.decode(chunk, { stream: true });
  const lines = text.split('\n');
  rest = lines.pop() ?? '';
  for (const line of lines) {
    if (line[0] === '[') {
      const m = /^\[(\w+) "(.*)"\]$/.exec(line);
      if (m) hdr[m[1]] = m[2];
    } else if (line.startsWith('1.')) {
      handle(hdr, line);
      hdr = {};
    }
  }
});

const stream = fs.createReadStream(file, { highWaterMark: 1 << 20 });
try {
  for await (const chunk of stream) dec.push(chunk as Uint8Array);
} catch (e) {
  throw new Error('Baseline input failed. Preserving the existing baseline.', { cause: e });
}
if (rows.length < PER_BAND * BAND_CENTERS.length || !hit.length) throw new Error('Insufficient baseline input');

console.log({ scanned, blitz, evald, rows: rows.length, moves: hit.length });

// ---- difficulty model: how often is the evaluation preserved, from position features? ----
const m = hit.length;
const featMean = cols.map((c) => mean(c));
const featSd = cols.map((c) => sd(c));
const std = cols.map((c, j) => Float64Array.from(c, (v) => (v - featMean[j]) / featSd[j]));
const t0 = Date.now();
const beta = fitLogistic(std, hit);
const pred = new Float64Array(m);
for (let i = 0; i < m; i++) {
  let z = beta[0];
  for (let j = 0; j < std.length; j++) z += beta[j + 1] * std[j][i];
  pred[i] = sigmoid(z);
}
console.log('difficulty model fitted in', Date.now() - t0, 'ms; weights:', FEATURE_NAMES.map((n, j) => `${n} ${beta[j + 1].toFixed(3)}`).join(', '));
const order = Array.from({ length: m }, (_, i) => i).sort((a, b) => pred[a] - pred[b]);
const deciles = Array.from({ length: 10 }, (_, d) => {
  const part = order.slice(Math.floor((m * d) / 10), Math.floor((m * (d + 1)) / 10));
  return { decile: d + 1, predicted: (mean(part.map((i) => pred[i])) * 100).toFixed(1), found: (mean(part.map((i) => hit[i])) * 100).toFixed(1), legalMoves: mean(part.map((i) => cols[0][i])).toFixed(0), recaptures: mean(part.map((i) => cols[3][i])).toFixed(2) };
});
console.table(deciles);
const q = (p: number) => pred[order[Math.min(m - 1, Math.floor(m * p))]];
// Straightforward = the easiest third of positions, difficult = the hardest third.
const model: DiffModel = { mean: featMean, sd: featSd, b: beta, cuts: [q(2 / 3), q(1 / 3)] };
for (let i = 0; i < m; i++) {
  if (owner[i] < 0) continue;
  const t = tierOf(pred[i], model);
  rows[owner[i]].d![2 * t]++;
  if (hit[i]) rows[owner[i]].d![2 * t + 1]++;
}
if (process.env.SAMPLES) fs.writeFileSync(process.env.SAMPLES, JSON.stringify(samples));

// Full-sample statistics (used for the between-player share of variance).
const full = buildBaseline(rows, null, { model });
console.log('difficult-move hit rate by band and tier (straightforward / middling / difficult):');
console.table(full.bands.map((b, i) => ({ band: bandLabel(i), n: b.acc.n, straightforward: (full.tierRates![i][0] * 100).toFixed(1), middling: (full.tierRates![i][1] * 100).toFixed(1), difficult: (full.tierRates![i][2] * 100).toFixed(1), moves: full.tierN![i].join(' / '), playerSd: full.hardSd![i].toFixed(3) })));
{
  const zs: number[] = [];
  for (let i = 0; i < m; i++) if (owner[i] >= 0 && tierOf(pred[i], model) === 2) zs.push(hit[i]);
  console.log('difficult tier: moves', zs.length, 'per player-game', (zs.length / rows.filter((r) => r.d).length).toFixed(1), '| spread of the difficult-move z among cohort players:', full.hardZSpread.toFixed(2));
}
console.log('ICC (full sample):', full.icc, 'estimated:', full.iccEstimated, 'players:', full.nPlayers);
console.table(
  full.bands.map((b, i) => ({
    band: bandLabel(i),
    n: b.acc.n,
    acc: b.acc.mean.toFixed(1),
    sd: b.acc.sd.toFixed(1),
    p90: b.acc.p90.toFixed(1),
    acpl: b.acpl.mean.toFixed(0),
    err: (b.err.mean * 100).toFixed(1),
    prec: (b.prec.mean * 100).toFixed(1),
    tcv: b.tcv.mean.toFixed(2),
  })),
);
// Keep the bundle small: cap each band, keeping whole players together where possible.
const kept: Row[] = [];
const count = BAND_CENTERS.map(() => 0);
for (const r of rows) {
  const b = bandOf(r.r);
  if (count[b] >= PER_BAND || !r.d) continue;
  count[b]++;
  kept.push(r);
}
if (count.some(n => n !== PER_BAND)) throw new Error('Not all rating bands filled');
const icc = Object.fromEntries(FEATS.map((f) => [f, +full.icc[f].toFixed(3)]));
const out: { meta: Record<string, unknown>; rows: PackedRow[] } = {
  meta: {
    source: 'Lichess open database (database.lichess.org)',
    month,
    scannedGames: scanned,
    blitzGames: blitz,
    evaluatedBlitzGames: evald,
    playerGamesTotal: rows.length,
    playerGamesKept: kept.length,
    icc: full.iccEstimated ? icc : null,
    featureVersion: 2,
    diff: model,
    tiers: full.tierRates,
    tierN: full.tierN,
    hardSd: full.hardSd,
    hardScale: +Math.max(1, isFinite(full.hardZSpread) ? full.hardZSpread : 1).toFixed(3),
    generatedAt: new Date().toISOString().slice(0, 10),
  },
  rows: packRows(kept),
};
fs.writeFileSync('src/data/baseline.json', JSON.stringify(out));
console.log('kept per band', count, 'bytes', fs.statSync('src/data/baseline.json').size);
