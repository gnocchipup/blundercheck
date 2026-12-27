import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { GAP_POINTS, PER_GAME, reviewPositions, type Candidate, type Review } from '../lib/critical';
import { isAbort } from '../lib/lichess';
import { cn } from '../utils/cn';
import { Button, ExtLink, fmtPct, Notice, Segmented, Sheet, Stat } from './ui';
import { PEER_NODES } from '../lib/criticalFeatures';
import { compareCritical } from '../lib/criticalPeers';
import { CriticalComparison } from './CriticalComparison';
import { ScorePanel } from './PerformanceScore';
import type { Row } from '../lib/features';
import { STUDY_GAMES } from '../lib/performance';

const glyphs = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };

function Board({ candidate: c, move }: { candidate: Candidate; move: string }) {
  const chess = new Chess(c.fen);
  const black = chess.turn() === 'b';
  return (
    <div className="grid aspect-square w-full max-w-[360px] grid-cols-8 grid-rows-8 border border-ink" role="img"
      aria-label={`Position before ${c.san}. ${black ? 'Black' : 'White'} to move. Highlighting ${move}.`}>
      {Array.from({ length: 64 }, (_, i) => {
        const idx = black ? 63 - i : i;
        const f = idx % 8, rank = 8 - Math.floor(idx / 8);
        const square = ('abcdefgh'[f] + rank) as Square;
        const piece = chess.get(square);
        const active = square === move.slice(0, 2) || square === move.slice(2, 4);
        return <div key={square} className={cn('relative grid place-items-center leading-none',
          active ? 'bg-[#eabe60]' : (rank + f) % 2 ? 'bg-felt' : 'bg-paper')}>
          {i % 8 === 0 && <span className="absolute left-0.5 top-0.5 text-[9px]">{rank}</span>}
          {i >= 56 && <span className="absolute right-0.5 bottom-0.5 text-[9px]">{square[0]}</span>}
          {piece && <span style={{ fontFamily: '"Segoe UI Symbol", "DejaVu Sans", serif', fontSize: 'clamp(18px, 7vw, 34px)',
            color: piece.color === 'w' ? '#fff' : '#151610', WebkitTextStroke: piece.color === 'w' ? '1px #151610' : undefined }}>
            {glyphs[piece.type]}︎
          </span>}
        </div>;
      })}
    </div>
  );
}

function Position({ item, expected }: { item: Review; expected?: number }) {
  const { candidate: c, lines, rank } = item;
  const [move, setMove] = useState(c.played);
  const black = c.ply % 2 === 1;
  const number = Math.floor(c.ply / 2) + 1;
  const loss = rank ? lines[0].win - lines[rank - 1].win : null;
  return (
    <div className="grid gap-6 md:grid-cols-[minmax(220px,340px)_1fr]">
      <Board candidate={c} move={move} />
      <div className="min-w-0">
        <p className="label">{black ? 'Black' : 'White'} to move · vs {c.opponent} · depth {item.depth}</p>
        <h3 className="mt-2 font-display text-2xl">{number}{black ? '…' : '.'} {c.san} · {rank === 1 ? 'Top choice' : rank ? 'Choice #' + rank : 'Outside top ' + lines.length}</h3>
        <p className="mt-1 text-sm text-soft">
          {item.gap.toFixed(1)} points separate the first two choices.{' '}
          {loss == null ? 'The played move has no exact value in these lines.' : `The played move lost ${loss.toFixed(1)} points against the best line.`}
        </p>
        {item.recapture && <p className="mt-2 text-sm">Excluded from critical positions because the best move recaptures on the same square.</p>}
        {expected != null && <p className="mt-3 border-l-2 border-felt pl-3 text-sm">
          At rating <strong>{c.rating}</strong>, the model estimates that peers choose <strong>{lines[0].san}</strong> about <strong>{fmtPct(expected)}</strong> of the time in similar positions.
        </p>}
        <p className="label mt-5 mb-2">Highlight a move · estimated win chance for the mover</p>
        {[...lines, ...(rank ? [] : [{ move: c.played, san: c.san, win: null }])].map(l =>
          <button key={l.move} type="button" aria-pressed={l.move === move} onClick={() => setMove(l.move)}
            className={cn('num flex min-h-11 w-full items-center justify-between gap-2 border-b border-rule px-3 text-sm', l.move === move ? 'bg-ink text-sheet' : 'hover:bg-paper')}>
            <span>{l.san} {l.move === c.played && '· played'}</span><span>{l.win == null ? '—' : l.win.toFixed(1) + '%'}</span>
          </button>)}
        <ExtLink className="mt-4 inline-block text-sm" href={`https://lichess.org/${c.game}${black ? '/black' : ''}#${c.ply}`}>Open this position on Lichess ↗</ExtLink>
      </div>
    </div>
  );
}

