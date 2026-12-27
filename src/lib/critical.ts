import { Chess } from 'chess.js';
import { EnginePool, waitFor, type UciEngine } from './engine';
import { MATE_CP, OPENING_PLIES, winPct, type Game } from './features';
import { PEER_NODES } from './criticalFeatures';

export const PER_GAME = 4;
export const GAP_POINTS = 10;
export const LINES = 3;
const CACHE = 'blundercheck.sf19.lines.v1';

export interface Candidate {
  game: string;
  rating: number;
  opponent: string;
  ply: number; // number of half-moves BEFORE the decision
  position: string;
  fen: string;
  played: string;
  san: string;
  count: number;
  previousCaptureTo: string | null;
}

export interface Line {
  move: string;
  cp: number; // side to move
}

export interface Review {
  candidate: Candidate;
  depth: number;
  lines: (Line & { san: string; win: number })[];
  gap: number;
  rank: number | null;
  recapture: boolean;
  critical: boolean;
  search?: SearchHistory;
}

export interface SearchHistory {
  first: number;
  stable: number;
  changes: number;
}

// Sample across the game, without using the chosen move, its loss or the result to rank candidates.
export function eligiblePositions(game: Game, white: boolean, evals: (number | null)[]): Candidate[] {
  const board = new Chess();
  const history: string[] = [];
  const options: Candidate[] = [];
  let previousCaptureTo: string | null = null;
  try {
    for (let i = 0; i < game.moves.length; i++) {
      const before = evals[i];
      const chance = before == null ? 0 : winPct(before);
      const eligible = i >= OPENING_PLIES && (i % 2 === 0) === white && chance > 15 && chance < 85;
      const count = eligible ? Math.min(LINES, board.moves().length) : 0;
      const m = board.move(game.moves[i]);
      const played = m.from + m.to + (m.promotion ?? '');
      if (count >= 2) options.push({
        game: game.id, rating: (white ? game.white : game.black).rating,
        opponent: (white ? game.black : game.white).name, ply: i,
        position: 'position startpos moves ' + history.join(' '), fen: m.before,
        played, san: m.san, count, previousCaptureTo,
      });
      history.push(played);
      previousCaptureTo = m.captured ? m.to : null;
    }
  } catch {
    return [];
  }
  return options;
}

export function samplePositions(options: Candidate[]): Candidate[] {
  const n = Math.min(options.length, PER_GAME);
  return Array.from({ length: n }, (_, i) => options[Math.floor((i + 0.5) * options.length / n)]);
}

// Ignore partial iterations and bounds. Only compare lines from one complete search depth.
export function collectLines(count: number) {
  let depth = 0;
  let lines = new Map<number, Line>();
  let best: { depth: number; lines: Line[] } | null = null;
  const leaders = new Map<number, string>();
  function read(line: string) {
    if (!line.startsWith('info ') || /\b(lowerbound|upperbound)\b/.test(line)) return;
    const d = Number(/\bdepth (\d+)/.exec(line)?.[1]);
    const index = Number(/\bmultipv (\d+)/.exec(line)?.[1]);
    const score = /\bscore (cp|mate) (-?\d+)/.exec(line);
    const move = /\bpv ([a-h][1-8][a-h][1-8][qrbn]?)\b/.exec(line)?.[1];
    if (!d || d < depth || !index || index > count || !score || !move) return;
    if (d > depth || index === 1) {
      depth = d;
      lines = new Map();
    }
    const v = Number(score[2]);
    lines.set(index, { move, cp: score[1] === 'mate' ? (v > 0 ? MATE_CP : -MATE_CP) : v });
    if (lines.size !== count) return;
    const sorted = Array.from({ length: count }, (_, i) => lines.get(i + 1)!);
    if (new Set(sorted.map(x => x.move)).size !== count || sorted.some((x, i) => i && x.cp > sorted[i - 1].cp)) return;
    best = { depth, lines: sorted };
    leaders.set(depth, sorted[0].move);
  }
  function history(): SearchHistory | undefined {
    if (!best) return;
    let first = 0, stable = 0, changes = 0;
    let previous: string | undefined;
    for (const [d, move] of leaders) {
      if (move === best.lines[0].move && !first) first = d;
      if (move !== previous) {
        stable = d;
        if (previous) changes++;
      }
      previous = move;
    }
    return { first, stable, changes };
  }
  return { read, result: () => best, history };
}

type Saved = { depth: number; lines: Line[]; search?: SearchHistory };
export function describe(candidate: Candidate, data: Saved): Review | null {
  if (data.lines.length !== candidate.count || data.depth < 2) return null;
  const board = new Chess(candidate.fen);
  const lines = data.lines.map(line => {
    const san = board.move(line.move).san;
    board.undo();
    return { ...line, san, win: winPct(line.cp) };
  });
  const gap = lines[0].win - lines[1].win;
  const rank = lines.findIndex(l => l.move === candidate.played) + 1 || null;
  // Classify by the best line regardless of whether the player found it.
  const recapture = lines[0].san.includes('x') && lines[0].move.slice(2, 4) === candidate.previousCaptureTo;
  return { candidate, depth: data.depth, lines, gap, rank, recapture, critical: gap >= GAP_POINTS && !recapture, search: data.search };
}

export async function analyseChoice(engine: UciEngine, c: Candidate, nodes: number, signal?: AbortSignal) {
  const collector = collectLines(c.count);
  const done = waitFor(engine, line => {
    collector.read(line);
    return line.startsWith('bestmove');
  }, 60000, signal);
  engine.send('ucinewgame');
  engine.send('setoption name MultiPV value ' + c.count);
  engine.send(c.position);
  engine.send('go nodes ' + nodes);
  await done;
  const result = collector.result();
  return result ? describe(c, { ...result, search: collector.history() }) : null;
}

export async function reviewPositions(candidates: Candidate[], nodes: number, signal: AbortSignal,
  progress: (completed: number, reviews: Review[]) => void, previous: Review[] = []) {
  const cache = new Map<string, Saved>();
  try {
    for (const [key, value] of JSON.parse(localStorage.getItem(CACHE) ?? '[]')) cache.set(key, value);
  } catch { cache.clear(); }
  const key = (c: Candidate) => [c.game, c.ply, nodes, c.count].join('/');
  const known = new Map(previous.map(r => [r.candidate, r]));
  const completed: Review[] = [];
  const todo: Candidate[] = [];
  for (const c of candidates) {
    const prior = known.get(c);
    if (prior) { completed.push(prior); continue; }
    const saved = cache.get(key(c));
    try {
      const hit = saved && describe(c, saved);
      // Older cache entries still suffice for noncritical moves and deeper reviews.
      if (hit && (hit.search || !hit.critical || nodes !== PEER_NODES)) { completed.push(hit); continue; }
    } catch { cache.delete(key(c)); }
    todo.push(c);
  }
  let done = completed.length;
  progress(done, [...completed]);
  if (!todo.length) return;
  // Keep the in-memory session complete even when the on-disk cache is bounded.
  const save = () => {
    try { localStorage.setItem(CACHE, JSON.stringify([...cache].slice(-1800))); } catch { /* optional */ }
  };
  const pool = await EnginePool.create(signal);
  try {
    await pool.forEach(todo, async (engine, c) => {
      const result = await analyseChoice(engine, c, nodes, signal);
      if (result) {
        completed.push(result);
        cache.set(key(c), { depth: result.depth, search: result.search, lines: result.lines.map(({ move, cp }) => ({ move, cp })) });
      }
      if (++done % 20 === 0) save();
      progress(done, [...completed]);
    }, signal);
  } finally {
    pool.dispose();
    save();
  }
}
