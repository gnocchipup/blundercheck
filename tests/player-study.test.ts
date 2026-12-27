import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Chess } from 'chess.js';
import { rescore } from '../scripts/rescore-players';
import { experimentalMatch } from '../src/lib/experimental';
import { PerformanceScore, StudyMembers } from '../src/components/PerformanceScore';
import { ScoreIndicators } from '../src/components/Indicators';
import games from './games.json';
import { runCheck } from '../src/lib/check';
import { bundledPlayers, playerScale } from '../src/lib/playerReference';
import { comparePlayer } from '../src/lib/baseline';
import { qualityBaseline } from '../src/lib/performance';
import { summarize } from '../src/lib/criticalPeers';
import { PEER_NODES } from '../src/lib/criticalFeatures';
import { describe, type Review, type reviewPositions } from '../src/lib/critical';
import { lichess } from '../src/lib/lichess';
import { calibrate, performance, studyGames, studyRequest, performanceLevel, type Member } from '../src/lib/performance';
import { emptyStudy, modelExport, playerExport, remaining, reviewStudyGames, runPlayerStudy, studyVersion } from '../src/lib/playerStudy';

const moves = games[0].moves.slice(0, 36);
const raw = Array.from({ length: 32 }, (_, i) => ({
  id: 'fixture' + i, moves: moves.join(' '), analysis: moves.map(() => ({ eval: 0 })),
  players: { white: { user: { name: 'Example' }, rating: 1500 }, black: { user: { name: 'Opponent' }, rating: 1550 } },
}));
const review: typeof reviewPositions = async (positions, nodes, _signal, progress) => {
  assert.equal(nodes, PEER_NODES);
  const results: Review[] = positions.map((candidate, i) => ({
    candidate, depth: 12, gap: 20, critical: i % 10 === 0, recapture: false, rank: i % 30 ? 1 : 2,
    lines: [{ move: candidate.played, san: candidate.san, cp: 0, win: 50 }],
  }));
  progress(results.length, results);
};

test('study selection uses up to 30 unique qualifying games within the latest 50 analysed', () => {
  const bad = { ...raw[0], analysis: [] };
  const bot = { ...raw[1], players: { ...raw[1].players, black: { user: { name: 'Bot', title: 'BOT' }, rating: 1450 } } };
  const sample = studyGames([bad, bot, raw[2], ...raw.slice(2)], 'EXAMPLE');
  assert.equal(sample.length, 30);
  assert.deepEqual(sample.map(s => s.game.id), raw.slice(2).map(g => g.id));
  assert.equal(studyGames([...Array(22).fill(bad), ...raw], 'example').length, 28);
  assert.equal(studyGames(raw, 'someoneelse').length, 0);
});

test('pause survives reload and the resumed pilot matches a full account check', async t => {
  let saved = { ...emptyStudy(), focus: 3 };
  const client = {
    arenas: async () => ({ finished: [{ id: 'a', perf: { key: 'blitz' }, nbPlayers: 50 }] }),
    arenaResults: async () => ['Flagged', 'Example', 'example'].map(username => ({ username, rating: 1520 })),
    users: async (ids: string[]) => ids.map(id => ({ id, tosViolation: id === 'flagged' })),
    games: async (id: string, opts: typeof studyRequest) => {
      assert.equal(id, 'example');
      assert.deepEqual(opts, studyRequest);
      return raw;
    },
  };
  const save = (s: typeof saved) => { saved = JSON.parse(JSON.stringify(s)); };
  const stop = new AbortController();
  await assert.rejects(runPlayerStudy(saved, stop.signal, save, () => {}, client,
    async () => { stop.abort(); }), { name: 'AbortError' });
  assert.equal(saved.members.length, 0);
  assert.deepEqual(saved.queue.map(s => s.id), ['example']);
  const signal = new AbortController().signal;
  await runPlayerStudy(saved, signal, save, () => {}, client, review);
  assert.equal(remaining(saved), 0);
  assert.equal(saved.members.length, 1);
  assert.deepEqual(saved.tried, ['flagged', 'example']);
  await runPlayerStudy(saved, signal, save, () => {}, client, review);
  assert.equal(saved.members.length, 1);
  t.mock.method(lichess, 'user', async () => ({ id: 'example', username: 'Example' }));
  t.mock.method(lichess, 'games', client.games);
  const stages: string[] = [];
  const checked = await runCheck('Example', { max: 20, nodes: 100000, matched: true }, p => stages.push(p.stage), signal, null, review);
  assert.deepEqual([...new Set(stages)], ['profile', 'games', 'review', 'score']);
  assert.equal(checked.primary, checked.study);
  assert.equal(checked.rows.length, 30);
  assert.equal(checked.fromLichess, 30);
  const summary = checked.study.peers!.summary;
  const p = performance(checked.rows, summary)!;
  assert.equal(p.n, 30);
  assert.equal(p.consistency, 1);
  assert.deepEqual({ ...p, holdout: false }, saved.members[0]);
  assert.equal(performance(checked.rows.slice(1), summary), null);
  assert.equal(performance(checked.rows, null), null);
});

