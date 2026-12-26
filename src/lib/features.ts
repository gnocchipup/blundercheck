import { boardFeatures, tierOf, diffProbability, type DiffModel, type MoveCtx } from './difficulty';
import { clamp, mean, sd } from './stats';

/** First 8 moves per side are treated as opening prep and never scored. */
export const OPENING_PLIES = 16;
/** A player needs at least this many scored moves for a game to count. */
export const MIN_MOVES = 10;
export const MATE_CP = 10000;
/** Maximum loss in win-probability points for a move to preserve the evaluation (exclusive). */
export const HIT_LOSS = 2;

export interface Side {
  name: string;
  rating: number;
  title?: string;
}

/** Normalised game, whatever the source (Lichess API JSON or database PGN). */
export interface Game {
  id: string;
  t: number;
  white: Side;
  black: Side;
  winner: 'white' | 'black' | null;
  moves: string[];
  /** White-POV centipawns; evals[k] is the position after k plies. */
  evals: (number | null)[] | null;
  /** Centiseconds left on the mover's clock after each ply. */
  clocks: number[] | null;
  initial: number;
  increment: number;
}

/** One player's performance in one game. */
export interface Row {
  g: string;
  p: string;
  fl?: 1;
  r: number;
  acc: number;
  acpl: number;
  err: number;
  prec: number | null;
  tcv: number | null;
  n: number;
  res: number;
  /**
   * Moves in still-undecided positions, by difficulty tier, as
   * [n, hits] for straightforward, middling, difficult.
   */
  d?: number[];
  // Only present on rows from a live suspect check:
  t?: number;
  opp?: string;
  oppR?: number;
  color?: 'white' | 'black';
  src?: 'lichess' | 'stockfish' | 'cache';
  blun?: number;
}

/** Lichess' win-probability model. */
export const winPct = (cp: number) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
/** Lichess' per-move accuracy from the win% a move gave away. */
export const moveAccuracy = (loss: number) => clamp(103.1668 * Math.exp(-0.04354 * loss) - 3.1669, 0, 100);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fromLichessJson(o: any): Game | null {
  if (!o || typeof o.id !== 'string') return null;
  const variant = typeof o.variant === 'string' ? o.variant : o.variant?.key;
  if (variant && variant !== 'standard') return null;
  const w = o.players?.white;
  const b = o.players?.black;
  if (!w?.user?.name || !b?.user?.name || typeof w.rating !== 'number' || typeof b.rating !== 'number') return null;
  const moves: string[] = typeof o.moves === 'string' ? o.moves.split(' ').filter(Boolean) : [];
  if (!moves.length) return null;
  const winner = o.winner === 'white' || o.winner === 'black' ? o.winner : null;
  let evals: (number | null)[] | null = null;
  if (Array.isArray(o.analysis) && o.analysis.length > OPENING_PLIES) {
    evals = [15];
    for (let i = 0; i < moves.length; i++) {
      const a = o.analysis[i];
      if (!a) evals.push(null);
      else if (typeof a.mate === 'number') evals.push(a.mate > 0 ? MATE_CP : a.mate < 0 ? -MATE_CP : null);
      else evals.push(typeof a.eval === 'number' ? a.eval : null);
    }
    if (evals[moves.length] == null && o.status === 'mate' && winner) {
      evals[moves.length] = winner === 'white' ? MATE_CP : -MATE_CP;
    }
  }
  return {
    id: o.id,
    t: typeof o.createdAt === 'number' ? o.createdAt : 0,
    white: { name: w.user.name, rating: w.rating, title: w.user.title },
    black: { name: b.user.name, rating: b.rating, title: b.user.title },
    winner,
    moves,
    evals,
    clocks: Array.isArray(o.clocks) && o.clocks.length ? o.clocks : null,
    initial: typeof o.clock?.initial === 'number' ? o.clock.initial : 0,
    increment: typeof o.clock?.increment === 'number' ? o.clock.increment : 0,
  };
}

