import { useContext, useMemo } from 'react';
import { comparePlayer, type Comparison, type SignalKey } from '../lib/baseline';
import type { summarize } from '../lib/criticalPeers';
import type { Row } from '../lib/features';
import { performance, qualityBaseline, ratingBand, weights } from '../lib/performance';
import { playerScale } from '../lib/playerReference';
import { measures, StudyMembers } from './PerformanceScore';
import { fmtPct, Sheet, ZRuler } from './ui';

type Axis = [string, string];
type Metric = { name: string; what: string; axis: Axis };

const signals: Record<SignalKey, Metric> = {
  acc: {
    name: 'Move accuracy', what: 'Average accuracy after move 8, giving each game equal weight.',
    axis: ['Less accurate', 'More accurate'],
  },
  prec: {
    name: 'Precision', what: 'Share of moves that cost less than 2 percentage points of winning chances in undecided positions.',
    axis: ['Less precise', 'More precise'],
  },
  err: {
    name: 'Error rate', what: 'Share of moves that cost at least 10 percentage points of winning chances.',
    axis: ['More errors', 'Fewer errors'],
  },
  acpl: {
    name: 'Average centipawn loss', what: 'Average value given up per move. One pawn is worth 100 centipawns (cp).',
    axis: ['Larger losses', 'Smaller losses'],
  },
  hard: {
    name: 'Precision in difficult positions', what: 'Share of moves that cost less than 2 percentage points of winning chances in the hardest group.',
    axis: ['Less precise', 'More precise'],
  },
  cons: {
    name: 'Variation across games', what: 'The ± figure shows the spread of game accuracy in percentage points. Larger values mean bigger swings.',
    axis: ['More variable', 'Steadier'],
  },
  time: {
    name: 'Move time variation', what: 'How much thinking time varied relative to the player’s usual pace within each game.',
    axis: ['More uneven', 'More even'],
  },
};

// Read the gap from the same rounded values the player sees. Keep the full
// precision of the underlying score and its separately adjusted marker.
function displayed(key: SignalKey, raw: number) {
  const rate = key === 'prec' || key === 'hard' || key === 'err';
  const digits = (rate ? 100 * raw : raw).toFixed(key === 'time' ? 2 : 1);
  const label = key === 'cons' ? '±' + digits + ' pts' : key === 'time' ? digits :
    key === 'acpl' ? digits + ' cp' : digits + '%';
  return { value: Number(digits), label };
}

function gameFinding(key: SignalKey, value: number, peer: number) {
  if (value === peer) return 'About the same as peers';
  const higher = value > peer;
  if (key === 'cons' || key === 'time') {
    const subject = key === 'cons' ? 'Accuracy varied' : 'Move times varied';
    const amount = peer > 0 ? Math.round(100 * Math.abs(value - peer) / peer) : 0;
    return subject + (amount ? ' about ' + amount + '%' : '') + (higher ? ' more' : ' less') + ' than for peers';
  }
  const amount = Math.abs(value - peer).toFixed(1);
  if (key === 'acpl') return 'Lost ' + amount + ' cp ' + (higher ? 'more' : 'less') + ' per move than peers';
  return amount + (amount === '1.0' ? ' percentage point ' : ' percentage points ') + (higher ? 'higher' : 'lower') + ' than peers';
}

function Indicator({ name, what, values, finding, z, axis, missing }: {
  name: string; what: string; values: string; finding: string; z: number | null; axis: Axis; missing?: string;
}) {
  return <li className="grid gap-x-8 gap-y-3 py-5 md:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] md:items-center">
    <div>
      <h4 className="font-semibold">{name}</h4>
      <p className="text-sm text-soft">{what}</p>
      {values && <p className="num mt-1.5 text-sm">{values}</p>}
    </div>
    <div className="min-w-0">
      {z == null ? <p className="text-sm text-soft">{missing ?? 'Not enough games for a comparison.'}</p> : <>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-sm font-semibold">{finding}</p>
          <span className="num text-xs text-soft">{z >= 0.05 ? '+' : z <= -0.05 ? '−' : ''}{Math.abs(z).toFixed(1)} SD</span>
        </div>
        <ZRuler z={z} />
        <div className="grid grid-cols-3 text-xs text-soft">
          <span>{axis[0]}</span><span className="text-center">Peer average</span><span className="text-right">{axis[1]}</span>
        </div>
      </>}
    </div>
  </li>;
}

