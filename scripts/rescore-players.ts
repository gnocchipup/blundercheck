import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { STUDY_GAMES, weights } from '../src/lib/performance';
import type { modelExport } from '../src/lib/playerStudy';
import { replayPlayer, studyVersion } from '../src/lib/studyReplay';

// Reproduce the old critical score before trusting the saved inputs. A partial
// replay could shift the reference by changing which positions qualify.
export function rescore(data: ReturnType<typeof modelExport>) {
  if (data.format !== 'critical-inputs-v2' ||
      data.gamesPerPlayer !== STUDY_GAMES || !Array.isArray(data.members) || !data.members.length)
    throw Error('Use Export model inputs from a compatible player study.');
  const members = data.members.map(player => {
    const { band, quality, consistency, holdout, decisions } = player;
    const { critical } = replayPlayer(player, decisions, data.sourceVersion);
    return { band, quality, consistency, holdout, critical };
  });
  return { studyVersion, gamesPerPlayer: STUDY_GAMES, weights, members };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , input, output] = process.argv;
  if (!input || !output) throw Error('Pass the model input file and a new output file.');
  const result = rescore(JSON.parse(readFileSync(input, 'utf8')));
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log('Recomputed', result.members.length, 'V2 player summaries.');
}