/**
 * Turn an evaluated game into (up to) two rows, one per player.
 * `evals` may be passed separately when they come from the local engine.
 */
export interface ExtractOptions {
  /** Difficulty model; without it no tiers are counted. */
  model?: DiffModel | null;
  /** Precomputed board features (the baseline builder computes them once per game). */
  board?: MoveCtx[] | null;
  /** Called for every scored move in a still-undecided position. */
  collect?: (white: boolean, ctx: MoveCtx, hit: boolean) => void;
}

export function extractRows(game: Game, evals: (number | null)[] | null = game.evals, opts: ExtractOptions = {}): Row[] {
  if (!evals) return [];
  const board = opts.board === undefined ? boardFeatures(game.moves) : opts.board;
  const plies = game.moves.length;
  const out: Row[] = [];
  for (const color of ['white', 'black'] as const) {
    const isWhite = color === 'white';
    const accs: number[] = [];
    let cpl = 0, errs = 0, bluns = 0, contested = 0, precise = 0;
    const tiers = [0, 0, 0, 0, 0, 0];
    const times: number[] = [];
    for (let k = OPENING_PLIES + 1; k <= plies; k++) {
      if ((k % 2 === 1) !== isWhite) continue;
      if (game.clocks && game.clocks.length >= k) {
        const prev = k >= 3 ? game.clocks[k - 3] : game.initial * 100;
        const spent = (prev - game.clocks[k - 1]) / 100 + game.increment;
        times.push(Math.max(0, spent));
      }
      const before = evals[k - 1];
      const after = evals[k];
      if (before == null || after == null) continue;
      const sign = isWhite ? 1 : -1;
      const wb = winPct(sign * before);
      const wa = winPct(sign * after);
      const loss = Math.max(0, wb - wa);
      accs.push(moveAccuracy(loss));
      cpl += Math.max(0, clamp(sign * before, -1000, 1000) - clamp(sign * after, -1000, 1000));
      if (loss >= 10) errs++;
      if (loss >= 20) bluns++;
      if (wb > 15 && wb < 85) {
        contested++;
        const hit = loss < HIT_LOSS;
        if (hit) precise++;
        const ctx = board?.[k - 1];
        if (ctx && opts.model) {
          const t = tierOf(diffProbability(ctx, opts.model), opts.model);
          tiers[2 * t]++;
          if (hit) tiers[2 * t + 1]++;
        }
        if (ctx && opts.collect) opts.collect(isWhite, ctx, hit);
      }
    }
    const n = accs.length;
    if (n < MIN_MOVES) continue;
    const me = isWhite ? game.white : game.black;
    const them = isWhite ? game.black : game.white;
    const tMean = mean(times);
    out.push({
      g: game.id,
      p: me.name.toLowerCase(),
      r: me.rating,
      acc: mean(accs),
      acpl: cpl / n,
      err: errs / n,
      blun: bluns / n,
      prec: contested >= 6 ? precise / contested : null,
      tcv: times.length >= MIN_MOVES && tMean > 0.05 ? sd(times) / tMean : null,
      n,
      res: game.winner == null ? 0.5 : game.winner === color ? 1 : 0,
      ...(opts.model && board ? { d: tiers } : {}),
      t: game.t,
      opp: them.name,
      oppR: them.rating,
      color,
    });
  }
  return out;
}

/** Strip a row down to what the baseline needs (keeps storage small). */
export function slimRow(r: Row): Row {
  const s: Row = {
    g: r.g,
    p: r.p,
    r: r.r,
    acc: +r.acc.toFixed(1),
    acpl: Math.round(r.acpl),
    err: +r.err.toFixed(3),
    prec: r.prec == null ? null : +r.prec.toFixed(3),
    tcv: r.tcv == null ? null : +r.tcv.toFixed(2),
    n: r.n,
    res: r.res,
  };
  if (r.fl) s.fl = 1;
  if (r.d) s.d = r.d;
  return s;
}
