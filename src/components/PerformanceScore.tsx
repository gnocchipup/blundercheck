import { createContext, useContext } from 'react';
import { calibrate, MIN_FIT, MIN_TEST, performance, ratingBand, STUDY_GAMES, weights, type Member } from '../lib/performance';
import type { Row } from '../lib/features';
import type { summarize } from '../lib/criticalPeers';
import { fmtPct, Stat } from './ui';

export const StudyMembers = createContext<Member[]>([]);

export function PerformanceScore({ rows, summary }: { rows: Row[]; summary: ReturnType<typeof summarize> }) {
  const members = useContext(StudyMembers);
  const p = performance(rows, summary);
  if (!p) return null;
  const scale = calibrate(members, p.band, p.id);
  return (
    <div className="my-5 border-l-4 border-felt pl-4 sm:pl-6">
      <p className="label">Performance anomaly score · experimental · {ratingBand(p.band)}</p>
      {scale.rank ? <>
        <p className="num mt-1 text-4xl">{scale.rank(p).toFixed(1)} <span className="text-lg">/ 100</span></p>
        <p className="mt-2 text-sm">Percentile of the combined performance among {scale.fit} other local study players.
          Another {scale.test} were held out. Ranks are coarse and can change as the study grows. This score cannot establish assistance.</p>
      </> : <p className="mt-2 text-sm">Percentile pending. The <a className="underline" href="#players">player study</a> needs
        at least {MIN_FIT} calibration players and {MIN_TEST} held out in this band, excluding this account, with variation in all three measures.
        Currently {scale.fit} and {scale.test}.</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Stat label={'Critical choices · ' + fmtPct(weights.critical)} value={p.critical.toFixed(2) + ' Z'} sub={p.hits + ' top moves vs ' + p.expected.toFixed(1) + ' expected'} />
        <Stat label={'Move quality · ' + fmtPct(weights.quality)} value={p.quality.toFixed(2)} sub="Mean rating-adjusted accuracy, precision, errors and loss" />
        <Stat label={'Consistency · ' + fmtPct(weights.consistency)} value={Math.round(p.consistency * STUDY_GAMES) + ' / ' + STUDY_GAMES} sub="Games above peer-average quality" />
      </div>
    </div>
  );
}
