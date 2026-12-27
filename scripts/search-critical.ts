/**
 * npm run critical:search
 * Read three 16 MB zstd prefixes in ref/ (100 MB with --experimental).
 * Resume by game after an interruption.
 * Save only anonymous position features, matches and counts (no PGNs or player IDs).
 */
import { fork } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as fzstd from 'fzstd';
import { bandOf } from '../src/lib/baseline';
import { analyseChoice, eligiblePositions, samplePositions, GAP_POINTS, LINES, PER_GAME } from '../src/lib/critical';
import { criticalFeatures, experimentalFeatures, EXPERIMENTAL_VARIABLES, MIN_RATING, MAX_RATING, PEER_NODES, VARIABLES } from '../src/lib/criticalFeatures';
import { handshake, type UciEngine } from '../src/lib/engine';
import { MATE_CP, MIN_MOVES, OPENING_PLIES, type Game } from '../src/lib/features';

const months = ['2025-10','2025-11','2025-12'];
const experimental = process.argv.includes('--experimental');
const work = experimental ? 'ref/critical-work/v2' : 'ref/critical-work';
const require = createRequire(import.meta.url);
const spec = { months, excludeRecaptures:true, bytes: experimental ? 100_000_000 : 16_000_000, engine: require('stockfish/package.json').version as string,
  nodes: PEER_NODES, gap: GAP_POINTS, lines: LINES, sample: PER_GAME, variables: experimental ? EXPERIMENTAL_VARIABLES : VARIABLES };
type Job = { game: Game; white: boolean; month: string };
export type RecordRow = { id: string; month: string; rating: number; searched: number; complete: number; sampled: number;
  decisions: { x: number[]; hit: number; sample: boolean }[] };

