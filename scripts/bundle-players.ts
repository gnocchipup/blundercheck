import { readFileSync, writeFileSync } from 'node:fs';
import { BAND_CENTERS } from '../src/lib/baseline';
import { calibrate, STUDY_GAMES, weights, type ReferencePlayer } from '../src/lib/performance';
import { legacyVersion, studyVersion } from '../src/lib/studyReplay';

function readPlayers(input: string, version: string): ReferencePlayer[] {
  const data = JSON.parse(readFileSync(input, 'utf8'));
  if (data.studyVersion !== version || data.gamesPerPlayer !== STUDY_GAMES ||
      Object.entries(weights).some(([k,v]) => data.weights?.[k] !== v) || !Array.isArray(data.members) || !data.members.length)
    throw Error('Expected a nonempty player export from the matching model.');

  // Allow only these fields in either reference. Never pool two exports.
  const seen = new Set<string>();
  return data.members.map(({ band, holdout, critical, quality, consistency }: ReferencePlayer) => {
    if (!Number.isInteger(band) || band < 0 || band >= BAND_CENTERS.length ||
        typeof holdout !== 'boolean' || ![critical, quality, consistency].every(Number.isFinite) ||
        consistency < 0 || consistency > 1) throw Error('Invalid player summary.');
    const key = [band,critical,quality,consistency].join('/');
    if (seen.has(key)) throw Error('Repeated player summary.');
    seen.add(key);
    return { band, holdout, critical, quality, consistency };
  });
}

function writePlayers(file: string, studyVersion: string, members: ReferencePlayer[]) {
  const header = JSON.stringify({ studyVersion, gamesPerPlayer: STUDY_GAMES, weights });
  writeFileSync(file, header.slice(0, -1) + ',"members":[\n' +
    members.map(m => JSON.stringify(m)).join(',\n') + '\n]}\n');
  console.log('Bundled', members.length, 'anonymous player summaries in', file);
}

const [, , input, legacy] = process.argv;
if (!input) throw Error('Pass the V2 player summary file and optionally the original V1 export.');
const current = readPlayers(input, studyVersion);
const needsFallback = BAND_CENTERS.map((_, i) => !calibrate(current,i).rank);
if (legacy || !needsFallback.some(Boolean)) {
  // A complete V2 reference supersedes all bundled V1 summaries.
  const old = legacy ? readPlayers(legacy, legacyVersion) : [];
  const gaps = needsFallback.map((needed, i) => needed && !!calibrate(old,i).rank);
  writePlayers('src/data/player-reference-v1.json', legacyVersion, old.filter(m => gaps[m.band]));
}
writePlayers('src/data/player-reference.json', studyVersion, current);
