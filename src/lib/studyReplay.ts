import original from '../data/critical-reference.json';
import current from '../data/critical-reference-v2.json';
import bundled from '../data/baseline.json';
import { BAND_CENTERS } from './baseline';
import { featuresFromInputs, prediction, type PositionInputs } from './criticalFeatures';
import { summarize, v2Probability } from './criticalPeers';
import { STUDY_GAMES, type Member } from './performance';

export const legacyVersion = ['v1', bundled.meta.generatedAt, ...original.beta].join('/');
const prefix = 'v2/' + bundled.meta.generatedAt + '/';
export const studyVersion = prefix + current.beta.join('/');
export type SavedDecision = [gameNumber: number, hit: number, ...PositionInputs];
type Summary = Pick<Member, 'band' | 'quality' | 'consistency' | 'holdout' | 'critical' | 'hits' | 'n'>;

// Verify every decision against the source model before converting the player.
// Neither the account's group assignment nor the two other components change.
export function replayPlayer(player: Summary, decisions: SavedDecision[], source: string) {
  const { band, quality, consistency, holdout, n, hits, critical } = player;
  // V2 exports identify their own coefficients so a later refit can still
  // verify the source score. The baseline and input schema must match.
  const legacy = source === legacyVersion;
  const beta = legacy ? original.beta : typeof source === 'string' && source.startsWith(prefix)
    ? source.slice(prefix.length).split('/').map(Number) : [];
  if (!legacy && (beta.length !== current.beta.length || !beta.every(Number.isFinite) ||
      prefix + beta.join('/') !== source)) throw Error('Unknown player study version.');
  if (!Number.isInteger(band) || band < 0 || band >= BAND_CENTERS.length || typeof holdout !== 'boolean' ||
      ![quality, consistency, critical].every(Number.isFinite) || consistency < 0 || consistency > 1 ||
      !Array.isArray(decisions) || decisions.length !== n) throw Error('Invalid player summary.');
  const rows = decisions.map(row => {
    if (!Array.isArray(row) || row.length !== 18 || !row.every(Number.isSafeInteger))
      throw Error('Invalid saved inputs.');
    const [game, hit, ...inputs] = row;
    const expected = v2Probability(inputs);
    if (game < 0 || game >= STUDY_GAMES || (hit !== 0 && hit !== 1) || expected == null)
      throw Error('Unsupported decision.');
    const prior = source === studyVersion ? expected : prediction(beta, featuresFromInputs(inputs));
    return { game:String(game), hit:!!hit, expected, prior };
  });
  const result = summarize(rows);
  const check = source === studyVersion ? result : summarize(rows.map(d => ({ ...d, expected:d.prior })), legacy ? 'v1' : 'v2');
  if (!check || check.hits !== hits || Math.abs(check.z - critical) > 1e-8 || !result)
    throw Error('Inputs do not reproduce the source study.');
  return { critical:result.z, expected:result.expected };
}
