import { Chess } from 'chess.js';
import { winPct } from './features';
import type { Review } from './critical';
import { sigmoid } from './stats';

// A separate fixed search budget makes the offline and in-browser measurements comparable.
export const PEER_NODES = 40_000;
export const MIN_RATING = 800;
export const MAX_RATING = 2599;
export const VARIABLES = ['rating', 'logGap', 'win', 'ply', 'capture', 'captureLastMover', 'check', 'inCheck', 'logChoices'] as const;
export const EXPERIMENTAL_VARIABLES = [...VARIABLES, 'ratingSquared', 'logChoicesSquared', 'quiet',
  'otherCaptures', 'otherChecks', 'material', 'discovery', 'stable', 'changes'] as const;

export const prediction = (beta: number[], x: number[]) =>
  sigmoid(beta.slice(1).reduce((sum, b, i) => sum + b * x[i], beta[0]));

// Use only information available before the move and the independent engine search.
// Never condition on the played move, its loss, the game result or the opponent's reply.
type BoardInputs = [rating: number, ply: number, capture: number, lastMover: number,
  check: number, inCheck: number, choices: number];

function boardInputs(r: Review, board: Chess, choices: number): BoardInputs {
  const c = r.candidate;
  const best = r.lines[0];
  const previous = c.position.split(' ').at(-1)!;
  const capture = best.san.includes('x');
  return [c.rating, c.ply, +capture, +(capture && previous.slice(2, 4) === best.move.slice(2, 4)),
    +/[+#]$/.test(best.san), +board.inCheck(), choices];
}

function baseFeatures([rating, ply, capture, lastMover, check, inCheck, choices]: BoardInputs, gap: number, win: number) {
  return [(rating - 1700) / 500, Math.log(gap / 10), (win - 50) / 25, (ply - 40) / 40,
    capture, lastMover, check, inCheck, Math.log(choices / 25)];
}

export function criticalFeatures(r: Review): number[] {
  const board = new Chess(r.candidate.fen);
  return baseFeatures(boardInputs(r, board, board.moves().length), r.gap, r.lines[0].win);
}

// Save integers instead of a board, move list or floating-point feature vector.
// They reproduce the same features for later coefficient changes.
export type PositionInputs = [...BoardInputs, bestCp: number, secondCp: number, otherCaptures: number,
  otherChecks: number, material: number, depth: number, first: number, stable: number, changes: number];
const pieceValue = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export function positionInputs(r: Review): PositionInputs | null {
  const h = r.search;
  if (!h || !r.lines[1] || ![h.first, h.stable, h.changes, r.depth].every(Number.isInteger) ||
      !(h.first >= 1 && h.stable >= h.first && h.stable <= r.depth && h.changes >= 0 && h.changes < r.depth)) return null;
  const board = new Chess(r.candidate.fen);
  const moves = board.moves();
  const inputs = boardInputs(r, board, moves.length);
  const captures = moves.filter(m => m.includes('x')).length - inputs[2];
  const checks = moves.filter(m => /[+#]$/.test(m)).length - inputs[4];
  const material = board.board().flat().reduce((sum, piece) => sum + (piece ? pieceValue[piece.type] : 0), 0);
  return [...inputs, r.lines[0].cp, r.lines[1].cp, captures, checks, material, r.depth, h.first, h.stable, h.changes];
}

export function featuresFromInputs(inputs: PositionInputs): number[] {
  const [rating, ply, capture, lastMover, check, inCheck, choices, bestCp, secondCp, captures, checks,
    material, depth, first, stable, changes] = inputs;
  const win = winPct(bestCp);
  const x = baseFeatures([rating, ply, capture, lastMover, check, inCheck, choices], win - winPct(secondCp), win);
  return [...x, x[0] ** 2, x[8] ** 2, +(!capture && !check), Math.log1p(captures), Math.log1p(checks),
    (material - 40) / 20, first / depth, stable / depth, Math.log1p(changes)];
}

export function experimentalFeatures(r: Review): number[] | null {
  const inputs = positionInputs(r);
  return inputs && featuresFromInputs(inputs);
}
