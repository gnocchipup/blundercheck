import { test } from 'node:test';
import games from './games.json';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Chess } from 'chess.js';
import { boardFeatures } from '../src/lib/difficulty';
import { buildBaseline, comparePlayer, unpackRows } from '../src/lib/baseline';
import baseline from '../src/data/baseline.json';
import { collectLines, analyseChoice, describe, eligiblePositions, samplePositions, reviewPositions } from '../src/lib/critical';
import { cachedEvals, EnginePool, handshake, type UciEngine } from '../src/lib/engine';
import { runCheck } from '../src/lib/check';
import { lichess, LichessClient } from '../src/lib/lichess';
import { MATE_CP, type Game } from '../src/lib/features';

const moves = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7 c4 c6 cxb5 axb5 Nc3 Bb7 Bg5 h6 Bh4 Re8 Rc1 Bf8 a3 g6 d5 c5 Nxb5 Qb6 Bc4 Nh5 a4 Ndf6 b3 Nh7 Bf1 f5 exf5 gxf5 Nd2 Ng7 Nc4 Qa6'.split(' ');
const game: Game = {
  id: 'fixture1', white: { name: 'White', rating: 1500 }, black: { name: 'Black', rating: 1500 },
  moves, winner: null, evals: null, clocks: null, initial: 180, increment: 0, t: 0,
};
const ev = Array(moves.length + 1).fill(0);
const eligible = eligiblePositions(game, true, ev);
const candidates = samplePositions(eligible);
const storage = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: (k: string) => storage.get(k), setItem: (k: string, v: string) => storage.set(k, v),
}});

test('checks and promotions use the actual destination square', () => {
  assert.equal(boardFeatures(['e4','d5','Bb5+','c6','Bxc6+'])?.at(-1)?.recap, 1);
  // White can promote by capturing the rook that just moved back to a8.
  const line = ['a4','h5','a5','h4','a6','h3','axb7','Na6','e4','Rb8','e5','Ra8','bxa8=Q'];
  const board = new Chess();
  for (const move of line.slice(0,-1)) board.move(move);
  const expected = board.moves({verbose:true}).filter(m => m.to === 'a8').length;
  assert.equal(expected, 4);
  assert.equal(boardFeatures(line)?.at(-1)?.recap, expected);
});

test('rating comparison includes lower centipawn loss as a positive signal', () => {
  const { meta } = baseline;
  const rows = unpackRows(baseline.rows);
  const base = buildBaseline(rows, meta.icc, { model: { ...meta.diff, cuts: [meta.diff.cuts[0], meta.diff.cuts[1]] }, tiers: meta.tiers, hardSd: meta.hardSd, hardScale: meta.hardScale });
  const sample = comparePlayer(base, rows.slice(0,30))!;
  assert.equal(sample.signals.length, 7);
  const low = comparePlayer(base, rows.slice(0,30).map(r => ({ ...r, acpl:0 })))!;
  const loss = low.signals.find(s => s.key === 'acpl')!;
  assert.equal(loss.value, 0);
  assert.ok(loss.z! > 0);
  assert.ok(sample.hard?.n);
  assert.ok(!('prob' in sample));
  assert.equal(comparePlayer(base, []), null);
});

test('samples only eligible moves for the correct color and ignores post-move losses', () => {
  const black = samplePositions(eligiblePositions(game, false, ev));
  assert.equal(eligible.length, 18);
  assert.equal(candidates.length, 4);
  assert.ok(candidates.every(c => c.ply >= 16 && c.ply % 2 === 0 && c.position.split(' ').length === c.ply + 3));
  assert.ok(black.length === 4 && black.every(c => c.ply % 2 === 1));
  assert.deepEqual(eligiblePositions(game, true, ev.map((_, i) => i % 2 ? 900 : 0)), eligible);
  assert.deepEqual(eligiblePositions(game, false, ev.map(() => MATE_CP)), []);
});

