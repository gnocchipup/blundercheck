export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function mean(a: number[]): number {
  if (!a.length) return NaN;
  let s = 0;
  for (const x of a) s += x;
  return s / a.length;
}

export function sd(a: number[]): number {
  if (a.length < 2) return 0;
  const m = mean(a);
  let s = 0;
  for (const x of a) s += (x - m) * (x - m);
  return Math.sqrt(s / (a.length - 1));
}

/** Linear-interpolated quantile of an ascending-sorted array. */
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function normCdf(z: number): number {
  // Abramowitz–Stegun 7.1.26
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * Intraclass correlation from a one-way ANOVA: how much of the game-to-game
 * spread is really player-to-player spread. Groups are arrays of standardized
 * residuals, one array per player.
 */
export function icc(groups: number[][]): number {
  const gs = groups.filter((g) => g.length >= 2);
  const k = gs.length;
  const N = gs.reduce((s, g) => s + g.length, 0);
  if (k < 2 || N <= k) return NaN;
  const grand = mean(gs.flat());
  let ssb = 0, ssw = 0, sumSq = 0;
  for (const g of gs) {
    const m = mean(g);
    ssb += g.length * (m - grand) ** 2;
    for (const x of g) ssw += (x - m) ** 2;
    sumSq += g.length * g.length;
  }
  const msb = ssb / (k - 1);
  const msw = ssw / (N - k);
  const n0 = (N - sumSq / N) / (k - 1);
  return (msb - msw) / (msb + (n0 - 1) * msw);
}

/** Solve A x = b by Gaussian elimination with partial pivoting (small systems). */
export function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return new Array(n).fill(0);
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * Logistic regression by Newton steps. `cols[j][i]` is feature j of row i;
 * the returned vector is [intercept, ...weights].
 */
export function fitLogistic(cols: ArrayLike<number>[], y: ArrayLike<number>, ridge = 1e-4): number[] {
  const n = y.length;
  const p = cols.length + 1;
  const b = new Array<number>(p).fill(0);
  for (let it = 0; it < 25; it++) {
    const g = new Array<number>(p).fill(0);
    const H = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    for (let i = 0; i < n; i++) {
      let z = b[0];
      for (let j = 0; j < cols.length; j++) z += b[j + 1] * cols[j][i];
      const pr = sigmoid(z);
      const w = pr * (1 - pr);
      const d = y[i] - pr;
      g[0] += d;
      H[0][0] += w;
      for (let j = 0; j < cols.length; j++) {
        const x = cols[j][i];
        g[j + 1] += d * x;
        H[0][j + 1] += w * x;
        for (let k = j; k < cols.length; k++) H[j + 1][k + 1] += w * x * cols[k][i];
      }
    }
    for (let j = 0; j < cols.length; j++) for (let k = 0; k < j; k++) H[j + 1][k + 1] = H[k + 1][j + 1];
    for (let j = 1; j < p; j++) {
      H[j][j] += ridge;
      g[j] -= ridge * b[j];
    }
    H[0][0] += 1e-9;
    const step = solveLinear(H, g);
    let moved = 0;
    for (let j = 0; j < p; j++) {
      b[j] += step[j];
      moved += Math.abs(step[j]);
    }
    if (moved < 1e-6) break;
  }
  return b;
}
