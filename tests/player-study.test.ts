import { test } from 'node:test';
import assert from 'node:assert/strict';
import games from './games.json';
import { runCheck } from '../src/lib/check';
import { compareCritical, summarize } from '../src/lib/criticalPeers';
import { PEER_NODES } from '../src/lib/criticalFeatures';
import { type Review, type reviewPositions } from '../src/lib/critical';
import { lichess } from '../src/lib/lichess';
import { calibrate, performance, studyGames, studyRequest, type Member } from '../src/lib/performance';
import { emptyStudy, remaining, runPlayerStudy } from '../src/lib/playerStudy';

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
  const checked = await runCheck('Example', { max: 20, nodes: 100000, matched: true }, () => {}, signal);
  assert.equal(checked.rows.length, 30);
  assert.equal(checked.fromLichess, 30);
  await review(checked.candidates, PEER_NODES, signal, (_, results) => {
    const summary = compareCritical(results, PEER_NODES, true, false)!.summary;
    const p = performance(checked.rows, summary)!;
    assert.equal(p.n, 30);
    assert.equal(p.consistency, 1);
    assert.deepEqual({ ...p, holdout: false }, saved.members[0]);
    assert.equal(performance(checked.rows.slice(1), summary), null);
    assert.equal(performance(checked.rows, null), null);
  });
});

test('only fit accounts in this band set ranks, excluding the player being checked', () => {
  const members: Member[] = Array.from({ length: 50 }, (_, i) => ({
    id: 'id' + i, band: 4, critical: i, quality: i / 50, consistency: i / 50, holdout: i >= 40,
    n: 40, hits: 20, expected: 20,
  }));
  const result = calibrate(members, 4);
  assert.ok(result.rank);
  assert.equal(result.rank(members[19]), 48.75);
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

test('steady low-quality play does not earn consistency credit and clocks have no weight', () => {
  const rows = studyGames(raw, 'example').map(({row}) => ({ ...row, acc: 30, err: 1, acpl: 300, prec: 0 }));
  const s = summarize(rows.map(r => ({ game:r.g, hit:true, expected:0.7 })));
  const p = performance(rows, s)!;
  assert.equal(p.consistency, 0);
  assert.ok(p.quality < 0);
  assert.deepEqual(performance(rows.map(r => ({ ...r, tcv: 100 })), s), p);
});