test('discards mixed-depth, bound and duplicate alternatives, and parses mate scores', () => {
  const set = collectLines(2);
  set.read('info depth 8 multipv 1 score mate 2 pv e2e4');
  set.read('info depth 8 multipv 2 score cp 0 pv e2e4');
  assert.equal(set.result(), null);
  set.read('info depth 8 multipv 2 score cp -40 pv c2c4');
  set.read('info depth 9 multipv 1 score cp 33 pv d2d4');
  set.read('info depth 9 multipv 2 score cp 12 upperbound pv e2e4');
  assert.deepEqual(set.result(), { depth: 8, lines: [{move:'e2e4',cp:MATE_CP},{move:'c2c4',cp:-40}] });
  assert.deepEqual(set.history(), { first:8, stable:8, changes:0 });
});

test('tracks the first and uninterrupted lead of the final choice across complete depths', () => {
  const lines = collectLines(2);
  assert.equal(lines.history(), undefined);
  for (const [depth, move] of [[1,'e2e4'], [2,'d2d4'], [3,'e2e4'], [4,'e2e4'], [4,'d2d4'], [5,'d2d4']]) {
    lines.read('info depth ' + depth + ' multipv 1 score cp 55 pv ' + move);
    lines.read('info depth ' + depth + ' multipv 2 score cp 25 pv b1c3');
  }
  lines.read('info depth 6 multipv 1 score cp 60 pv g1f3');
  assert.equal(lines.result()?.depth, 5);
  assert.deepEqual(lines.history(), { first:2, stable:4, changes:3 });
});

test('critical gap is separate from the exact played move and near-equivalent choices', () => {
  const c = candidates[0];
  const others = new Chess(c.fen).moves({ verbose: true }).map(m => m.lan).filter(m => m !== c.played);
  const result = (score: number, played: string) => describe(c, {depth: 10, lines: [
    { move: others[0], cp: score }, { move: played, cp: 0 }, { move: others[1], cp: -100 },
  ]})!;
  assert.equal(result(5,c.played).critical, false);
  assert.equal(result(5,c.played).rank, 2);
  assert.equal(result(200,others[2]).critical, true);
  assert.equal(result(200,others[2]).rank, null);
});

test('only legacy critical positions need a fresh standard search to add depth history', async t => {
  const key = 'blundercheck.sf19.lines.v1';
  const positions = candidates.slice(0,2);
  const entries = positions.map((c, i) => {
    const lines = new Chess(c.fen).moves({ verbose:true }).slice(0,3).map((m,j) => ({
      move:m.lan, cp:j ? 0 : i ? 10 : 300,
    }));
    return [[c.game, c.ply, 40000, c.count].join('/'), { depth:8, lines }];
  });
  storage.set(key, JSON.stringify(entries));
  const missing = t.mock.fn(async (items:typeof positions) => {
    assert.deepEqual(items, [positions[0]]);
  });
  t.mock.method(EnginePool, 'create', async () => ({ forEach:missing, dispose(){} }));
  try {
    await reviewPositions(positions,40000,new AbortController().signal, () => {});
    assert.equal(missing.mock.callCount(), 1);
  } finally { storage.delete(key); }
});

test('a best-line recapture is excluded even when missed, other captures still count', () => {
  const black = eligiblePositions(game, false, ev);
  const first = eligible.find(c => c.san === 'cxb5')!;
  const reply = black.find(c => c.san === 'axb5')!;
  assert.equal(first.previousCaptureTo, null);
  assert.equal(reply.previousCaptureTo, 'b5');
  for (const c of [first, reply]) {
    const others = new Chess(c.fen).moves({ verbose: true }).map(m => m.lan).filter(m => m !== c.played);
    const lines = [c.played, ...others.slice(0, 2)].map((move, i) => ({ move, cp: i ? 0 : 200 }));
    for (const played of [c.played, others[0]]) {
      const r = describe({ ...c, played }, {depth:10, lines})!;
      assert.equal(r.recapture, c === reply);
      assert.equal(r.critical, c === first);
    }
    const otherBest = describe(c, { depth: 10, lines: [
      { move: others[0], cp: 200 }, { move: c.played, cp: 0 }, { move: others[1], cp: -10 },
    ] })!;
    assert.equal(otherBest.critical, true);
  }
});