export function CriticalPanel({ sample, positions, nodes: effort, bot, studyRows, matched, player }: {
  sample: Candidate[]; positions: Candidate[]; nodes: number; bot: boolean;
  studyRows: Row[]; matched: boolean; player: string;
}) {
  const [nodes, setNodes] = useState<number>(bot ? effort : PEER_NODES);
  const [full, setFull] = useState(matched);
  const candidates = full ? positions : sample;
  const [reviews, setReviews] = useState<Review[]>([]);
  const [done, setDone] = useState(0);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [all, setAll] = useState(false);
  const [index, setIndex] = useState(0);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  function changeBudget(next: number) {
    if (nodes === next || running) return;
    setNodes(next);
    setReviews([]);
    setIndex(0);
    setFull(matched);
    setAll(false);
    setDone(0);
    setMessage('');
  }

  async function start(expand = full) {
    setFull(expand);
    const ctl = new AbortController();
    controller.current = ctl;
    setRunning(true);
    setIndex(0);
    setMessage('');
    try {
      await reviewPositions(expand ? positions : sample, nodes, ctl.signal, (n, values) => {
        if (!ctl.signal.aborted) { setDone(n); setReviews(values); }
      }, reviews);
    } catch (e) {
      setMessage(isAbort(e) ? 'Review stopped. Completed positions remain available.' : 'Stockfish could not finish the review. Your game comparison is still available.');
    } finally { setRunning(false); }
  }

  const critical = running ? [] : reviews.filter(r => r.critical);
  const visible = running ? [] : [...(all || !critical.length ? reviews : critical)].sort((a, b) => b.gap - a.gap || a.candidate.game.localeCompare(b.candidate.game) || a.candidate.ply - b.candidate.ply);
  const item = visible[index];
  const complete = !running && !message && done === candidates.length && reviews.length === done;
  const peers = useMemo(() => compareCritical(reviews, nodes, complete, bot), [reviews, nodes, complete, bot]);
  return (
    <Sheet className="border-ink p-5 sm:p-8">
      <p className="label mb-1">Stockfish · Compare alternatives</p>
      <h2 className="font-display text-3xl">Critical positions</h2>
      <p className="mt-2 max-w-[72ch] text-soft">Compare up to three moves at each decision. Start with up to {PER_GAME} evenly spaced positions per game or review every eligible position. A critical position requires a gap of at least {GAP_POINTS} win-probability points between the best and second move. We exclude positions where the best move is an immediate recapture.</p>
      {!bot && !!candidates.length && <div className="mt-4">
        {effort !== PEER_NODES && <Segmented
          legend="Review mode" value={nodes} onChange={changeBudget} disabled={running}
          options={[{ value: PEER_NODES, label: 'Peer comparison' }, { value: effort, label: 'Deeper review' }]} />}
        <p className="mt-2 text-sm text-soft">{nodes === PEER_NODES
          ? 'The comparison uses the same 40k search as the reference games. It estimates how often rating peers would find the top move in similar positions.'
          : 'Deeper review uses your selected effort. Switch back to peer comparison to use the reference search.'}</p>
      </div>}
      {!candidates.length ? <p className="mt-4">No eligible positions with two or more legal moves.</p> :
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {running ? <Button variant="ghost" onClick={() => controller.current?.abort()}>Stop review</Button> :
            (reviews.length < candidates.length || message) && <Button onClick={() => void start()}>{done ? 'Resume review' : `Review ${full ? 'all ' : ''}${candidates.length} positions`}</Button>}
          {!running && !full && positions.length > sample.length && <Button variant="ghost" onClick={() => void start(true)}>
            Review all {positions.length} positions
          </Button>}
          <p role="status" className="num text-sm text-soft">{running || done ? `${done} / ${candidates.length} processed · ` : ''}{nodes / 1000}k nodes per position · on this device</p>
        </div>}
      {running && <progress aria-label="Position review progress" className="mt-3 w-full accent-ink" value={done} max={candidates.length} />}
      {message && <div className="mt-4"><Notice>{message}</Notice></div>}
      {peers && !full && positions.length > sample.length && <p className="mt-3 text-sm">Choose “Review all” for a suspicion level based on the local player study.</p>}
      {!running && done > reviews.length && <p className="mt-3 text-sm">{done - reviews.length} positions lacked complete lines. Peer comparison requires a complete review.</p>}
      {!running && item && <>
        {!critical.length && <p className="mt-4 text-sm text-soft">No reviewed position qualified. Showing the largest gaps available.</p>}
        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Stat label="Critical positions" value={critical.length + ' / ' + reviews.length} sub={reviews.filter(r => r.recapture && r.gap >= GAP_POINTS).length + ' large-gap recaptures excluded'} />
          <Stat label="Top choice in critical positions" value={critical.length ? critical.filter(x => x.rank === 1).length + ' / ' + critical.length : '—'} sub="Exact move matches" />
          <Stat label="Games reviewed" value={new Set(reviews.map(r => r.candidate.game)).size} sub={done < candidates.length ? "Partial review" : full || positions.length === sample.length ? "All eligible decisions processed" : "Sampled decisions only"} />
        </div>
        {peers && <CriticalComparison result={peers} canExpand={!full && positions.length > sample.length} />}
        {peers && (full || positions.length === sample.length) && (!matched || studyRows.length === STUDY_GAMES) &&
          <ScorePanel player={player} rows={studyRows} decisions={peers.decisions} />}
        <div className="my-5 flex flex-wrap items-center justify-between gap-2 border-y border-rule py-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ink" checked={all || !critical.length} disabled={!critical.length}
            onChange={e => { setAll(e.target.checked); setIndex(0); }} /> Include recaptures and smaller gaps</label>
          <div className="flex items-center gap-3">
            <Button variant="ghost" className="px-3" disabled={!index} onClick={() => setIndex(index - 1)}>Previous</Button>
            <span className="num text-sm">{index + 1} / {visible.length}</span>
            <Button variant="ghost" className="px-3" disabled={index >= visible.length - 1} onClick={() => setIndex(index + 1)}>Next</Button>
          </div>
        </div>
        <Position key={item.candidate.game + '/' + item.candidate.ply} item={item} expected={peers?.probabilities.get(item)} />
        <p className="mt-5 max-w-[78ch] text-sm text-soft">Largest gaps first. Engine rankings can change with search depth. The peer estimate describes move choices and cannot establish whether a player received assistance.</p>
      </>}
    </Sheet>
  );
}
