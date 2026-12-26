/**
 * Compares local Stockfish 19 lite evals with the Lichess server evals that
 * the baseline is built from, on the same games.
 *   npx tsx scripts/test-engine.ts tests/games.json 100000 5
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { evalGame, handshake, type UciEngine } from '../src/lib/engine';
import { extractRows, type Game } from '../src/lib/features';
import { analyseChoice, eligiblePositions } from '../src/lib/critical';
import { mean } from '../src/lib/stats';

const require = createRequire(import.meta.url);
const [file, nodesArg, countArg] = process.argv.slice(2);
const nodes = Number(nodesArg ?? 100000);
const games: Game[] = JSON.parse(fs.readFileSync(file, 'utf8')).slice(0, Number(countArg ?? 12));

if (!games.length || !games.some(g => g.evals?.length)) throw new Error('Provide games with server evaluations.');
const engine: UciEngine = { onLine: null, send: () => {}, terminate: () => {} };
const sf = require('stockfish')('lite-single', (line: string) => engine.onLine?.(line));
engine.send = (cmd) => sf.processCommand(cmd);
engine.terminate = () => sf.terminate?.();
await new Promise((r) => setTimeout(r, 1500));
await handshake(engine);

const d: Record<string, number[]> = { acc: [], prec: [], err: [], acpl: [] };
let positions = 0;
const t0 = Date.now();
for (const g of games) {
  const evals = await evalGame(engine, g, nodes, () => positions++);
  const server = extractRows(g);
  const local = extractRows(g, evals);
  for (const s of server) {
    const l = local.find((x) => x.p === s.p);
    if (!l) continue;
    d.acc.push(l.acc - s.acc);
    d.acpl.push(l.acpl - s.acpl);
    d.err.push(l.err - s.err);
    if (l.prec != null && s.prec != null) d.prec.push(l.prec - s.prec);
    console.log(g.id, s.r, 'acc server', s.acc.toFixed(1), 'local', l.acc.toFixed(1), '| prec', s.prec?.toFixed(2), l.prec?.toFixed(2), '| err', s.err.toFixed(2), l.err.toFixed(2));
  }
}
const secs = (Date.now() - t0) / 1000;
console.log(`nodes=${nodes}: ${positions} positions in ${secs.toFixed(1)}s (${(secs / games.length).toFixed(1)}s/game, ${Math.round((positions * nodes) / secs / 1000)} knps)`);
if (!d.acc.length) {
  engine.terminate();
  throw new Error('No comparable player-games were evaluated.');
}
if (process.argv.includes('--critical')) {
  for (const white of [true, false]) {
    let eligible = 0, complete = 0, critical = 0, top = 0;
    for (const game of games) {
      for (const c of eligiblePositions(game, white, game.evals ?? [])) {
        eligible++;
        const review = await analyseChoice(engine, c, nodes);
        if (!review) continue;
        complete++;
        if (review.critical) {
          critical++;
          if (review.rank === 1) top++;
        }
      }
    }
    console.log(white ? 'White' : 'Black', { eligible, complete, critical, top });
  }
}
engine.terminate();
for (const [key, values] of Object.entries(d)) {
  if (!values.length) console.log(key, 'no paired values');
  else console.log(`mean (local - server) ${key}: ${mean(values).toFixed(3)}  mean |diff|: ${mean(values.map(Math.abs)).toFixed(3)}`);
}