test('429 deadline survives both cancellation and final retry exhaustion', async t => {
  const c = new LichessClient();
  c.cooldownMs = 55;
  c.gapMs = 0;
  const times: number[] = [];
  t.mock.method(globalThis, 'fetch', async () => {
    times.push(Date.now());
    return new Response('{}', { status: times.length <= 5 ? 429 : 200 });
  });
  const ctl = new AbortController();
  c.subscribe(s => { if (s.phase === 'cooldown') ctl.abort(); });
  await assert.rejects(c.user('first', ctl.signal), { name: 'AbortError' });
  await assert.rejects(c.user('second'), { status: 429 });
  await c.user('third');
  assert.equal(times.length, 6);
  for(let i = 1; i < times.length; i++) assert.ok(times[i] - times[i-1] >= 53);
});

test('cancellation flushes a partial batch, and rerunning uses cached evaluations', async t => {
  const raw = { id: game.id, moves: moves.join(' '), players: {
    white: { user: {name: 'White'}, rating: 1500 }, black: { user: {name: 'Black'}, rating: 1500 },
  }};
  t.mock.method(lichess, 'user', async () => ({ id: 'white' }));
  t.mock.method(lichess, 'games', async () => [raw, {...raw, id:'fixture2', moves:'e4 e5'}, {...raw, id:'fixture3',analysis:ev.map(() => ({eval:0}))}]);
  const dispose = t.mock.fn();
  const create = t.mock.method(EnginePool, 'create', async () => ({
    size:1, dispose, analyse: async (_games: Game[], _nodes: number, _pos: unknown, add: (g:Game, e:number[])=>void) => {
      add(game, ev);
      throw new DOMException('Aborted','AbortError');
    },
  }));
  const check = () => runCheck('white',{max:20,nodes:40000},()=>{},new AbortController().signal, null, async () => {});
  await assert.rejects(check(), {name:'AbortError'});
  assert.equal(dispose.mock.callCount(), 1);
  assert.equal(cachedEvals([game.id],40000).size, 1);
  const result = await check();
  assert.deepEqual([result.fetched,result.fromCache,result.fromLichess,result.fromEngine,result.tooShort,result.notAnalysed], [3,1,1,0,1,0]);
  assert.equal(create.mock.callCount(), 1);
  assert.equal(result.primary.positions.length, 36);
});

test('database fixtures yield legal decisions for both colors without forced moves', () => {
  for (const g of games as Game[]) {
    for (const white of [true,false]) {
      for (const c of eligiblePositions(g,white,g.evals!)) {
        const board = new Chess(c.fen);
        assert.ok(board.moves().length >= 2);
        assert.equal(board.turn(), white ? 'w' : 'b');
        assert.equal(board.move(c.played).san, c.san);
      }
    }
  }
});

test('Stockfish 19 lite returns legal alternatives for both sides and reuses cached searches', async t => {
  const require = createRequire(import.meta.url);
  const engine: UciEngine = { onLine:null, send:cmd=>sf.processCommand(cmd), terminate:()=>sf.terminate?.() };
  const sf = require('stockfish')('lite-single', (line: string) => engine.onLine?.(line));
  try {
    await new Promise(r => setTimeout(r, 1500));
    await handshake(engine);
    const positions = [...candidates,...samplePositions(eligiblePositions(game,false,ev))];
    const start = Date.now();
    const run = t.mock.fn(async (items: typeof positions, fn: (e:UciEngine,c:typeof positions[number])=>Promise<void>)=>{
      for (const item of items) await fn(engine,item);
    });
    t.mock.method(EnginePool, 'create',async () => ({ forEach:run, dispose(){} }));
    const review = async () => {
      let count = 0;
      await reviewPositions(positions,100000,new AbortController().signal,(_, values) => {
        count = values.length;
        assert.ok(values.every(r => r.lines.length === 3 && r.gap >= 0 && r.search && r.search.stable <= r.depth));
      });
      assert.equal(count,8);
    };
    await review();
    t.diagnostic('8 searches at 100k nodes, single worker: ' + (Date.now()-start) + ' ms');
    await review();
    assert.equal(run.mock.callCount(),1);
    const tacticalFen = '6k1/8/8/3q4/8/8/3R4/6K1 w - - 0 25';
    const capture = await analyseChoice(engine, {
      ...positions[0], position: 'position fen ' + tacticalFen, fen: tacticalFen, ply: 48, played:'d2d5', san:'Rxd5',
    },40000);
    assert.ok(capture?.critical && capture.rank === 1);
    const quick = await analyseChoice(engine, positions[0],40000);
    assert.ok(quick && quick.lines.length === 3);
  } finally { engine.terminate(); }
});
