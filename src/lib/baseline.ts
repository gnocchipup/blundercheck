import type { DiffModel } from './difficulty';
import type { Row } from './features';
import { clamp, icc as iccOf, mean, quantile, sd } from './stats';

export const BAND_CENTERS = [900, 1100, 1300, 1500, 1700, 1900, 2100, 2300, 2500];
export const bandOf = (r: number) => clamp(Math.round((r - 900) / 200), 0, BAND_CENTERS.length - 1);
export const bandLabel = (i: number) =>
  i === 0 ? 'under 1000' : i === BAND_CENTERS.length - 1 ? '2400+' : `${BAND_CENTERS[i] - 100}–${BAND_CENTERS[i] + 99}`;

export type FeatKey = 'acc' | 'acpl' | 'err' | 'prec' | 'tcv';
export const FEATS: FeatKey[] = ['acc', 'acpl', 'err', 'prec', 'tcv'];

export interface Dist {
  n: number;
  mean: number;
  sd: number;
  p10: number;
  p50: number;
  p90: number;
}

/** Fewer player-games than this and a rating band is not trusted on its own. */
export const MIN_BAND_N = 40;
/** Games needed before a player is scored as part of a cohort. */
export const MIN_COHORT_GAMES = 8;
/** Difficult moves needed before the difficult-move signal is used. */
export const MIN_HARD_MOVES = 20;

export type SignalKey = 'acc' | 'prec' | 'err' | 'acpl' | 'hard' | 'cons' | 'time';
/** Rating-band tables that come from the full baseline sample rather than the rows at hand. */
export interface DiffTables {
  model: DiffModel | null;
  /** Hit rate by [band][tier]. */
  tiers?: number[][] | null;
  tierN?: number[][] | null;
  /** Between-player spread of the difficult-move residual, by band. */
  hardSd?: number[] | null;
  /** Empirical spread of the difficult-move z-score among baseline players; scales it to unit variance. */
  hardScale?: number;
}

export interface Baseline {
  bands: Record<FeatKey, Dist>[];
  icc: Record<FeatKey, number>;
  iccEstimated: boolean;
  nRows: number;
  nPlayers: number;
  usable: boolean;
  diff: DiffModel | null;
  tierRates: number[][] | null;
  tierN: number[][] | null;
  hardSd: number[] | null;
  /** Difficult moves per player-game, by band, in the rows at hand. */
  hardPerGame: number[] | null;
  hardScale: number;
  /** Spread of the difficult-move z-score across the unflagged cohort. */
  hardZSpread: number;
}

const dist = (vals: number[]): Dist => {
  const s = [...vals].sort((a, b) => a - b);
  return { n: s.length, mean: mean(s), sd: sd(s), p10: quantile(s, 0.1), p50: quantile(s, 0.5), p90: quantile(s, 0.9) };
};

/** Peer distribution at an exact rating, interpolated between trusted bands. */
export function peer(base: Pick<Baseline, 'bands'>, rating: number, feat: FeatKey): Dist | null {
  let lo = -1;
  let hi = -1;
  for (let i = 0; i < BAND_CENTERS.length; i++) {
    if (base.bands[i][feat].n < MIN_BAND_N) continue;
    if (BAND_CENTERS[i] <= rating) lo = i;
    else if (hi < 0) hi = i;
  }
  if (lo < 0 && hi < 0) return null;
  if (lo < 0) return base.bands[hi][feat];
  if (hi < 0) return base.bands[lo][feat];
  const a = base.bands[lo][feat];
  const b = base.bands[hi][feat];
  const t = (rating - BAND_CENTERS[lo]) / (BAND_CENTERS[hi] - BAND_CENTERS[lo]);
  const mix = (x: number, y: number) => x + (y - x) * t;
  return { n: Math.min(a.n, b.n), mean: mix(a.mean, b.mean), sd: mix(a.sd, b.sd), p10: mix(a.p10, b.p10), p50: mix(a.p50, b.p50), p90: mix(a.p90, b.p90) };
}

function residuals(base: Pick<Baseline, 'bands'>, rows: Row[], feat: FeatKey): number[] {
  const out: number[] = [];
  for (const r of rows) {
    const v = r[feat];
    if (v == null) continue;
    const d = peer(base, r.r, feat);
    if (!d || !(d.sd > 0)) continue;
    out.push((v - d.mean) / d.sd);
  }
  return out;
}

