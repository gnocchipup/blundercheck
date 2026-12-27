import { cachedEvals, EnginePool, positionsIn, storeEvals } from './engine';
import { eligiblePositions, reviewPositions, type Candidate, type Review } from './critical';
import { PEER_NODES } from './criticalFeatures';
import { compareCritical } from './criticalPeers';
import type { DiffModel } from './difficulty';
import { extractRows, fromLichessJson, MIN_MOVES, OPENING_PLIES, type Game, type Row } from './features';
import { isAbort, lichess } from './lichess';
import { STUDY_GAMES, studyGames, studyRequest } from './performance';

export interface ProfileInfo {
  id: string;
  name: string;
  title?: string;
  blitzRating?: number;
  blitzGames?: number;
  provisional: boolean;
  createdAt?: number;
  tosViolation: boolean;
  disabled: boolean;
}

export type Stage = 'profile' | 'games' | 'engine' | 'review' | 'score';

export interface CheckProgress {
  stage: Stage;
  fetched?: number;
  withServerEvals?: number;
  fromCache?: number;
  toAnalyse?: number;
  engines?: number;
  positionsDone?: number;
  positionsTotal?: number;
  gamesDone?: number;
  engineStartedAt?: number;
  reviewDone?: number;
  reviewTotal?: number;
}

export interface PositionSet {
  positions: Candidate[];
  reviews: Review[];
  peers: ReturnType<typeof compareCritical>;
}

export interface CheckResult {
  matched: boolean;
  studyRows: Row[];
  profile: ProfileInfo;
  /** The suspect's rows, oldest game first. */
  rows: Row[];
  fetched: number;
  fromLichess: number;
  fromCache: number;
  fromEngine: number;
  primary: PositionSet;
  study: PositionSet;
  reviewError: string | null;
  studyError: string | null;
  tooShort: number;
  notAnalysed: number;
  engineError: string | null;
  nodes: number;
  at: number;
}

/** Shortest game in which both players get enough scored moves. */
const MIN_PLIES = OPENING_PLIES + 2 * MIN_MOVES;