test('only fit accounts in this band set ranks, excluding the player being checked', () => {
  const members: Member[] = Array.from({ length: 50 }, (_, i) => ({
    id: 'id' + i, band: 4, critical: i, quality: i / 50, consistency: i / 50, holdout: i >= 40,
    n: 40, hits: 20, expected: 20,
  }));
  const result = calibrate(members, 4);
  assert.ok(result.rank);
  assert.equal(result.rank(members[19]), 48.75);
  assert.deepEqual(result.compare(members[19]), {score:48.75, level:'Performance among peers', above:20, tied:1});
  const breakdown = result.breakdown(members[19]);
  assert.deepEqual(breakdown.components.map(c => c.weight), [0.5, 0.35, 0.15]);
  assert.equal(breakdown.components[0].mean, 19.5);
  assert.equal(breakdown.components[0].percentile, 48.75);
  assert.equal(breakdown.components.reduce((sum,c) => sum + c.contribution, 0), breakdown.total);
  assert.ok(breakdown.components.every(c => Math.abs(c.contribution - c.adjusted * c.weight) < 1e-12));
  assert.equal(result.topDecile, 10);
  assert.equal(result.testMean, 100);
  assert.equal(calibrate(members, 4, 'id1').rank, null);
  assert.equal(calibrate(members, 4, 'id45').rank, null);
  assert.equal(calibrate(members, 5).rank, null);
  assert.equal(calibrate(members.map(m => ({ ...m, consistency: 1 })), 4).rank, null);
  const changed = members.map(m => m.holdout ? { ...m, critical: -1000 } : m);
  const updated = calibrate(changed, 4);
  assert.ok(updated.rank);
  assert.equal(updated.rank(members[19]), 48.75);
  assert.equal(updated.topDecile, 0);
});

test('new studies can replay complete players without names, IDs or a second engine run', async () => {
  let saved = { ...emptyStudy(), focus:3 };
  const client = {
    arenas:async () => ({}), arenaResults:async () => [], users:async () => [],
    games:async () => raw,
  };
  const direct: Review[] = [];
  saved.queue.push({ id:'example', band:3, checked:true });
  await runPlayerStudy(saved, new AbortController().signal, s => { saved = JSON.parse(JSON.stringify(s)); },
    () => {}, client, async (positions, _nodes, _signal, progress) => {
      const results = positions.map((c,i) => {
        const moves = new Chess(c.fen).moves({ verbose:true }).map(m => m.lan).filter(m => m !== c.played);
        const hit = i % 20 === 0;
        const item = describe(c, { depth:10, search:{ first:2, stable:5, changes:2 }, lines:[
          { move:hit ? c.played : moves[0], cp:i % 10 === 0 ? 300 : 10 },
          { move:hit ? moves[0] : c.played, cp:0 }, { move:moves[1], cp:-50 },
        ] })!;
        if (item.critical) direct.push(item);
        return item;
      });
      progress(results.length, results);
    });
  const original = playerExport(saved);
  assert.equal(original.studyVersion, studyVersion);
  assert.doesNotMatch(JSON.stringify(original), /inputsV2|fixture|example|opponent/i);
  saved.members.push({ ...original.members[0], id:'legacy' });
  const input = modelExport(saved);
  assert.equal(input.members.length, 1);
  assert.doesNotMatch(JSON.stringify(input), /fixture|example|opponent|legacy|startpos/i);
  const computed = rescore(input);
  assert.notEqual(computed.studyVersion, studyVersion);
  assert.equal(computed.members[0].critical, summarize(direct.map(r => ({
    game:r.candidate.game, hit:r.rank === 1, expected:experimentalMatch(r)!,
  })))!.z);
  assert.equal(computed.members[0].quality, original.members[0].quality);
  assert.equal(computed.members[0].consistency, original.members[0].consistency);
  input.members[0].decisions.pop();
  assert.throws(() => rescore(input), /Invalid player summary/);
});

