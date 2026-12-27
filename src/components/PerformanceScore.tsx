import { createContext, useContext } from 'react';
import { ELEVATED, MIN_FIT, MIN_TEST, performance, ratingBand, STUDY_GAMES, weights, type Member } from '../lib/performance';
import { playerScale } from '../lib/playerReference';
import type { Row } from '../lib/features';
import { MIN_CRITICAL, MIN_GAMES, type summarize } from '../lib/criticalPeers';
import type { Comparison } from '../lib/baseline';
import { Button, fmtPct, Notice, Sheet } from './ui';

export const StudyMembers = createContext<Member[]>([]);

const signed = (v: number, digits = 2) => {
  const value = Math.abs(v).toFixed(digits);
  return Number(value) === 0 ? value : (v > 0 ? '+' : '−') + value;
};
export const measures = {
  critical: 'Critical choices',
  quality: 'Move quality',
  consistency: 'Games above average',
};
export const measure = (key: keyof typeof weights, v: number) => key === 'consistency' ? fmtPct(v, 1) : signed(v);

type Summary = ReturnType<typeof summarize>;
type Scale = Exclude<ReturnType<typeof playerScale>, { rank: null }>;

function finding(s: NonNullable<Summary>) {
  const extra = s.hits - s.expected;
  const count = Math.round(Math.abs(extra));
  if (count < 2) return 'The player found about as many top moves as expected for their rating.';
  return 'The player found about ' + count + (extra > 0 ? ' more' : ' fewer') + ' top moves than expected for their rating.';
}

