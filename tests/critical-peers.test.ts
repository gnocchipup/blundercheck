import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import games from './games.json';
import reference from '../src/data/critical-reference.json';
import { describe, eligiblePositions, type Review } from '../src/lib/critical';
import { compareCritical, expectedMatch, summarize, upperTail } from '../src/lib/criticalPeers';
import { criticalFeatures, PEER_NODES } from '../src/lib/criticalFeatures';
import type { Game } from '../src/lib/features';

const g = games[1] as Game;
const white = eligiblePositions(g,true,g.evals!)[0];
const black = eligiblePositions(g,false,g.evals!)[0];
const alternatives = new Chess(white.fen).moves({ verbose:true }).map(m=>m.lan).filter(m=>m!==white.played);
function choice(rating:number, hit:boolean, game:string, cp=200):Review {
  return describe({ ...white, rating, game, played:hit ? alternatives[0] : white.played }, {
    depth:10, lines:[{move:alternatives[0],cp},{move:alternatives[1],cp:0},{move:alternatives[2],cp:-20}],
  })!;
}
const rows = Array.from({length:12}, (_,i) => choice(i<6 ? 1200 : 2250,i<8,'game'+(i%6)));

test('uses each side’s game rating and never the move played to predict the top choice', () => {
  assert.equal(white.rating,g.white.rating);
  assert.equal(black.rating,g.black.rating);
  assert.notEqual(white.rating,black.rating);
  const matched = choice(1500,true,'a');
  const missed = choice(1500,false,'b');
  assert.equal(matched.rank,1);
  assert.equal(missed.rank,null);
  assert.deepEqual(criticalFeatures(matched), criticalFeatures(missed));
  assert.equal(expectedMatch(matched),expectedMatch(missed));
  assert.ok(expectedMatch(rows[6])! > expectedMatch(rows[0])!);
  assert.notEqual(expectedMatch(matched),expectedMatch(choice(1500,true,'c',400)));
});

test('counts supported critical positions only and sums their individual expectations', () => {
  const result = compareCritical([...rows,choice(1500,true,'x',5),choice(2600,true,'y'),choice(750,true,'z')],PEER_NODES,true,false)!;
  assert.equal(result.excluded,2);
  const s = result.summary!;
  assert.equal(s.games,6);
  assert.equal(s.n,12);
  assert.equal(s.hits,8);
  assert.equal(s.actualRate,8/12);
  assert.ok(Math.abs(s.expected - 6 * (expectedMatch(rows[0])! + expectedMatch(rows[6])!)) < 1e-10);
  assert.ok(Math.abs(s.difference - s.actualRate + s.expectedRate) < 1e-10);
});

test('hides invalid comparisons, partial runs, bots and sparse player samples', () => {
  assert.equal(compareCritical(rows,100000,true,false),null);
  assert.equal(compareCritical(rows,PEER_NODES,false,false),null);
  assert.equal(compareCritical(rows,PEER_NODES,true,true),null);
  assert.equal(compareCritical(rows.slice(0,9),PEER_NODES,true,false)?.summary,null);
  assert.equal(compareCritical(rows.map(r=>({...r,candidate:{...r.candidate,game:'one'}})),PEER_NODES,true,false)?.summary,null);
  assert.equal(summarize([]),null);
});

test('sensitivity removes whole games, accounting for uneven counts',()=>{
  const d = Array.from({length:10},(_,i)=>({game:i<6?'one':String(i),hit:i<6,expected:0.5}));
  const s = summarize(d)!;
  assert.equal(s.low,-0.5);
  assert.equal(s.high,1.5/9);
  assert.equal(s.difference,0.1);
  assert.equal(s.z,1/Math.sqrt(2.5));
  assert.equal(s.tail,386/1024);
});

test('upper tail sums unequal match probabilities, including extreme outcomes', () => {
  assert.equal(upperTail([0.2,0.9], 0), 1);
  assert.ok(Math.abs(upperTail([0.2,0.9], 1) - 0.92) < 1e-14);
  assert.ok(Math.abs(upperTail([0.2,0.9], 2) - 0.18) < 1e-14);
  assert.ok(upperTail(Array(100).fill(0.5), 100) === 2 ** -100);
});

test('bundled reference has sufficient observations and a distinct holdout',()=>{
  assert.equal(reference.training.complete,reference.training.searched);
  assert.equal(reference.holdout.complete,reference.holdout.searched);
  assert.equal(reference.holdout.critical,reference.validation.n);
  assert.equal(reference.bands.reduce((sum,b)=>sum+b.critical,0), reference.training.critical);
  assert.ok(reference.validation.brier < reference.validation.ratingOnlyBrier);
});
