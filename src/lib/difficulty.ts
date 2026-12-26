import { Chess } from 'chess.js';
import { sigmoid } from './stats';

// Historical tiers estimate how often players preserve the evaluation.
// The separate MultiPV review in critical.ts compares actual alternatives.

/** What is known about a position before its move is made. */
export interface MoveCtx {
  /** Legal moves available. */
  moves: number;
  /** Captures available. */
  caps: number;
  /** Checks available. */
  checks: number;
  /** Legal moves that land on the square the opponent's last move reached (recaptures). */
  recap: number;
  /** The side to move is in check. */
  check: boolean;
  /** The previous move was a capture. */
  capture: boolean;
  ply: number;
}

export interface DiffModel {
  /** Order: moves, caps, checks, recaptures, in check, after a capture, ply. */
  mean: number[];
  sd: number[];
  /** [intercept, ...weights] on standardised features. */
  b: number[];
  /** Hit-probability cut-offs: straightforward >= cuts[0] > middling >= cuts[1] > difficult. */
  cuts: [number, number];
}

export const TIER_NAMES = ['Straightforward', 'Middling', 'Difficult'] as const;
export type Tier = 0 | 1 | 2;

export const FEATURE_COUNT = 7;
export const FEATURE_NAMES = ['moves', 'caps', 'checks', 'recaptures', 'inCheck', 'afterCapture', 'ply'];
export const ctxVector = (c: MoveCtx) => [c.moves, c.caps, c.checks, c.recap, +c.check, +c.capture, c.ply];

/** Chance that a typical baseline player preserves the evaluation in a position like this. */
export function diffProbability(c: MoveCtx, m: DiffModel): number {
  const v = ctxVector(c);
  let z = m.b[0];
  for (let j = 0; j < v.length; j++) z += m.b[j + 1] * ((v[j] - m.mean[j]) / m.sd[j]);
  return sigmoid(z);
}

export function tierOf(p: number, m: Pick<DiffModel, 'cuts'>): Tier {
  return p >= m.cuts[0] ? 0 : p >= m.cuts[1] ? 1 : 2;
}

/** Board facts for each ply: index k-1 describes the position before ply k. */
export function boardFeatures(moves: string[]): MoveCtx[] | null {
  const chess = new Chess();
  const out: MoveCtx[] = [];
  let prevCapture = false;
  let prevTo = '';
  try {
    for (let k = 1; k <= moves.length; k++) {
      // Plain SAN is ~15x cheaper to generate than verbose move objects. In SAN a
      // capture carries an "x", a check ends in "+" or "#", and the target square
      // is the last two characters (just before "=Q" for a promotion).
      const all = chess.moves();
      let caps = 0;
      let checks = 0;
      let recap = 0;
      for (const san of all) {
        if (san.includes('x')) caps++;
        const last = san.charCodeAt(san.length - 1);
        if (last === 43 || last === 35) checks++;
        const end = san.length - Number(last === 43 || last === 35);
        const destEnd = san[end - 2] === '=' ? end - 2 : end;
        if (san.slice(destEnd - 2, destEnd) === prevTo) recap++;
      }
      out.push({ moves: all.length, caps, checks, recap, check: chess.inCheck(), capture: prevCapture, ply: k });
      const played = chess.move(moves[k - 1]);
      prevCapture = Boolean(played.captured);
      prevTo = played.to;
    }
  } catch {
    return null;
  }
  return out;
}
