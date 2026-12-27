import { createContext, useContext } from 'react';
import { calibrate, ELEVATED, HIGH, MIN_FIT, MIN_TEST, performance, ratingBand, STUDY_GAMES, weights, type Member } from '../lib/performance';
import type { Row } from '../lib/features';
import { MIN_CRITICAL, MIN_GAMES, type summarize } from '../lib/criticalPeers';
import { fmtPct, Notice, Sheet, Stat } from './ui';

export const StudyMembers = createContext<Member[]>([]);

const signed = (v: number, digits = 2) => {
  const value = Math.abs(v).toFixed(digits);
  return Number(value) === 0 ? value : (v > 0 ? '+' : '−') + value;
};
export const measures = {
  critical: 'Critical choices',
  quality: 'Move quality',
  consistency: 'Consistency',
};
export const measure = (key: keyof typeof weights, v: number) => key === 'consistency' ? fmtPct(v, 1) : signed(v);

export function PerformanceScore({ rows, summary }: { rows: Row[]; summary: ReturnType<typeof summarize> }) {
  const members = useContext(StudyMembers);
  if (rows.length !== STUDY_GAMES) return <Notice title="Suspicion level unavailable">
    Found {rows.length} qualifying games in this account’s latest Lichess analyses. A matched score requires {STUDY_GAMES}.
  </Notice>;
  const p = performance(rows, summary);
  if (!p) return <Notice title="Suspicion level unavailable">The {STUDY_GAMES} matched games need a complete review with at least {MIN_CRITICAL} supported critical moves across {MIN_GAMES} games.</Notice>;
  const scale = calibrate(members, p.band, p.id);
  const band = ratingBand(p.band);
  if (!scale.rank) return <Sheet className="p-5 sm:p-7">
    <Notice title={'Suspicion level pending · ' + band}>
      The <a className="underline" href="#players">player study</a> has {scale.fit} of {MIN_FIT} calibration players and {scale.test} of {MIN_TEST} held out, excluding this account.
      Each measure needs some variation before it can be ranked.
    </Notice>
    <div className="mt-5 grid gap-4 sm:grid-cols-3">
      <Stat label="Critical Z" value={signed(p.critical)} sub={p.hits + ' top moves vs ' + p.expected.toFixed(1) + ' expected'} />
      <Stat label="Move quality" value={signed(p.quality)} sub="Average rating-adjusted quality" />
      <Stat label="Consistency" value={fmtPct(p.consistency, 1)} sub="Games above peer-average quality" />
    </div>
  </Sheet>;

  const result = scale.compare(p);
  const { total, components } = scale.breakdown(p);
  const critical = components.find(c => c.key === 'critical')!;
  const below = scale.fit - result.above - result.tied;
  return <Sheet className="border-ink">
    <div className="grid items-center gap-5 p-5 sm:p-7 md:grid-cols-[2fr_3fr]">
      <div>
        <p className="label">Suspicion level · experimental</p>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-4">
          <p className="num text-5xl font-medium tracking-tight">{result.score.toFixed(1)}<span className="text-xl text-soft"> / 100</span></p>
          <h2 className={'font-display text-3xl ' + (result.score >= ELEVATED ? 'text-warn' : '')}>{result.level}</h2>
        </div>
        <div className="relative my-3 flex h-2 bg-rule" aria-hidden>
          <span className="bg-felt" style={{ width: ELEVATED + '%' }} />
          <span className="bg-warn" style={{ width: (HIGH - ELEVATED) + '%' }} />
          <span className="grow bg-flag" />
          <span className="absolute -top-1 h-4 w-1 -translate-x-1/2 bg-ink ring-1 ring-sheet" style={{ left: result.score + '%' }} />
        </div>
        <p className="text-xs text-soft">Low below {ELEVATED} · Elevated from {ELEVATED} · High from {HIGH}</p>
      </div>
      <div className="md:border-l md:border-rule md:pl-7">
        <p className="label">Local player study · {band} · {STUDY_GAMES} matched games</p>
        <p className="mt-2 text-lg">This run ranked above <strong>{below} of {scale.fit}</strong> calibration players{result.tied ? ' and tied with ' + result.tied : ''}.</p>
        <p className="mt-1 text-sm text-soft">The score measures how unusual the performance was. It cannot estimate the probability of assistance.</p>
      </div>
    </div>
    <div className="border-t border-rule p-5 sm:p-7">
      <h3 className="font-display text-2xl">How the score adds up</h3>
        <p className="mt-1 text-sm text-soft">Each measure is compared with the same {scale.fit} players. Multiply its adjusted Z by its weight to get its contribution.</p>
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
        <p className="mt-1">The bundled model gives a Critical Z of {signed(p.critical)}. In your {band} study the mean was {signed(critical.mean)} and the standard deviation was {critical.sd.toFixed(2)}.</p>
        <p className="num mt-2">({signed(p.critical)} {critical.mean < 0 ? '+' : '−'} {Math.abs(critical.mean).toFixed(2)}) ÷ {critical.sd.toFixed(2)} ≈ {signed(critical.adjusted)} adjusted Z</p>
      </div>
      <details className="mt-4 text-sm text-soft">
        <summary className="cursor-pointer font-semibold text-ink">Inputs and calibration checks</summary>
        <p className="mt-2">Move quality averages rating-adjusted accuracy, precision when available, and inverted error rate and centipawn loss. Consistency counts games above average quality ({Math.round(p.consistency * STUDY_GAMES)} of {STUDY_GAMES}). Timing has no weight.</p>
        <p className="mt-2">For each measure we subtract the calibration mean and divide by its standard deviation, then multiply by its weight. Calculations use unrounded values. Standard deviations were {components.map(c => measures[c.key].toLowerCase() + ' ' + (c.key === 'consistency' ? fmtPct(c.sd, 1) : c.sd.toFixed(3))).join(', ')}.</p>
        <p className="mt-2">Among {scale.test} held-out players, {scale.topDecile} reached {ELEVATED} or higher. The mean rank was {scale.testMean.toFixed(1)}. Each calibration player moves the rank by {(100 / scale.fit).toFixed(1)} points. Small groups give coarse ranks.</p>
      </details>
    </div>
  </Sheet>;
}
