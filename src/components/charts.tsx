import { BAND_CENTERS, MIN_BAND_N, bandLabel, type Baseline, type Dist } from '../lib/baseline';
import { TIER_NAMES } from '../lib/difficulty';
import type { Row } from '../lib/features';
import { clamp } from '../lib/stats';
import { cn } from '../utils/cn';

const resultWord = (res: number) => (res === 1 ? 'won' : res === 0 ? 'lost' : 'drew');

function Dot({ res, className }: { res: number; className?: string }) {
  return (
    <span
      className={cn('block size-2 rounded-full border border-ink sm:size-2.5', res === 1 ? 'bg-ink' : res === 0 ? 'bg-sheet' : 'bg-rule-strong', className)}
      aria-hidden
    />
  );
}

/** Accuracy of every game in the sample, against the band where rating peers usually land. */
export function GameStrip({ rows, peer }: { rows: Row[]; peer: Dist | null }) {
  const lo = 55;
  const hi = 102; // a little headroom so a 100% game is not clipped
  const y = (v: number) => ((clamp(v, lo, hi) - lo) / (hi - lo)) * 100;
  const ticks = [60, 70, 80, 90, 100];
  return (
    <figure className="min-w-0">
      <div className="flex">
        <div className="relative h-52 w-8 shrink-0" aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="num absolute right-1.5 translate-y-1/2 text-[0.6875rem] text-soft" style={{ bottom: `${y(t)}%` }}>
              {t}
            </span>
          ))}
        </div>
        <div className="relative h-52 min-w-0 flex-1 border-b border-l border-rule-strong">
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 border-t border-rule/70" style={{ bottom: `${y(t)}%` }} aria-hidden />
          ))}
          {peer && (
            <>
              <div className="absolute inset-x-0 bg-felt/25" style={{ bottom: `${y(peer.p10)}%`, height: `${y(peer.p90) - y(peer.p10)}%` }} aria-hidden />
              <div className="absolute inset-x-0 border-t border-dashed border-felt" style={{ bottom: `${y(peer.p50)}%` }} aria-hidden />
            </>
          )}
          {rows.map((r, i) => (
            <a
              key={r.g}
              href={`https://lichess.org/${r.g}${r.color === 'black' ? '/black' : ''}`}
              target="_blank"
              rel="noreferrer noopener"
              title={`${r.acc.toFixed(1)}% accuracy · ${resultWord(r.res)} vs ${r.opp ?? 'opponent'}${r.oppR ? ` (${r.oppR})` : ''}`}
              aria-label={`Game ${i + 1}: ${r.acc.toFixed(1)} percent accuracy, ${resultWord(r.res)} against ${r.opp ?? 'opponent'}. Opens on Lichess.`}
              className="absolute flex size-5 -translate-x-1/2 translate-y-1/2 items-center justify-center rounded-full hover:z-10 hover:scale-150 focus-visible:z-10"
              style={{ left: `${((i + 0.5) / rows.length) * 100}%`, bottom: `${y(r.acc)}%` }}
            >
              <Dot res={r.res} />
            </a>
          ))}
        </div>
      </div>
      <figcaption className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 pl-8 text-[0.8125rem] text-soft">
        <span>Oldest game on the left, newest on the right.</span>
        <span className="inline-flex items-center gap-1.5">
          <Dot res={1} /> win
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Dot res={0.5} /> draw
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Dot res={0} /> loss
        </span>
        {peer && <>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-5 bg-felt/25" aria-hidden /> middle 80% of peer games
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-5 border-t border-dashed border-felt" aria-hidden /> peer median
          </span>
        </>}
      </figcaption>
    </figure>
  );
}