export async function runCheck(
  username: string,
  opts: { max: number; nodes: number; matched?: boolean },
  onProgress: (p: CheckProgress) => void,
  signal: AbortSignal,
  model?: DiffModel | null,
  review: typeof reviewPositions = reviewPositions,
): Promise<CheckResult> {
  let progress: CheckProgress = { stage: 'profile' };
  const report = (patch: Partial<CheckProgress>) => {
    progress = { ...progress, ...patch };
    onProgress(progress);
  };
  report({});

  const u = await lichess.user(username, signal);
  const profile: ProfileInfo = {
    id: String(u?.id ?? username.toLowerCase()),
    name: String(u?.username ?? username),
    title: typeof u?.title === 'string' ? u.title : undefined,
    blitzRating: typeof u?.perfs?.blitz?.rating === 'number' ? u.perfs.blitz.rating : undefined,
    blitzGames: typeof u?.perfs?.blitz?.games === 'number' ? u.perfs.blitz.games : undefined,
    provisional: Boolean(u?.perfs?.blitz?.prov),
    createdAt: typeof u?.createdAt === 'number' ? u.createdAt : undefined,
    tosViolation: Boolean(u?.tosViolation),
    disabled: Boolean(u?.disabled),
  };

  report({ stage: 'games' });
  const matched = !!opts.matched;
  const raw = await lichess.games(profile.id, matched ? studyRequest : { max: opts.max }, signal);
  // A regular export is also newest first. If it already covers the first
  // 30 qualifying analysed games we can reuse that exact slice for scoring.
  let selected = studyGames(raw, profile.id);
  const bot = profile.title === 'BOT';
  let studyError: string | null = null;
  if (!bot && !matched && selected.length < STUDY_GAMES) {
    try {
      selected = studyGames(await lichess.games(profile.id, studyRequest, signal), profile.id);
    } catch (e) {
      if (isAbort(e)) throw e;
      studyError = 'Could not fetch the matched games. The recent games are still available.';
    }
  }
  const games = matched ? selected.map(s => s.game)
    : raw.map(fromLichessJson).filter((g): g is Game => g != null);
  const isSuspect = (r: Row) => r.p === profile.id;

  const rows: Row[] = [];
  const candidates: Candidate[] = [];
  const add = (g: Game, row: Row, ev: (number | null)[], src: Row['src']) => {
    rows.push({ ...row, src });
    const eligible = eligiblePositions(g, row.color === 'white', ev);
    candidates.push(...eligible);
  };
  const pending: Game[] = [];
  let tooShort = 0;
  let fromLichess = 0;
  for (const g of games) {
    if (g.moves.length < MIN_PLIES) {
      tooShort++;
      continue;
    }
    const mine = g.evals ? extractRows(g, g.evals, { model }).filter(isSuspect) : [];
    if (mine.length) {
      add(g, mine[0], g.evals!, 'lichess');
      fromLichess++;
    } else pending.push(g);
  }

  // Games the engine already looked at in an earlier run.
  const cached = cachedEvals(pending.map((g) => g.id), opts.nodes);
  const todo: Game[] = [];
  let fromCache = 0;
  let fromEngine = 0;
  for (const g of pending) {
    const ev = cached.get(g.id);
    const mine = ev ? extractRows(g, ev, { model }).filter(isSuspect) : [];
    if (mine.length) {
      add(g, mine[0], ev!, 'cache');
      fromCache++;
    } else todo.push(g);
  }
  report({ fetched: games.length, withServerEvals: fromLichess, fromCache, toAnalyse: todo.length });

  let engineError: string | null = null;
  if (todo.length) {
    report({ stage: 'engine', positionsDone: 0, positionsTotal: todo.reduce((s, g) => s + positionsIn(g.moves.length), 0), gamesDone: 0 });
    const fresh: [string, (number | null)[]][] = [];
    const flush = () => storeEvals(fresh.splice(0), opts.nodes);
    let pool: EnginePool | null = null;
    try {
      pool = await EnginePool.create(signal);
      report({ engines: pool.size, engineStartedAt: Date.now() });
      let positionsDone = 0;
      let gamesDone = 0;
      let lastPaint = 0;
      await pool.analyse(
        todo,
        opts.nodes,
        () => {
          positionsDone++;
          if (Date.now() - lastPaint > 200) {
            lastPaint = Date.now();
            report({ positionsDone });
          }
        },
        (g, ev) => {
          gamesDone++;
          report({ gamesDone, positionsDone });
          if (!ev) return;
          fresh.push([g.id, ev]);
          if (fresh.length >= 3) flush();
          const mine = extractRows(g, ev, { model }).filter(isSuspect);
          if (mine.length) {
            add(g, mine[0], ev, 'stockfish');
            fromEngine++;
          }
        },
        signal,
      );
    } catch (e) {
      if (isAbort(e)) throw e;
      engineError = e instanceof Error ? e.message : 'The engine could not be started.';
    } finally {
      pool?.dispose();
      flush();
    }
  }

  const notAnalysed = raw.length - rows.length - tooShort;
  rows.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
  const fromServer = new Map(rows.filter(r => r.src === 'lichess').map(r => [r.g, r]));
  const studyRows = matched ? rows : selected.map(({game, row}) => {
    const existing = fromServer.get(game.id);
    if (existing) return existing;
    const detailed = model ? extractRows(game, game.evals, { model }).find(isSuspect) : null;
    return { ...(detailed ?? row), src: 'lichess' as const };
  }).reverse();
  // Both views can contain the same position. Search it once even when
  // the two game exports have different sets of eligible plies.
  const studyIds = new Set(studyRows.map(r => r.g));
  const studyPositions = matched ? candidates : bot || selected.length < STUDY_GAMES ? [] : [
    ...candidates.filter(c => studyIds.has(c.game) && fromServer.has(c.game)),
    ...selected.filter(s => !fromServer.has(s.game.id))
      .flatMap(({ game, row }) => eligiblePositions(game, row.color === 'white', game.evals!)),
  ];
  const key = (c: Candidate) => c.game + '/' + c.ply;
  const unique = [...new Map([...candidates, ...studyPositions].map(c => [key(c), c])).values()];
  const reviewed = new Map<string, Review>();
  let reviewError: string | null = null;
  report({ stage: 'review', reviewDone: 0, reviewTotal: unique.length });
  if (unique.length) {
    let lastPaint = 0;
    try {
      await review(unique, PEER_NODES, signal, (done, values) => {
        // reviewPositions appends successful searches in completion order.
        for (let i = reviewed.size; i < values.length; i++) {
          const r = values[i];
          reviewed.set(key(r.candidate), r);
        }
        if (done === unique.length || Date.now() - lastPaint >= 150) {
          report({ reviewDone: done });
          lastPaint = Date.now();
        }
      });
    } catch (e) {
      if (isAbort(e)) throw e;
      reviewError = 'Stockfish stopped during the position review. Run the check again to reuse cached searches.';
    }
    if (!reviewError && reviewed.size < unique.length) {
      reviewError = 'Some positions lacked complete engine lines. Run the check again to retry them.';
    }
  }
  signal.throwIfAborted();
  report({ stage: 'score' });
  const makeSet = (positions: Candidate[]): PositionSet => {
    const reviews = positions.map(c => reviewed.get(key(c))).filter((r): r is Review => !!r);
    const complete = positions.length > 0 && reviews.length === positions.length;
    return { positions, reviews, peers: compareCritical(reviews, PEER_NODES, complete, bot) };
  };
  const primary = makeSet(candidates);
  const study = matched ? primary : makeSet(studyPositions);
  return { matched, studyRows, profile, rows, primary, study, reviewError, studyError,
    fetched: raw.length, fromLichess, fromCache, fromEngine, tooShort, notAnalysed, engineError, nodes: opts.nodes, at: Date.now() };
}
