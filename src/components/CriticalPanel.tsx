import { useEffect, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { GAP_POINTS, reviewPositions, type Candidate, type Review } from '../lib/critical';
import { isAbort } from '../lib/lichess';
import { cn } from '../utils/cn';
import { Button, ExtLink, fmtPct, Notice, Segmented, Sheet, Stat } from './ui';
import { PEER_NODES } from '../lib/criticalFeatures';
import { CriticalComparison } from './CriticalComparison';
import { expectedMatch, orderPositions, type PeerModel, type PositionOrder } from '../lib/criticalPeers';
import type { Row } from '../lib/features';
import type { PositionSet } from '../lib/check';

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

function Position({ item, expected, model }: { item: Review; expected?: number; model?: PeerModel }) {
  const { candidate: c, lines, rank } = item;
  const [move, setMove] = useState(c.played);
  const black = c.ply % 2 === 1;
  const number = Math.floor(c.ply / 2) + 1;
  const loss = rank ? lines[0].win - lines[rank - 1].win : null;
  const other = model === 'v1' ? 'v2' : 'v1';
  const alternate = expected == null ? null : expectedMatch(item, other);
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
          At rating <strong>{c.rating}</strong>, the {model === 'v1' ? 'original' : 'V2'} model estimates that peers choose <strong>{lines[0].san}</strong> about <strong>{fmtPct(expected)}</strong> of the time in similar positions.
        </p>}
        {alternate != null && item.search && <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-semibold">Compare with the {other === 'v1' ? 'original' : 'V2'} model</summary>
          <p className="mt-2">The {other === 'v1' ? 'original' : 'V2'} estimate for {lines[0].san} is <strong>{fmtPct(alternate)}</strong>. V2 also considers alternative captures and checks, remaining material and how the engine’s search unfolded.</p>
          <p className="mt-2 text-soft">{item.search.changes === 0 ? <>{lines[0].san} led at every completed depth.</> : <>
            {lines[0].san} first led at depth {item.search.first} and held the lead from depth {item.search.stable} onward. The top move changed {item.search.changes === 1 ? 'once' : item.search.changes + ' times'}.
          </>}</p>
          <p className="mt-2 text-soft">This comparison leaves the score, difficulty groups and move order unchanged.</p>
        </details>}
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

export function CriticalPanel({ data, effort, rows }: { data: PositionSet; effort: number; rows: Row[] }) {
  const [deep, setDeep] = useState(false);
  const [extra, setExtra] = useState<Review[]>([]);
  const [done, setDone] = useState(0);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [all, setAll] = useState(false);
  const [order, setOrder] = useState<PositionOrder>('gap');
  const [index, setIndex] = useState(0);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function deeper() {
    const ctl = new AbortController();
    controller.current = ctl;
    setRunning(true);
    setIndex(0);
    setMessage('');
    try {
      await reviewPositions(data.positions, effort, ctl.signal, (n, values) => {
        if (!ctl.signal.aborted) { setDone(n); setExtra(values); }
      }, extra);
      setIndex(0);
      setDeep(true);
    } catch (e) {
      setMessage(isAbort(e) ? 'Deeper search stopped. Completed searches are cached when possible.' : 'Stockfish could not finish the deeper review.');
    } finally { setRunning(false); }
  }

  const reviews = deep ? extra : data.reviews;
  const critical = reviews.filter(r => r.critical);
  const canRank = !deep && !!data.peers?.summary?.hits;
  const sort = !canRank && order === 'unexpected' ? 'gap' : order;
  const dates = new Map(rows.map(r => [r.g, r.t ?? 0]));
  const visible = orderPositions(all || !critical.length ? reviews : critical, sort, dates, data.peers?.probabilities);
  const item = visible[index];
  return <Sheet className="p-5 sm:p-7">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="label">Stockfish · {(deep ? effort : PEER_NODES) / 1000}k nodes per position</p>
        <h2 className="font-display text-2xl">{deep ? 'Deeper review' : 'Critical positions'}</h2>
      </div>
      {effort > PEER_NODES && data.positions.length > 0 && (running ?
        <Button variant="ghost" onClick={() => controller.current?.abort()}>Stop deeper search</Button> :
        <Button variant="ghost" onClick={() => {
          if (deep || extra.length === data.positions.length) { setDeep(!deep); setIndex(0); }
          else void deeper();
        }}>{deep ? 'Back to 40k review' : 'Deeper review · ' + effort / 1000 + 'k'}</Button>)}
    </div>
    {running && <div role="status" className="mt-3">
      <progress className="w-full accent-felt" value={done} max={data.positions.length} />
      <p className="num text-sm">{done} / {data.positions.length} positions</p>
    </div>}
    {message && <Notice>{message}</Notice>}
    <p className="mt-2 text-sm text-soft">{deep ? 'Deeper lines are for exploration. They do not change the score.' :
      'A critical move leads the next choice by at least ' + GAP_POINTS + ' win-probability points. Immediate recaptures are excluded.'}</p>
    <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
      <Stat label="Critical positions" value={critical.length + ' / ' + reviews.length} sub={reviews.filter(r => r.recapture && r.gap >= GAP_POINTS).length + ' large-gap recaptures excluded'} />
      <Stat label="Top choices" value={critical.length ? critical.filter(x => x.rank === 1).length + ' / ' + critical.length : '—'} sub="In critical positions" />
      <Stat label="Games reviewed" value={new Set(reviews.map(r => r.candidate.game)).size} sub={reviews.length + ' / ' + data.positions.length + ' decisions reviewed'} />
    </div>
    {!deep && data.peers && <CriticalComparison result={data.peers} />}
    {!item ? <p className="mt-4">No reviewed positions available.</p> : <>
      <div className="mt-5">
        <Segmented<PositionOrder> legend="Sort positions" value={sort} onChange={v => { setOrder(v); setIndex(0); }}
          options={[{ value: 'gap', label: 'Largest gap' },
            ...(canRank ? [{ value: 'unexpected' as const, label: 'Most unexpected' }] : []),
            { value: 'time', label: 'Chronological' }]} />
      </div>
      <div className="my-5 flex flex-wrap items-center justify-between gap-2 border-y border-rule py-3">
        {sort === 'unexpected' ? <p className="max-w-[60ch] text-sm">Only best moves the player found, starting with the ones peers were least likely to find.</p> :
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ink" checked={all || !critical.length} disabled={!critical.length}
          onChange={e => { setAll(e.target.checked); setIndex(0); }} /> Include recaptures and smaller gaps</label>}
        <div className="flex items-center gap-3">
          <Button variant="ghost" className="px-3" disabled={!index} onClick={() => setIndex(index - 1)}>Previous</Button>
          <span className="num text-sm">{index + 1} / {visible.length}</span>
          <Button variant="ghost" className="px-3" disabled={index >= visible.length - 1} onClick={() => setIndex(index + 1)}>Next</Button>
        </div>
      </div>
      <Position key={item.candidate.game + '/' + item.candidate.ply} item={item} model={data.peers?.model} expected={deep ? undefined : data.peers?.probabilities.get(item)} />
    </>}
  </Sheet>;
}
