import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { calibrate, ELEVATED, HIGH, MIN_FIT, MIN_TEST, performance, ratingBand, STUDY_GAMES, studyGames, studyRequest, weights, type Member } from '../lib/performance';
import type { Row } from '../lib/features';
import { MIN_CRITICAL, MIN_GAMES, summaryForGames, type Decision, type summarize } from '../lib/criticalPeers';
import { isAbort, lichess } from '../lib/lichess';
import { reviewStudyGames } from '../lib/playerStudy';
import { Button, fmtPct, Stat } from './ui';

export const StudyMembers = createContext<Member[]>([]);

type ScoreInput = { rows: Row[]; summary: ReturnType<typeof summarize> };

export function ScorePanel({ rows, decisions, player }: {
  rows: Row[]; decisions: Decision[]; player: string;
}) {
  const [extra, setExtra] = useState<ScoreInput | null>(null);
  const [status, setStatus] = useState('');
  const [running, setRunning] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function score() {
    const ctl = new AbortController();
    controller.current = ctl;
    setRunning(true);
    setStatus('Looking for qualifying games…');
    try {
      const selected = studyGames(await lichess.games(player, studyRequest, ctl.signal), player);
      ctl.signal.throwIfAborted();
      if (selected.length < STUDY_GAMES) {
        setStatus('Only ' + selected.length + ' of ' + STUDY_GAMES + ' qualifying games available. No score assigned.');
        return;
      }
      const result = await reviewStudyGames(selected, ctl.signal, (done, total) => {
        setStatus(done + ' / ' + total + ' positions reviewed');
      });
      if (!result) throw Error('The engine could not finish every position. Try again to reuse cached searches.');
      setExtra({ rows: selected.map(s => s.row), summary: result.summary });
    } catch (error) {
      setStatus(isAbort(error) ? 'Scoring stopped. Your original review is unchanged.'
        : error instanceof Error ? error.message : 'Could not complete the matched review.');
    } finally {
      setRunning(false);
    }
  }

  if (extra) return <PerformanceScore {...extra} />;
  if (rows.length === STUDY_GAMES) {
    return <PerformanceScore rows={rows} summary={summaryForGames(decisions, rows.map(r => r.g))} />;
  }
  return <div className="my-5 space-y-2">
    <p className="label">Suspicion level · unscored</p>
    <p className="text-sm">This check includes {rows.length} qualifying games. The local player study compares {STUDY_GAMES} games per account using Lichess analysis.</p>
    <p className="text-sm text-soft">Fetch the latest analysed games and review the matching set separately. Your results above stay in place.</p>
    <Button variant="ghost" onClick={running ? () => controller.current?.abort() : () => void score()}>
      {running ? 'Stop scoring' : 'Score 30 matched games'}
    </Button>
    <p className="text-sm" role="status">{status}</p>
  </div>;
}

export function PerformanceScore({ rows, summary }: ScoreInput) {
  const members = useContext(StudyMembers);
  const p = performance(rows, summary);
  if (!p) return <p className="mt-4 text-sm">Suspicion level unavailable. The {STUDY_GAMES} matched games need at least {MIN_CRITICAL} supported critical moves across {MIN_GAMES} games.</p>;
  const scale = calibrate(members, p.band, p.id);
  const result = scale.rank && scale.compare(p);
  return (
    <div className="my-6 border-l-4 border-felt pl-4 sm:pl-6">
      <p className="label">Local player study · {ratingBand(p.band)} · {STUDY_GAMES} matched games</p>
      {scale.rank && result ? <>
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-display text-2xl">Suspicion level · <strong className={result.score >= ELEVATED ? 'text-warn' : 'text-ink'}>{result.level}</strong></h3>
          <p className="num text-3xl">{result.score.toFixed(1)} <span className="text-lg">/ 100</span></p>
        </div>
        <div className="relative my-3 flex h-2 bg-rule" aria-hidden>
          <span className="bg-felt" style={{ width: ELEVATED + '%' }} />
          <span className="bg-warn" style={{ width: (HIGH - ELEVATED) + '%' }} />
          <span className="grow bg-flag" />
          <span className="absolute -top-1 h-4 w-1 -translate-x-1/2 bg-ink ring-1 ring-sheet" style={{ left: result.score + '%' }} />
        </div>
        <p className="text-sm">Low below {ELEVATED} · Elevated from {ELEVATED} · High from {HIGH}</p>
        <p className="mt-2 text-sm">This experimental score ranks combined performance. Of {scale.fit} calibration players, {result.above} scored higher and {result.tied} tied.
          Among {scale.test} held-out players, {scale.topDecile} reached {ELEVATED} or higher.</p>
        <p className="mt-1 text-sm text-soft">This percentile measures how unusual the run was. Small groups give coarse ranks. The level cannot establish assistance or estimate its probability.</p>
      </> : <p className="mt-2 text-sm">Suspicion level pending. The <a className="underline" href="#players">player study</a> needs
        at least {MIN_FIT} calibration players and {MIN_TEST} held out in this band, excluding this account, with variation in all three measures.
        Currently {scale.fit} and {scale.test}.</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Stat label={'Critical choices · ' + fmtPct(weights.critical)} value={p.critical.toFixed(2) + ' Z'} sub={p.hits + ' top moves vs ' + p.expected.toFixed(1) + ' expected'} />
        <Stat label={'Move quality · ' + fmtPct(weights.quality)} value={p.quality.toFixed(2)} sub="Rating-adjusted accuracy, precision, fewer errors and lower loss" />
        <Stat label={'Consistency · ' + fmtPct(weights.consistency)} value={Math.round(p.consistency * STUDY_GAMES) + ' / ' + STUDY_GAMES} sub="Games above peer-average quality" />
      </div>
    </div>
  );
}
