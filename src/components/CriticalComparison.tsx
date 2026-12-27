import { MAX_RATING, MIN_RATING } from '../lib/criticalFeatures';
import { matchGroups, MIN_CRITICAL, MIN_GAMES, type compareCritical } from '../lib/criticalPeers';
import { fmtPct, Notice } from './ui';

type PeerResult = NonNullable<ReturnType<typeof compareCritical>>;
const signed = (x: number) => (x < -0.0005 ? '−' : x > 0.0005 ? '+' : '') + (Math.abs(x) * 100).toFixed(1);

export function CriticalComparison({ result }: { result: PeerResult }) {
  const s = result.summary;
  const limits = result.excluded > 0 && <p className="mt-2 text-sm text-soft">
    Excluded {result.excluded} critical decisions outside supported peer data. The study covers ratings {MIN_RATING}–{MAX_RATING}.
  </p>;
  if (!s) return <div className="mt-5">
    <Notice title="More decisions needed for a peer comparison">
      {result.n} eligible critical moves across {result.games} games. The minimum is {MIN_CRITICAL} across {MIN_GAMES} games.
      {limits}
    </Notice>
  </div>;
  return (
    <div className="mt-6 border-y border-rule-strong bg-paper px-4 py-5 sm:px-6">
      <p className="label">Critical moves · exact top choices</p>
      <div className="mt-3 grid gap-x-10 gap-y-4 lg:grid-cols-[3fr_2fr]">
        <div>
          {[
            { label: 'Player', rate: s.actualRate, count: s.hits, color: 'bg-ink' },
            { label: result.model === 'v1' ? 'Expected for peers · original model' : 'Expected for peers · V2', rate: s.expectedRate, count: s.expected.toFixed(1), color: 'bg-felt' },
          ].map(r => <div key={r.label} className="mb-3">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-semibold">{r.label}</span>
              <span className="num text-sm"><span className="text-soft">{r.count} of {s.n}</span> · {fmtPct(r.rate,1)}</span>
            </div>
            <div className="h-2.5 bg-rule" aria-hidden><div className={'h-full ' + r.color} style={{ width: r.rate * 100 + '%' }} /></div>
          </div>)}
          <p className="text-sm text-soft">The model uses the player’s rating in each game and the position before each move.</p>
        </div>
        <div>
          <p className="font-display text-2xl">{Math.abs(s.difference) < 0.0005 ? 'In line with expectations' :
            (Math.abs(s.difference) * 100).toFixed(1) + ' percentage points ' + (s.difference > 0 ? 'above' : 'below') + ' expected'}</p>
          <p className="mt-2 text-sm">The player faced these choices in {s.games} games. Removing one game at a time changes the gap to between {signed(s.low)} and {signed(s.high)} percentage points.</p>
          {s.low < 0 && s.high > 0 && <p className="mt-1 text-sm">Leaving out a single game can flip the result from above to below the estimate.</p>}
          {s.n < 30 && <p className="mt-1 text-sm text-soft">Small sample. One move changes the rate by {(100 / s.n).toFixed(1)} points.</p>}
        </div>
      </div>
      <h3 className="mt-4 border-t border-rule pt-3 font-display text-xl">How often would peers find the best move?</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        {matchGroups(result.probabilities).map(g => <div key={g.name}>
          <p className="font-semibold">{g.name}</p>
          <p className="text-xs text-soft">{g.range} of peers</p>
          <p className="mt-1 text-sm">{g.n ? <><strong className="num">{g.hits} / {g.n}</strong> found · {g.expected.toFixed(1)} expected</> : 'No positions'}</p>
        </div>)}
      </div>
      <details className="mt-4 border-t border-rule pt-3 text-sm">
        <summary className="mb-1 cursor-pointer font-semibold">Statistical details</summary>
        <p>Critical Z <strong className="num">{s.z > 0 ? '+' : ''}{s.z.toFixed(2)}</strong>. If choices were independent, the model gives a
          <strong className="num"> {s.tail < 0.0001 ? '<0.01%' : fmtPct(s.tail,2)} </strong>
          chance of finding at least {s.hits} of these {s.n} moves.</p>
        <p className="mt-1 text-soft">Decisions in a game and across a player’s games can be related. This can make a run look rarer than it is. This estimate cannot tell you whether someone used assistance.</p>
      </details>
      {limits}
    </div>
  );
}