export function PerformanceScore({ rows, summary, comparison, matched, matchedCount, onReview }: {
  rows: Row[]; summary: Summary; comparison: Comparison | null; matched: boolean;
  matchedCount: number | null; onReview?: () => void;
}) {
  const members = useContext(StudyMembers);
  if (!rows.length) return <Notice title="No qualifying games">
    This selection needs rated blitz games with at least 10 evaluated moves after move 8.
    {matched && ' Try including recent games in Analysis options.'}
  </Notice>;

  const p = matched ? performance(rows, summary) : null;
  const scale = p && playerScale(members, p, summary?.model);
  const rank = p && scale?.rank ? scale.compare(p) : null;
  const accuracy = comparison?.signals.find(s => s.key === 'acc')?.peer;
  const hard = comparison?.hard;
  const above = p && Math.round(p.consistency * rows.length);
  const metrics = [
    ...(summary ? [['Best moves in critical positions', summary.hits + ' / ' + summary.n, summary.expected.toFixed(1) + ' / ' + summary.n]] : []),
    ...(comparison && accuracy != null ? [['Average accuracy', comparison.accMean.toFixed(1) + '%', accuracy.toFixed(1) + '%']] : []),
    ...(hard ? [['Precision in difficult positions', fmtPct(hard.rate, 1), fmtPct(hard.peer, 1)]] : []),
  ];
  return <Sheet className="border-ink">
    <div className="grid gap-6 p-5 sm:p-7 lg:grid-cols-[1fr_1.1fr] lg:gap-10">
      <div>
        <p className="label">{rows.length} {matched ? 'qualifying' : 'recent'} {rows.length === 1 ? 'game' : 'games'}{p && ' · Rating ' + ratingBand(p.band)}{summary && (summary.model === 'v1' ? ' · Original model' : ' · V2')}</p>
        <h2 className="mt-2 font-display text-3xl font-medium leading-tight">{rank?.level ??
          (summary ? summary.hits + ' of ' + summary.n + ' critical moves found' : 'Game review')}</h2>
        {scale && rank && <p className="mt-2">This run ranked above <strong>{scale.fit - rank.above - rank.tied} of {scale.fit}</strong> players in the {scale.source} study{rank.tied ? ' and tied with ' + rank.tied : ''}.</p>}
        {summary?.model === 'v1' && <p className="mt-2 text-sm text-soft">This review uses the original model and its matching study until the rating band has enough V2 players.</p>}
        {summary && <div className="mt-4 border-l-4 border-felt pl-4">
          <p>{finding(summary)}</p>
          {summary.low < 0 && summary.high > 0 && <p className="mt-1 text-sm text-soft">Leaving out one game can change which side of the estimate the player falls on.</p>}
          {above != null && <p className="mt-1 text-sm text-soft">Move quality was above the peer average in {above} of {rows.length} games.</p>}
        </div>}
        {!summary && <p className="mt-3 text-soft">Comparing critical moves needs a complete review with at least {MIN_CRITICAL} supported decisions across {MIN_GAMES} games.</p>}
        {onReview && <Button className="mt-5" onClick={onReview}>Review positions →</Button>}
      </div>
      <div className="min-w-0">
        {metrics.length > 0 && <table className="w-full text-left text-sm sm:text-base">
          <thead className="label"><tr><th scope="col" className="pb-3 font-normal">Measure</th>
            {['Player', 'Expected'].map(label => <th key={label} scope="col" className="pb-3 pl-2 text-right font-normal">{label}</th>)}
          </tr></thead>
          <tbody>{metrics.map(([name, actual, expected]) => <tr key={name} className="border-t border-rule">
            <th scope="row" className="py-3 pr-1 font-normal">{name}</th>
            <td className="num pl-2 text-right text-xs font-medium whitespace-nowrap sm:text-sm">{actual}</td>
            <td className="num pl-2 text-right text-xs whitespace-nowrap text-soft sm:text-sm">{expected}</td>
          </tr>)}</tbody>
        </table>}
        {!comparison && rows.length < 10 && <p className="text-sm text-soft">Accuracy comparisons need at least 10 usable games.</p>}
        {summary && <p className="mt-2 text-sm text-soft">A critical position has one clear best move. The model estimates how often players of similar strength would find it.</p>}
        {hard && <p className="mt-2 text-sm text-soft">Precision counts moves that lost less than two percentage points of winning chances.</p>}
      </div>
    </div>
    <div className="border-t border-rule bg-paper px-5 py-4 text-sm sm:px-7">
      <p>{rank && 'The rank is experimental. '}These games alone cannot tell us whether a player used outside help.</p>
      {!rank && <p className="mt-1 text-soft">{matchedCount == null ? 'The qualifying games could not be loaded for a rank.' :
        matchedCount < STUDY_GAMES ? 'A performance rank needs ' + STUDY_GAMES + ' qualifying games. Found ' + matchedCount + '.' :
        scale && p ? <>There aren’t enough comparable results to rank this run in the {ratingBand(p.band)} band. <a className="underline" href="#players">View player study</a></> :
        'A performance rank needs a complete critical move comparison.'}</p>}
      {p && scale && !rank && <details className="mt-2 text-soft">
        <summary className="cursor-pointer font-semibold">What’s needed for a rank?</summary>
        <p className="mt-1">The {scale.source} study has {scale.fit} of {MIN_FIT} comparison players and {scale.test} of {MIN_TEST} test players after exclusions. Each measure also needs some variation.</p>
      </details>}
    </div>
    {p && scale?.rank && <Breakdown p={p} scale={scale} />}
  </Sheet>;
}

