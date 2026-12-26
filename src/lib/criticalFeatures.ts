import { Chess } from 'chess.js';
import type { Review } from './critical';
import { sigmoid } from './stats';

// A separate fixed search budget makes the offline and in-browser measurements comparable.
export const PEER_NODES = 40_000;
export const MIN_RATING = 800;
export const MAX_RATING = 2599;
export const VARIABLES = ['rating', 'logGap', 'win', 'ply', 'capture', 'captureLastMover', 'check', 'inCheck', 'logChoices'] as const;

export const prediction = (beta: number[], x: number[]) =>
  sigmoid(beta.slice(1).reduce((sum, b, i) => sum + b * x[i], beta[0]));

// Use only information available before the move and the independent engine search.
// Never condition on the played move, its loss, the game result or the opponent's reply.
export function criticalFeatures(r: Review): number[] {
  const c = r.candidate;
  const board = new Chess(c.fen);
  const best = r.lines[0];
  const previous = c.position.split(' ').at(-1)!;
  const capture = best.san.includes('x');
  return [
    (c.rating - 1700) / 500,
    Math.log(r.gap / 10), (best.win - 50) / 25, (c.ply - 40) / 40,
    +capture, +(capture && previous.slice(2, 4) === best.move.slice(2, 4)),
    +/[+#]$/.test(best.san), +board.inCheck(), Math.log(board.moves().length / 25),
  ];
}
