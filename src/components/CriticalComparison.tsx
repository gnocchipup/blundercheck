import { MAX_RATING, MIN_RATING } from '../lib/criticalFeatures';
import { MIN_CRITICAL, MIN_GAMES, type compareCritical } from '../lib/criticalPeers';
import { fmtPct, Notice } from './ui';
import { sampleValidation } from '../data/critical-reference.json';

type PeerResult = NonNullable<ReturnType<typeof compareCritical>>;
const signed = (x: number) => (x < -0.0005 ? '−' : x > 0.0005 ? '+' : '') + (Math.abs(x) * 100).toFixed(1);

export function CriticalComparison({ result, canExpand }: { result: PeerResult; canExpand: boolean }) {
  const s = result.summary;
  const limits = result.excluded > 0 && <p className="mt-2 text-sm text-soft">
    Excluded {result.excluded} critical decisions outside supported peer data. The study covers ratings {MIN_RATING}–{MAX_RATING}.
  </p>;
  if (!s) return <div className="mt-5">
    <Notice title="More decisions needed for a peer comparison">
      {result.n} eligible critical moves across {result.games} games. The minimum is {MIN_CRITICAL} across {MIN_GAMES} games.
      {canExpand ? ' Choose “Review all” to include the remaining positions.' : ' A larger set of games may help.'}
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
            { label: 'Expected for peers · bundled model', rate: s.expectedRate, count: s.expected.toFixed(1), color: 'bg-felt' },
          ].map(r => <div key={r.label} className="mb-3">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-semibold">{r.label}</span>
              <span className="num text-sm"><span className="text-soft">{r.count} of {s.n}</span> · {fmtPct(r.rate,1)}</span>
            </div>
            <div className="h-2.5 bg-rule" aria-hidden><div className={'h-full ' + r.color} style={{ width: r.rate * 100 + '%' }} /></div>
          </div>)}
          <p className="text-sm text-soft">The bundled model estimates each move from the rating in that game, the engine gap and the position. Your local player study only sets the combined performance rank.</p>
        </div>
        <div>
          <p className="num text-3xl tracking-tight">{signed(s.difference)} <span className="text-base">percentage points</span></p>
          <p className="mt-2 text-sm">Across {s.games} games with critical moves. Leaving out one game at a time puts the difference between {signed(s.low)} and {signed(s.high)} points. This only measures sensitivity to individual games.</p>
          {s.low < 0 && s.high > 0 && <p className="mt-1 text-sm">A single game can change which side of the estimate this lands on.</p>}
          {s.n < 30 && <p className="mt-1 text-sm text-soft">Small sample. One move changes the rate by {(100 / s.n).toFixed(1)} points.</p>}
        </div>
      </div>
      <div className="mt-4 border-t border-rule pt-3 text-sm">
        <p className="label mb-1">How unusual was this result? · preliminary estimate</p>
        <p>Critical Z <strong className="num">{s.z > 0 ? '+' : ''}{s.z.toFixed(2)}</strong>. If choices were independent, the model gives a
          <strong className="num"> {s.tail < 0.0001 ? '<0.01%' : fmtPct(s.tail,2)} </strong>
          chance of finding at least {s.hits} of these {s.n} moves.</p>
        <p className="mt-1 text-soft">Decisions in a game and across a player’s games can be related. This can make a run look rarer than it is. This estimate cannot tell you whether someone used assistance.</p>
      </div>
      {limits}
      {canExpand && sampleValidation && <p className="mt-3 text-sm text-soft">
        Sample review. In testing, sampled positions averaged {fmtPct(sampleValidation.actual,1)} top choices versus {fmtPct(sampleValidation.expected,1)} expected. Use “Review all” for a more reliable comparison.
      </p>}
    </div>
  );
}