function Breakdown({ p, scale }: { p: NonNullable<ReturnType<typeof performance>>; scale: Scale }) {
  const result = scale.compare(p);
  const { total, components } = scale.breakdown(p);
  const critical = components.find(c => c.key === 'critical')!;
  const below = scale.fit - result.above - result.tied;
  const band = ratingBand(p.band);
  return <details className="border-t border-rule px-5 py-4 sm:px-7">
      <summary className="cursor-pointer font-semibold">How the performance rank was calculated · Percentile {result.score.toFixed(1)}</summary>
      <p className="mt-1 text-sm text-soft">Each measure is compared with the same {scale.fit} players. Adjusted Z shows how many standard deviations the player is above or below their average. Multiply that number by the weight to get the contribution.</p>
      <div className="mt-4 hidden grid-cols-[1.65fr_repeat(5,1fr)] gap-2 text-right md:grid label">
        {['Measure', 'Player', 'Peer mean', 'Adjusted Z', 'Weight', 'Contribution'].map(h =>
          <span key={h} className="first:text-left">{h}</span>)}
      </div>
      {components.map(c => <div key={c.key} className="mt-2 grid grid-cols-3 gap-3 border-t border-rule pt-3 pb-1 md:grid-cols-[1.65fr_repeat(5,1fr)] md:items-center md:gap-2">
        <div className="col-span-3 md:col-span-1">
          <p className="font-semibold">{measures[c.key]}</p>
          <p className="text-xs text-soft">Percentile {c.percentile.toFixed(1)}</p>
        </div>
        {[['Player', measure(c.key, c.value)], ['Peer mean', measure(c.key, c.mean)],
          ['Adjusted Z', signed(c.adjusted)], ['Weight', fmtPct(c.weight)], ['Contribution', signed(c.contribution, 3)]].map(([label,value]) =>
          <div key={label} className={label === 'Contribution' ? 'col-span-2 text-right md:col-span-1' : 'min-w-0 md:text-right'}>
            <p className="label mb-1 md:hidden">{label}</p>
            <p className={'num text-sm ' + (label === 'Contribution' ? 'font-medium text-ink' : 'text-soft')}>{value}</p>
          </div>)}
      </div>)}
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-t border-ink pt-3">
        <span className="font-semibold">Weighted total</span>
        <span className="num text-xl">{signed(total, 3)}</span>
      </div>
      <p className="mt-2 text-sm">Ranking the total gives {result.tied ? '(' + below + ' + ½ × ' + result.tied + ')' : below} ÷ {scale.fit} × 100 = <strong>{result.score.toFixed(1)}</strong>.
        {' '}Ties count half. Totals use unrounded values.</p>
      <div className="mt-5 border-l-4 border-felt bg-paper px-4 py-3 text-sm">
        <p className="font-semibold">Critical moves · {p.hits} of {p.n} found, {p.expected.toFixed(1)} expected</p>
        <p className="mt-1">The bundled model gives a Critical Z of {signed(p.critical)}. In the {scale.source} study for {band}, the mean was {signed(critical.mean)} and the standard deviation was {critical.sd.toFixed(2)}.</p>
        <p className="num mt-2">({signed(p.critical)} {critical.mean < 0 ? '+' : '−'} {Math.abs(critical.mean).toFixed(2)}) ÷ {critical.sd.toFixed(2)} ≈ {signed(critical.adjusted)} adjusted Z</p>
      </div>
      <details className="mt-4 text-sm text-soft">
        <summary className="cursor-pointer font-semibold text-ink">Inputs and calibration checks</summary>
        <p className="mt-2">Move quality averages rating-adjusted accuracy, precision when available, and inverted error rate and centipawn loss. Games above average counts how often move quality exceeded the peer average ({Math.round(p.consistency * STUDY_GAMES)} of {STUDY_GAMES}). Variation in accuracy and time spent have no weight.</p>
        <p className="mt-2">For each measure we subtract the calibration mean and divide by its standard deviation, then multiply by its weight. Calculations use unrounded values. Standard deviations were {components.map(c => measures[c.key].toLowerCase() + ' ' + (c.key === 'consistency' ? fmtPct(c.sd, 1) : c.sd.toFixed(3))).join(', ')}.</p>
        <p className="mt-2">Among {scale.test} held-out players, {scale.topDecile} reached {ELEVATED} or higher. The mean rank was {scale.testMean.toFixed(1)}. Each calibration player moves the rank by {(100 / scale.fit).toFixed(1)} points. Small groups give coarse ranks.</p>
      </details>
  </details>;
}
