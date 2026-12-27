import { readFileSync, writeFileSync } from 'node:fs';
import { BAND_CENTERS } from '../src/lib/baseline';
import { STUDY_GAMES, weights, type ReferencePlayer } from '../src/lib/performance';
import { studyVersion } from '../src/lib/playerStudy';

const input = process.argv[2];
if (!input) throw Error('Pass the JSON file from Export anonymous results.');
const data = JSON.parse(readFileSync(input, 'utf8'));
if (data.studyVersion !== studyVersion || data.gamesPerPlayer !== STUDY_GAMES ||
    Object.entries(weights).some(([k,v]) => data.weights?.[k] !== v) || !Array.isArray(data.members) || !data.members.length)
  throw Error('Expected a nonempty player export from this model.');

// Only include the five numeric/boolean values used for ranking. Never ship the recruitment queue or account IDs.
const members = data.members.map(({ band, holdout, critical, quality, consistency }: ReferencePlayer) => {
  if (!Number.isInteger(band) || band < 0 || band >= BAND_CENTERS.length ||
      typeof holdout !== 'boolean' || ![critical, quality, consistency].every(Number.isFinite) ||
      consistency < 0 || consistency > 1) throw Error('Invalid player summary.');
  return { band, holdout, critical, quality, consistency };
});
const header = JSON.stringify({ studyVersion, gamesPerPlayer: STUDY_GAMES, weights });
writeFileSync('src/data/player-reference.json', header.slice(0, -1) + ',"members":[\n' +
  members.map((m: ReferencePlayer) => JSON.stringify(m)).join(',\n') + '\n]}\n');
console.log('Bundled', members.length, 'anonymous player summaries.');