test('performance descriptions use the combined percentile with inclusive review thresholds', () => {
  assert.deepEqual([0, 89.99, 90, 94.99, 95, 100].map(performanceLevel),
    ['Performance among peers', 'Performance among peers', 'Above typical performance', 'Above typical performance',
      'Unusually strong performance', 'Unusually strong performance']);
});

test('a regular 40-game check scores only the same 30 games as the matching study', async t => {
  const exportGames = Array.from({length:40}, (_,i) => ({
    ...raw[0], id: 'game' + i, createdAt: 1000 - i,
    players: { ...raw[0].players, white: {user: {name:'Example'}, rating:2135} },
  }));
  t.mock.method(lichess, 'user', async () => ({ id: 'example', username: 'Example' }));
  t.mock.method(lichess, 'games', async () => exportGames);
  const signal = new AbortController().signal;
  const checked = await runCheck('Example', {max:40, nodes:100000}, () => {}, signal, null, review);
  assert.equal(checked.matched, false);
  assert.equal(checked.rows.length, 40);
  const ids = checked.studyRows.map(r => r.g);
  assert.deepEqual(ids, exportGames.slice(0,30).reverse().map(g => g.id));
  const selected = studyGames(exportGames, 'example');
  const comparison = await reviewStudyGames(selected, signal, () => {}, review);
  assert.ok(comparison?.summary);
  assert.equal(checked.primary.peers?.summary?.n, 40);
  assert.deepEqual(checked.study.peers?.summary, comparison.summary);
  const p = performance(checked.studyRows, comparison.summary)!;
  const members = Array.from({length:50}, (_,i) => ({
    ...p, id:'other'+i, critical:i - 100, quality:i - 100, consistency:i / 100, holdout:i >= 40,
  }));
  function render(cohort: Member[], rows = checked.studyRows) {
    return renderToStaticMarkup(createElement(StudyMembers.Provider, { value:cohort },
      createElement(PerformanceScore, {rows, matched: true, matchedCount: rows.length,
        comparison: comparePlayer(qualityBaseline(), rows), summary: checked.study.peers!.summary})));
  }
  const scored = render(members);
  assert.match(scored, /2000–2199/);
  assert.match(scored, /Unusually strong performance/);
  assert.match(scored, /40<\/strong> players in the local study/);
  assert.match(scored, /<details[^>]*><summary[^>]*>How the performance rank was calculated/);
  assert.match(scored, /Weighted total/);
  assert.match(scored, /adjusted Z/);
  const fresh = render([]);
  assert.match(fresh, /57<\/strong> players in the bundled study/);
  assert.match(fresh, /Average accuracy/);
  assert.match(fresh, /Best moves in critical positions/);
  assert.doesNotMatch(fresh, /Suspicion/);
  assert.match(render(members.slice(0,49)), /bundled study/);
  const partial = render(members, checked.studyRows.slice(0,29));
  assert.match(partial, /Found 29/);
  assert.match(partial, /critical moves found/);
  assert.doesNotMatch(partial, /Weighted total/);
  const uncovered = render([], checked.studyRows.map(r => ({...r, r: 1250})));
  assert.match(uncovered, /1200–1399/);
  assert.match(uncovered, /Average accuracy/);
  assert.doesNotMatch(uncovered, /Weighted total/);
  const graphs = (matched: boolean, cohort = members) => renderToStaticMarkup(
    createElement(StudyMembers.Provider, { value:cohort },
      createElement(ScoreIndicators, {rows: checked.studyRows, summary: comparison.summary, matched})));
  const charts = graphs(true);
  for (const label of ['Critical choices · 50%', 'Move quality · 35%', 'Games above average · 15%',
    'Move accuracy', 'Precision', 'Error rate', 'Average centipawn loss']) assert.ok(charts.includes(label));
  assert.doesNotMatch(charts, /Precision in difficult positions|Variation across games|Move time variation/);
  assert.doesNotMatch(graphs(false), /Percentile|Critical choices · 50%/);
  assert.match(graphs(true, []), /57 bundled study players/);
  assert.match(graphs(true, members.slice(0,49)), /Critical choices · 50%/);
});