/** Share of moves losing under two win-probability points, by rating and difficulty tier. */
export function tierRate(base: Pick<Baseline, 'tierRates'>, rating: number, tier: number): number | null {
  if (!base.tierRates) return null;
  const idx = clamp((rating - 900) / 200, 0, BAND_CENTERS.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(BAND_CENTERS.length - 1, lo + 1);
  const a = base.tierRates[lo][tier];
  const b = base.tierRates[hi][tier];
  return isFinite(a) && isFinite(b) ? a + (b - a) * (idx - lo) : null;
}

function spreadAt(table: number[] | null, rating: number, fallback: number): number {
  if (!table) return fallback;
  const idx = clamp((rating - 900) / 200, 0, BAND_CENTERS.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(BAND_CENTERS.length - 1, lo + 1);
  const a = isFinite(table[lo]) ? table[lo] : fallback;
  const b = isFinite(table[hi]) ? table[hi] : fallback;
  return a + (b - a) * (idx - lo);
}

export interface Signal {
  key: SignalKey;
  /** Standard deviations away from rating peers; positive means greater precision or steadiness. */
  z: number | null;
  /** The player's raw value for the signal. */
  value: number | null;
  /** What a typical rating peer shows. */
  peer: number | null;
}

export interface HardStats {
  /** Difficult moves faced, and how many lost under two win-probability points. */
  n: number;
  hits: number;
  rate: number;
  peer: number;
  tiers: { n: number; hits: number; rate: number; peer: number }[];
}

export interface Comparison {
  n: number;
  rating: number;
  signals: Signal[];
  hard: HardStats | null;
  elite: number;
  winRate: number;
  accMean: number;
  acplMean: number;
}

export function comparePlayer(base: Baseline, rows: Row[]): Comparison | null {
  if (!rows.length) return null;
  const rating = mean(rows.map((r) => r.r));
  const zMean = (feat: FeatKey, dir: 1 | -1): number | null => {
    const res = residuals(base, rows, feat);
    if (res.length < 5) return null;
    const rho = base.icc[feat];
    return (dir * mean(res)) / Math.sqrt(rho + (1 - rho) / res.length);
  };
  const avg = (feat: FeatKey) => {
    const v = rows.map((r) => r[feat]).filter((x): x is number => x != null);
    return v.length ? mean(v) : null;
  };
  const peerMean = (feat: FeatKey) => peer(base, rating, feat)?.mean ?? null;

  // Consistency: humans have off days. Compare the game-to-game spread of
  // accuracy with what one player normally shows (chi-square, Wilson–Hilferty).
  const accRes = residuals(base, rows, 'acc');
  let zCons: number | null = null;
  let spread: number | null = null;
  if (accRes.length >= 8) {
    const df = accRes.length - 1;
    const s = sd(accRes);
    const ratio = (s * s) / (1 - base.icc.acc);
    const k = 2 / (9 * df);
    zCons = -((Math.cbrt(ratio) - (1 - k)) / Math.sqrt(k));
    spread = sd(rows.map((r) => r.acc));
  }
  const accPeer = peer(base, rating, 'acc');
  if (!accPeer) return null;

  // Difficult moves: what was found, against what rating peers find in
  // positions of the same difficulty (the tier mix of these very games).
  let hard: HardStats | null = null;
  let hardZ: number | null = null;
  let hardRate: number | null = null;
  let hardPeer: number | null = null;
  if (base.tierRates && base.diff) {
    const tot = [0, 0, 0];
    const hits = [0, 0, 0];
    const exp = [0, 0, 0];
    const vari = [0, 0, 0];
    let ok = true;
    for (const r of rows) {
      if (!r.d) continue;
      for (let t = 0; t < 3; t++) {
        const q = tierRate(base, r.r, t);
        if (q == null) {
          ok = false;
          continue;
        }
        const n = r.d[2 * t];
        tot[t] += n;
        hits[t] += r.d[2 * t + 1];
        exp[t] += n * q;
        vari[t] += n * q * (1 - q);
      }
    }
    if (ok && tot[2] >= MIN_HARD_MOVES) {
      hardRate = hits[2] / tot[2];
      hardPeer = exp[2] / tot[2];
      const sigma = spreadAt(base.hardSd, rating, 0.04);
      hardZ = (hardRate - hardPeer) / Math.sqrt(sigma * sigma + vari[2] / (tot[2] * tot[2])) / base.hardScale;
      hard = {
        n: tot[2],
        hits: hits[2],
        rate: hardRate,
        peer: hardPeer,
        tiers: [0, 1, 2].map((t) => ({ n: tot[t], hits: hits[t], rate: tot[t] ? hits[t] / tot[t] : NaN, peer: tot[t] ? exp[t] / tot[t] : NaN })),
      };
    }
  }

  const signals: Signal[] = [
    { key: 'acc', z: zMean('acc', 1), value: avg('acc'), peer: peerMean('acc') },
    { key: 'prec', z: zMean('prec', 1), value: avg('prec'), peer: peerMean('prec') },
    { key: 'err', z: zMean('err', -1), value: avg('err'), peer: peerMean('err') },
    { key: 'acpl', z: zMean('acpl', -1), value: avg('acpl'), peer: peerMean('acpl') },
    { key: 'hard', z: hardZ, value: hardRate, peer: hardPeer },
    { key: 'cons', z: zCons, value: spread, peer: accPeer.sd * Math.sqrt(1 - base.icc.acc) },
    { key: 'time', z: zMean('tcv', -1), value: avg('tcv'), peer: peerMean('tcv') },
  ];
  for (const s of signals) if (s.z != null && !isFinite(s.z)) s.z = null;
  if (signals[0].z == null) return null;
  const elite = rows.filter((r) => {
    const d = peer(base, r.r, 'acc');
    return d != null && r.acc >= d.p90;
  }).length;

  return {
    n: rows.length,
    rating,
    signals,
    hard,
    elite,
    winRate: mean(rows.map((r) => r.res)),
    accMean: mean(rows.map((r) => r.acc)),
    acplMean: mean(rows.map((r) => r.acpl)),
  };
}

const DEFAULT_ICC: Record<FeatKey, number> = { acc: 0.2, acpl: 0.2, err: 0.2, prec: 0.2, tcv: 0.3 };

/**
 * @param fixedIcc between-player variance shares measured on a larger sample
 *   than `rows`; when given they are used as-is instead of being re-estimated.
 * @param diff difficulty model and, optionally, its rating tables from a larger sample.
 */
export function buildBaseline(rows: Row[], fixedIcc?: Partial<Record<FeatKey, number>> | null, diff?: DiffTables): Baseline {
  const iccFallback = fixedIcc ?? {};
  const clean = rows.filter((r) => !r.fl);
  const bands = BAND_CENTERS.map((_, i) => {
    const inBand = clean.filter((r) => bandOf(r.r) === i);
    const o = {} as Record<FeatKey, Dist>;
    for (const f of FEATS) o[f] = dist(inBand.map((r) => r[f]).filter((x): x is number => x != null));
    return o;
  });

  const byPlayer = new Map<string, Row[]>();
  for (const r of rows) {
    const k = (r.fl ? '!' : '') + r.p;
    const list = byPlayer.get(k);
    if (list) list.push(r);
    else byPlayer.set(k, [r]);
  }

  // How much of the spread between games is really spread between players?
  const icc = {} as Record<FeatKey, number>;
  let iccEstimated = true;
  for (const f of FEATS) {
    const groups: number[][] = [];
    for (const [k, list] of byPlayer) {
      if (k[0] === '!' || list.length < 2) continue;
      const res = residuals({ bands }, list, f);
      if (res.length >= 2) groups.push(res);
    }
    const est = fixedIcc?.[f] == null && groups.length >= 60 ? iccOf(groups) : NaN;
    if (isFinite(est)) icc[f] = clamp(est, 0.05, 0.6);
    else {
      icc[f] = iccFallback[f] ?? DEFAULT_ICC[f];
      if (iccFallback[f] == null) iccEstimated = false;
    }
  }

  // Difficult moves: hit rate by rating band and tier, and how much honest
  // players of one band differ from each other on the difficult tier.
  const model = diff?.model ?? null;
  let tierRates: number[][] | null = null;
  let tierN: number[][] | null = null;
  let hardSd: number[] | null = null;
  const hardPerGame = model
    ? BAND_CENTERS.map((_, i) => {
        let games = 0;
        let moves = 0;
        for (const row of rows) {
          if (!row.d || bandOf(row.r) !== i) continue;
          games++;
          moves += row.d[4];
        }
        return games ? moves / games : NaN;
      })
    : null;
  if (model) {
    if (diff?.tiers) {
      tierRates = diff.tiers;
      tierN = diff.tierN ?? null;
      hardSd = diff.hardSd ?? null;
    } else {
      tierRates = [];
      tierN = [];
      for (let i = 0; i < BAND_CENTERS.length; i++) {
        const r: number[] = [];
        const n: number[] = [];
        for (let t = 0; t < 3; t++) {
          let tot = 0;
          let hits = 0;
          for (const row of rows) {
            if (!row.d || bandOf(row.r) !== i) continue;
            tot += row.d[2 * t];
            hits += row.d[2 * t + 1];
          }
          r.push(tot ? hits / tot : NaN);
          n.push(tot);
        }
        tierRates.push(r);
        tierN.push(n);
      }
      hardSd = BAND_CENTERS.map((_, i) => {
        const q = tierRates![i];
        const res: number[] = [];
        const within: number[] = [];
        for (const [k, list] of byPlayer) {
          if (k[0] === '!' || list.length < MIN_COHORT_GAMES) continue;
          const inBand = list.filter((row) => row.d && bandOf(row.r) === i);
          if (!inBand.length) continue;
          const tot = [0, 0, 0];
          const hits = [0, 0, 0];
          for (const row of inBand) {
            for (let t = 0; t < 3; t++) {
              tot[t] += row.d![2 * t];
              hits[t] += row.d![2 * t + 1];
            }
          }
          if (tot[2] < 30) continue;
          res.push((hits[2] - tot[2] * q[2]) / tot[2]);
          within.push(q[2] * (1 - q[2]) / tot[2]);
        }
        if (res.length < 25) return NaN;
        return Math.sqrt(Math.max(0, sd(res) ** 2 - mean(within)));
      });
      const known = hardSd.filter((x) => isFinite(x));
      const fill = known.length ? mean(known) : 0.04;
      hardSd = hardSd.map((x) => (isFinite(x) ? x : fill));
    }
  }

  const base: Baseline = {
    bands,
    icc,
    iccEstimated,
    nRows: clean.length,
    nPlayers: [...byPlayer.keys()].filter((k) => k[0] !== '!').length,
    usable: bands.some((b) => b.acc.n >= MIN_BAND_N),
    diff: model,
    tierRates,
    tierN,
    hardSd,
    hardPerGame,
    hardScale: diff?.hardScale && diff.hardScale > 1 ? diff.hardScale : 1,
    hardZSpread: NaN,
  };
  if (base.usable && model && !diff?.hardScale) {
    const zs: number[] = [];
    for (const [k, list] of byPlayer) {
      if (k[0] === '!' || list.length < MIN_COHORT_GAMES) continue;
      const z = comparePlayer(base, list)?.signals.find(s => s.key === 'hard')?.z;
      if (z != null) zs.push(z);
    }
    if (zs.length >= 20) base.hardZSpread = sd(zs);
  }
  return base;
}

// ---- compact encoding for the bundled baseline ----
/** [player, rating, acc, acpl, err, prec, tcv, moves, result] plus six tier counts when known. */
export type PackedRow = number[];

export function packRows(rows: Row[]): PackedRow[] {
  const ids = new Map<string, number>();
  return rows.map((r) => {
    if (!ids.has(r.p)) ids.set(r.p, ids.size);
    const a = [ids.get(r.p)!, r.r, +r.acc.toFixed(1), Math.round(r.acpl), Math.round(r.err * 1000), r.prec == null ? -1 : Math.round(r.prec * 1000), r.tcv == null ? -1 : Math.round(r.tcv * 100), r.n, r.res * 2];
    if (r.d) a.push(...r.d);
    return a;
  });
}

export function unpackRows(packed: PackedRow[]): Row[] {
  return packed.map((a, i) => ({
    g: 'db' + i,
    p: '#' + a[0],
    r: a[1],
    acc: a[2],
    acpl: a[3],
    err: a[4] / 1000,
    prec: a[5] < 0 ? null : a[5] / 1000,
    tcv: a[6] < 0 ? null : a[6] / 100,
    n: a[7],
    res: a[8] / 2,
    ...(a.length > 9 ? { d: a.slice(9, 15) } : {}),
  }));
}