/** Accuracy by rating band: the middle 80% of games and the median. */
export function BandChart({ base, flaggedMedian }: { base: Baseline; flaggedMedian?: (number | null)[] }) {
  const lo = 70;
  const hi = 100;
  const y = (v: number) => ((clamp(v, lo, hi) - lo) / (hi - lo)) * 100;
  const ticks = [70, 80, 90, 100];
  return (
    <figure className="min-w-0">
      <div className="flex">
        <div className="relative h-48 w-8 shrink-0" aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="num absolute right-1.5 translate-y-1/2 text-[0.6875rem] text-soft" style={{ bottom: `${y(t)}%` }}>
              {t}
            </span>
          ))}
        </div>
        <div className="relative grid h-48 min-w-0 flex-1 grid-cols-9 border-b border-l border-rule-strong">
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 border-t border-rule/70" style={{ bottom: `${y(t)}%` }} aria-hidden />
          ))}
          {base.bands.map((b, i) => {
            const d = b.acc;
            const fm = flaggedMedian?.[i];
            return (
              <div key={i} className="relative" title={d.n >= MIN_BAND_N ? `${bandLabel(i)}: median ${d.p50.toFixed(1)}%, middle 80% of games ${d.p10.toFixed(1)}–${d.p90.toFixed(1)}% (${d.n} player-games)` : `${bandLabel(i)}: too few games`}>
                {d.n >= MIN_BAND_N && (
                  <>
                    <div className="absolute inset-x-[22%] bg-felt/35" style={{ bottom: `${y(d.p10)}%`, height: `${y(d.p90) - y(d.p10)}%` }} />
                    <div className="absolute inset-x-[12%] border-t-2 border-ink" style={{ bottom: `${y(d.p50)}%` }} />
                  </>
                )}
                {fm != null && <div className="absolute left-1/2 size-2.5 -translate-x-1/2 translate-y-1/2 rotate-45 bg-flag" style={{ bottom: `${y(fm)}%` }} />}
              </div>
            );
          })}
        </div>
      </div>
      <div className="ml-8 grid grid-cols-9" aria-hidden>
        {BAND_CENTERS.map((c, i) => (
          <span key={c} className="num pt-1 text-center text-[0.625rem] text-soft sm:text-[0.6875rem]">
            {i === 0 ? '<1000' : i === BAND_CENTERS.length - 1 ? '2400+' : c}
          </span>
        ))}
      </div>
      <figcaption className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 pl-8 text-[0.8125rem] text-soft">
        <span>Accuracy (%) by blitz rating.</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-4 border-t-2 border-ink" aria-hidden /> median game
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 bg-felt/35" aria-hidden /> middle 80% of games
        </span>
        {flaggedMedian?.some((x) => x != null) && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 rotate-45 bg-flag" aria-hidden /> median game of accounts Lichess marked
          </span>
        )}
      </figcaption>
    </figure>
  );
}

export function TierBars({ tiers }: { tiers: { n: number; rate: number; peer: number }[] }) {
  const pct = (v: number) => (isFinite(v) ? `${(v * 100).toFixed(0)}%` : 'n/a');
  return (
    <figure className="min-w-0">
      <div className="grid grid-cols-3 gap-3 sm:gap-5">
        {tiers.map((t, i) => (
          <div key={i} className="min-w-0">
            <div
              className="relative flex h-36 items-end justify-center gap-1.5 border-b border-rule-strong"
              role="img"
              aria-label={`${TIER_NAMES[i]} positions: this account preserved the evaluation ${pct(t.rate)}, rating peers ${pct(t.peer)}`}
            >
              <div className="w-8 bg-felt/55 sm:w-10" style={{ height: `${clamp(t.peer, 0, 1) * 100}%` }} />
              <div className="w-8 bg-ink sm:w-10" style={{ height: `${clamp(t.n ? t.rate : 0, 0, 1) * 100}%` }} />
            </div>
            <p className="num mt-1.5 text-center text-[0.8125rem]">
              <span className="text-soft">{pct(t.peer)}</span> <span aria-hidden>→</span> <span className="font-medium">{pct(t.rate)}</span>
            </p>
            <p className="text-center text-[0.875rem] font-semibold">{TIER_NAMES[i]}</p>
            <p className="num text-center text-[0.75rem] text-soft">{t.n.toLocaleString('en-US')} moves</p>
          </div>
        ))}
      </div>
      <figcaption className="mt-2.5 text-[0.8125rem] text-soft">
        Moves costing less than 2 percentage points of winning chances.{' '}
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-block h-3 w-3 bg-felt/55" aria-hidden /> rating peers in this tier
        </span>{' '}
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-block h-3 w-3 bg-ink" aria-hidden /> this account
        </span>
      </figcaption>
    </figure>
  );
}