// Only games whose move annotations stay aligned with the main line qualify.
function parse(line: string, h: Record<string,string>, id: string): Game | null {
  if (!h.Event?.startsWith('Rated Blitz') || h.WhiteTitle === 'BOT' || h.BlackTitle === 'BOT' ||
      h.FEN || !line.includes('%eval') || !h.White || !h.Black) return null;
  const moves: string[] = [];
  const evals: (number | null)[] = [null];
  for (const m of line.matchAll(/([A-Za-z][A-Za-z0-9+#=-]*)[!?]*\s*\{([^}]*)\}/g)) {
    moves.push(m[1]);
    const e = /%eval (#?)(-?[\d.]+)/.exec(m[2]);
    evals.push(!e ? null : e[1] ? (e[2].startsWith('-') ? -MATE_CP : MATE_CP) : Math.round(Number(e[2]) * 100));
  }
  if (moves.length < OPENING_PLIES + 2 * MIN_MOVES) return null;
  return {
    id, moves, evals, white: { name:'White', rating: Number(h.WhiteElo) },
    black: { name:'Black', rating: Number(h.BlackElo) }, winner:null, t:0, initial:0, increment:0, clocks:null,
  };
}

function* chooseGames() {
  const seen = new Set<string>();
  for (const month of months) {
    const jobs: Job[] = [];
    const counts = Array(9).fill(0);
    const holdout = month === months.at(-1);
    const cap = experimental ? (holdout ? 100 : 420) : (holdout ? 36 : 60);
    let h: Record<string,string> = {}, rest = '', scanned = 0;
    let skip = false;
    const td = new TextDecoder();
    const dec = new fzstd.Decompress(bytes => {
      const lines = (rest + td.decode(bytes, { stream:true })).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        if (line.startsWith('[')) {
          const m = /^\[(\w+) "(.*)"\]/.exec(line);
          if (m) h[m[1]] = m[2];
        } else if (line.startsWith('1.')) {
          const tags = h;
          h = {};
          scanned++;
          if (skip || counts.every(n => n >= cap)) continue;
          const game = parse(line, tags, month + '-' + scanned);
          if (!game) continue;
          const names = [tags.White.toLowerCase(), tags.Black.toLowerCase()];
          if (names.some(p => seen.has(p))) continue;
          // One side per game, neither player can appear again, including in the holdout.
          const white = scanned % 2 === 0;
          const r = white ? game.white.rating : game.black.rating;
          if (!Number.isFinite(r) || r < MIN_RATING || r > MAX_RATING || counts[bandOf(r)] >= cap) continue;
          counts[bandOf(r)]++;
          names.forEach(p => seen.add(p));
          jobs.push({ game, white, month });
        }
      }
    });
    const data = fs.readFileSync('ref/' + month + (experimental ? '.v2.zst' : '.prefix.zst'));
    if (data.length !== spec.bytes) throw Error('Unexpected prefix size for ' + month);
    for (let i=0; i<data.length; i+=1<<20) {
      // Reserve fresh December games beyond the original 16 MB test slice.
      skip = experimental && holdout && i < 17_000_000;
      dec.push(data.subarray(i, i+(1<<20)));
    }
    console.log(month, scanned, 'games scanned, selected by band', counts);
    yield jobs;
  }
}

async function worker() {
  const engine: UciEngine = { onLine:null, send:cmd => sf.processCommand(cmd), terminate:() => sf.terminate?.() };
  const sf = require('stockfish')('lite-single', (line: string) => engine.onLine?.(line));
  await new Promise(r => setTimeout(r,1500));
  await handshake(engine);
  process.on('message', async ({game,white,month}: Job) => {
    try {
      const options = eligiblePositions(game, white, game.evals!);
      const sample = new Set(samplePositions(options));
      const result: RecordRow = { id:game.id, month, rating: (white ? game.white : game.black).rating,
        searched:options.length, complete:0, sampled:sample.size, decisions:[] };
      for (const c of options) {
        const r = await analyseChoice(engine, c, PEER_NODES);
        if (!r) continue;
        result.complete++;
        if (r.critical) {
          const x = experimental ? experimentalFeatures(r) : criticalFeatures(r);
          if (!x || !x.every(Number.isFinite)) throw Error('Incomplete critical features');
          result.decisions.push({ x, hit:Number(r.rank === 1), sample:sample.has(c) });
        }
      }
      process.send!(result);
    } catch (e) { console.error(e); process.exit(1); }
  });
  process.once('disconnect', () => { engine.terminate(); process.exit(); });
  process.send!(null);
}

async function search(jobs: Job[], directory: string) {
  if (jobs.length < 100) throw Error('Insufficient games');
  fs.mkdirSync(directory, { recursive:true });
  const file = directory + '/results.ndjson';
  const configuration = JSON.stringify({ ...spec, ids:jobs.map(j=>j.game.id) });
  const manifest = directory + '/spec.json';
  if (fs.existsSync(manifest) && fs.readFileSync(manifest,'utf8') !== configuration) {
    throw Error('Work directory belongs to a different dataset. Move it aside before restarting.');
  }
  fs.writeFileSync(manifest,configuration);
  const load = () => fs.existsSync(file) ? fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(s=>JSON.parse(s) as RecordRow) : [];
  const done = new Set(load().map(g => g.id));
  const todo = jobs.filter(j => !done.has(j.game.id));
  const count = Math.min(todo.length, Math.max(1, Math.min(8, Math.floor(availableParallelism()/2))));
  let next = 0;
  console.log(count, 'engines for', todo.length, 'games');
  await Promise.all(Array.from({length:count}, () => new Promise<void>((resolve,reject) => {
    const p = fork(fileURLToPath(import.meta.url), experimental ? ['--worker','--experimental'] : ['--worker'], { execArgv:['--import','tsx'] });
    p.on('message', (row: RecordRow | null) => {
      if (row) {
        fs.appendFileSync(file,JSON.stringify(row)+'\n');
        done.add(row.id);
        if (done.size % 100 === 0) console.log(done.size, '/', jobs.length);
      }
      if (next < todo.length) p.send(todo[next++]);
      else p.disconnect();
    });
    p.once('error',reject);
    p.once('exit',code=>code === 0 ? resolve() : reject(Error('Engine exited with code ' + code)));
  })));
  const rows = load().sort((a,b) => a.id.localeCompare(b.id));
  if (rows.length !== jobs.length || done.size !== jobs.length) throw Error('Incomplete results');
  return rows;
}
async function main() {
  const rows: RecordRow[] = [];
  if (experimental) {
    for (const jobs of chooseGames()) {
      rows.push(...await search(jobs, work + '/' + jobs[0].month));
    }
  } else {
    rows.push(...await search([...chooseGames()].flat(), work));
  }
  fs.writeFileSync(work+'/observations.json', JSON.stringify({ spec, rows }));
}
if (process.argv.includes('--worker')) await worker();
else await main();
