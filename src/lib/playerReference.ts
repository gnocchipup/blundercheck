import reference from '../data/player-reference.json';
import { calibrate, STUDY_GAMES, weights, type Member, type Performance } from './performance';
import { studyVersion } from './playerStudy';

const measures = Object.keys(weights) as (keyof typeof weights)[];
const compatible = reference.studyVersion === studyVersion && reference.gamesPerPlayer === STUDY_GAMES &&
  measures.every(k => reference.weights[k] === weights[k]);
export const bundledPlayers = compatible ? reference.members : [];
export const bundledBands = [...new Set(bundledPlayers.map(m => m.band))].sort((a,b) => a - b);

// A local study can be the very same cohort as the export. Never pool the two.
export function playerScale(members: Member[], p: Performance) {
  const local = calibrate(members, p.band, p.id);
  if (local.rank || !bundledBands.includes(p.band)) return { ...local, source: 'local' as const };
  // The anonymous export cannot identify accounts. Drop identical runs, allowing
  // for floating-point rounding when the same games were summed in reverse order.
  const others = bundledPlayers.filter(m => !measures.every(k => Math.abs(m[k] - p[k]) < 1e-10));
  return { ...calibrate(others, p.band), source: 'bundled' as const };
}