test('recent games and the automatic score share one search per position', async t => {
  t.mock.method(lichess, 'user', async () => ({ id:'example' }));
  t.mock.method(lichess, 'games', async (_id: string, opts: {analysedOnly?:boolean}) =>
    opts.analysedOnly ? raw : raw.slice(0,20));
  let calls = 0;
  const checked = await runCheck('example', {max:20, nodes:40000}, () => {}, new AbortController().signal, null,
    async (positions, ...args) => {
      calls++;
      assert.equal(positions.length, 300);
      assert.equal(new Set(positions.map(c => c.game + '/' + c.ply)).size, positions.length);
      await review(positions, ...args);
    });
  assert.equal(calls, 1);
  assert.equal(checked.primary.reviews.length, 200);
  assert.equal(checked.study.reviews.length, 300);
  assert.equal(checked.studyRows.length, 30);
});

test('a stopped review propagates cancellation and a missing line suppresses scoring', async t => {
  t.mock.method(lichess, 'user', async () => ({ id:'example' }));
  t.mock.method(lichess, 'games', async () => raw);
  const check = (search: typeof reviewPositions) => runCheck('example', {max:30, matched:true, nodes:40000},
    () => {}, new AbortController().signal, null, search);
  await assert.rejects(check(async () => {throw new DOMException('Stopped','AbortError');}), {name:'AbortError'});
  const partial = await check((positions, ...args) => review(positions.slice(1), ...args));
  assert.ok(partial.reviewError);
  assert.equal(partial.study.peers, null);
  assert.equal(partial.study.reviews.length, 299);
});

test('incomplete engine searches and undersized exports cannot produce a matched score', async () => {
  const selected = studyGames(raw, 'example');
  const signal = new AbortController().signal;
  assert.equal(await reviewStudyGames(selected.slice(1), signal, () => {}, review), null);
  const partial: typeof reviewPositions = (positions, nodes, signal, progress) =>
    review(positions.slice(1), nodes, signal, progress);
  assert.equal(await reviewStudyGames(selected, signal, () => {}, partial), null);
});

test('steady low-quality play does not earn consistency credit and clocks have no weight', () => {
  const rows = studyGames(raw, 'example').map(({row}) => ({ ...row, acc: 30, err: 1, acpl: 300, prec: 0 }));
  const s = summarize(rows.map(r => ({ game:r.g, hit:true, expected:0.7 })));
  const p = performance(rows, s)!;
  assert.equal(p.consistency, 0);
  assert.ok(p.quality < 0);
  assert.deepEqual(performance(rows.map(r => ({ ...r, tcv: 100 })), s), p);
});

test('anonymous reference covers six bands without identifiers, pooling or matching the exact same run', () => {
  assert.equal(bundledPlayers.length, 321);
  const keys = bundledPlayers.map(m => [m.band, m.critical, m.quality, m.consistency].join('/'));
  assert.equal(new Set(keys).size, bundledPlayers.length);
  for (const band of [3, 4, 5, 6, 7, 8]) {
    const scale = calibrate(bundledPlayers, band);
    assert.ok(scale.rank);
    assert.equal(scale.fit + scale.test, band === 6 ? 71 : 50);
  }
  const member = bundledPlayers.find(m => m.band === 3 && !m.holdout)!;
  assert.deepEqual(Object.keys(member).sort(), ['band','consistency','critical','holdout','quality']);
  const p = { ...member, id: 'example', n: 25, hits: 10, expected: 12 };
  const excluded = playerScale([], {...p, quality: p.quality + 1e-14});
  assert.equal(excluded.fit, 39);
  assert.equal(excluded.rank, null);
  assert.ok(playerScale([], {...p, quality: p.quality + 0.1}).rank);
  assert.equal(playerScale([], {...p, band: 2}).rank, null);
});
