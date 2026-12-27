import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import original from '../src/data/critical-reference.json';
import experimental from '../src/data/critical-reference-v2.json';
import { BAND_CENTERS } from '../src/lib/baseline';
import { featuresFromInputs, prediction } from '../src/lib/criticalFeatures';
import { summarize } from '../src/lib/criticalPeers';
import { experimentalProbability } from '../src/lib/experimental';
import { STUDY_GAMES, weights } from '../src/lib/performance';
import { modelExport, studyVersion } from '../src/lib/playerStudy';

// Reproduce the old critical score before trusting the saved inputs. A partial
// replay could shift the reference by changing which positions qualify.
export function rescore(data: ReturnType<typeof modelExport>) {
  if (data.format !== 'critical-inputs-v2' || data.sourceVersion !== studyVersion ||
      data.gamesPerPlayer !== STUDY_GAMES || !Array.isArray(data.members) || !data.members.length)
    throw Error('Use Export model inputs from a compatible player study.');
  const members = data.members.map(({ band, quality, consistency, holdout, decisions, critical, n, hits }) => {
    if (!Number.isInteger(band) || band < 0 || band >= BAND_CENTERS.length || typeof holdout !== 'boolean' ||
        ![quality, consistency, critical].every(Number.isFinite) || consistency < 0 || consistency > 1 ||
        !Array.isArray(decisions) || decisions.length !== n) throw Error('Invalid player summary.');
    const rows = decisions.map(row => {
      if (!Array.isArray(row) || row.length !== 18 || !row.every(Number.isSafeInteger))
        throw Error('Invalid saved inputs.');
      const [game, hit, ...inputs] = row;
      const expected = experimentalProbability(inputs);
      if (game < 0 || game >= STUDY_GAMES || (hit !== 0 && hit !== 1) || expected == null)
        throw Error('Unsupported decision.');
      return { game: String(game), hit: !!hit, expected, old: prediction(original.beta, featuresFromInputs(inputs)) };
    });
    const check = summarize(rows.map(d => ({ ...d, expected: d.old })));
    const result = summarize(rows);
    if (!check || check.hits !== hits || Math.abs(check.z - critical) > 1e-8 || !result)
      throw Error('Inputs do not reproduce the original study.');
    return { band, quality, consistency, holdout, critical: result.z };
  });
  return { studyVersion: ['experimental', studyVersion, ...experimental.beta].join('/'), gamesPerPlayer: STUDY_GAMES, weights, members };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , input, output] = process.argv;
  if (!input || !output) throw Error('Pass the model input file and a new output file.');
  const result = rescore(JSON.parse(readFileSync(input, 'utf8')));
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log('Recomputed', result.members.length, 'experimental player summaries.');
}
