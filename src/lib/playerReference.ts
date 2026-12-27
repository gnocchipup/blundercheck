import reference from '../data/player-reference.json';
import fallback from '../data/player-reference-v1.json';
import { compareCritical, type PeerModel } from './criticalPeers';
import { PEER_NODES } from './criticalFeatures';
import type { PositionSet } from './check';
import type { Row } from './features';
import { calibrate, performance, STUDY_GAMES, weights, type Member, type Performance, type ReferencePlayer } from './performance';
import { studyVersion, legacyVersion } from './studyReplay';

const measures = Object.keys(weights) as (keyof typeof weights)[];
function compatible(data: typeof reference, version: string) {
  return data.studyVersion === version && data.gamesPerPlayer === STUDY_GAMES &&
    measures.every(k => data.weights[k] === weights[k]);
}
export const bundledPlayers = compatible(reference, studyVersion) ? reference.members : [];
export const bundledBands = [...new Set(bundledPlayers.map(m => m.band))].sort((a,b) => a - b);
export const legacyPlayers: ReferencePlayer[] = compatible(fallback, legacyVersion) ? fallback.members : [];

// A local study can be the very same cohort as the export. Never pool the two.
export function playerScale(members: Member[], p: Performance, model: PeerModel = 'v2') {
  if (model === 'v2') {
    const local = calibrate(members, p.band, p.id);
    if (local.rank || !bundledBands.includes(p.band)) return { ...local, source: 'local' as const };
  }
  // The anonymous export cannot identify accounts. Drop identical runs, allowing
  // for floating-point rounding when the same games were summed in reverse order.
  const source = model === 'v2' ? bundledPlayers : legacyPlayers;
  const others = source.filter(m => !measures.every(k => Math.abs(m[k] - p[k]) < 1e-10));
  return { ...calibrate(others, p.band), source: 'bundled' as const };
}

// A fallback applies to the entire matched review, including position order,
// charts and expected counts. No individual V1 decisions enter a V2 score.
export function scoredPositions(set: PositionSet, rows: Row[], members: Member[]): PositionSet {
  if (set.peers?.model !== 'v2' || !set.peers.summary || rows.length !== STUDY_GAMES) return set;
  const p = performance(rows, set.peers.summary);
  if (!p || !legacyPlayers.some(m => m.band === p.band) || playerScale(members, p).rank ||
      calibrate(bundledPlayers, p.band).rank) return set;
  const peers = compareCritical(set.reviews, PEER_NODES, set.positions.length === set.reviews.length, false, 'v1');
  const original = performance(rows, peers?.summary ?? null);
  return original && playerScale([], original, 'v1').rank ? { ...set, peers } : set;
}