const qualityKeys: SignalKey[] = ['acc', 'prec', 'err', 'acpl'];

export function GameIndicators({ comparison, quality }: { comparison: Pick<Comparison, 'signals'>; quality: boolean }) {
  return <ul className="mt-3 divide-y divide-rule border-y border-rule">
    {comparison.signals.filter(s => qualityKeys.includes(s.key) === quality).map(({key, value, peer, z}) => {
      const meta = signals[key];
      const actual = value == null ? null : displayed(key, value);
      const expected = peer == null ? null : displayed(key, peer);
      return <Indicator key={key} {...meta} z={actual && expected ? z : null}
        finding={actual && expected ? gameFinding(key, actual.value, expected.value) : ''}
        values={actual && expected ? actual.label + ' vs ' + expected.label + ' for peers' : ''}
        missing={key === 'hard' ? 'Needs at least 20 difficult positions.' :
          key === 'time' ? 'Needs usable clock times from at least 5 games.' :
          key === 'prec' ? 'Needs at least 5 games with enough undecided positions.' : undefined} />;
    })}
  </ul>;
}

export function ScoreIndicators({ rows, summary, matched }: {
  rows: Row[]; summary: ReturnType<typeof summarize>; matched: boolean;
}) {
  const members = useContext(StudyMembers);
  const inputs = useMemo(() => comparePlayer(qualityBaseline(), rows), [rows]);
  const p = matched ? performance(rows, summary) : null;
  const scale = p && playerScale(members, p, summary?.model);
  const descriptions = {
    critical: p ? p.hits + ' of ' + p.n + ' best moves found in critical positions, with ' + p.expected.toFixed(1) + ' expected.' : '',
    quality: 'Combines the four measures below, adjusted for the player’s rating in each game.',
    consistency: p ? 'Move quality was above the peer average in ' + Math.round(p.consistency * rows.length) + ' of ' + rows.length + ' games.' : '',
  };
  return <Sheet className="border-ink p-5 sm:p-7">
    <h2 className="font-display text-2xl font-medium">Performance score components</h2>
    {p && scale?.rank ? <>
      <p className="mt-1 text-sm text-soft">The percentage beside each measure is its weight in the score. Each chart compares this run with {scale.fit} {scale.source} study players rated {ratingBand(p.band)}.</p>
      <ul className="mt-3 divide-y divide-rule border-y border-rule">
        {scale.breakdown(p).components.map(c => <Indicator key={c.key} name={measures[c.key] + ' · ' + fmtPct(c.weight)}
          what={descriptions[c.key]} z={c.adjusted} axis={['Lower', 'Higher']}
          values={'Percentile ' + c.percentile.toFixed(1)}
          finding={Math.abs(c.adjusted) < 0.05 ? 'Close to the study average' :
            c.adjusted > 0 ? 'Above the study average' : 'Below the study average'} />)}
      </ul>
    </> : <p className="mt-2 text-sm text-soft">{!matched
      ? 'The recent selection is separate from the score. The charts require 30 qualifying games.'
      : !p ? 'The weighted charts need a complete review of 30 matched games and enough critical decisions.'
        : 'The weighted charts need enough study players. See Overview for details.'}</p>}
    {inputs && <>
      <h3 className="mt-6 font-display text-xl">Move quality inputs</h3>
      <p className="mt-1 text-sm text-soft">Together these measures account for {fmtPct(weights.quality)} of the score. The comparison uses games included with Blundercheck.</p>
      <GameIndicators comparison={inputs} quality />
    </>}
  </Sheet>;
}
