import { useEffect, useMemo, useRef, useState } from 'react';
import { BAND_CENTERS, MIN_BAND_N, bandLabel, bandOf, type Baseline } from '../lib/baseline';
import type { Row } from '../lib/features';
import { isAbort, lichess, type NetState } from '../lib/lichess';
import { quantile } from '../lib/stats';
import { runStudy, type StudyProgress } from '../lib/study';
import { BandChart } from './charts';
import { CriticalStudy } from './CriticalStudy';
import { Button, ExtLink, fmtInt, fmtPct, Notice, SectionHead, Segmented, Sheet, Stat, useTick } from './ui';

export interface BuiltinMeta {
  source: string;
  month: string;
  scannedGames: number;
  blitzGames: number;
  evaluatedBlitzGames: number;
  playerGamesTotal: number;
  playerGamesKept: number;
  generatedAt: string;
}

export function StudyView({
  base,
  meta,
  studyRows,
  onStudyRows,
}: {
  base: Baseline;
  meta: BuiltinMeta;
  studyRows: Row[];
  onStudyRows: (rows: Row[]) => boolean;
}) {
  const [perBand, setPerBand] = useState(3);
  const [progress, setProgress] = useState<StudyProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'flag' | 'warn'; text: string } | null>(null);
  const [net, setNet] = useState<NetState>({ phase: 'idle', until: 0, requests: 0, rateLimited: 0 });
  const abort = useRef<AbortController | null>(null);
  const startRequests = useRef(0);
  useEffect(() => lichess.subscribe(setNet), []);
  useEffect(() => () => abort.current?.abort(), []);
  useTick(running, 500);

  const own = useMemo(() => {
    const players = new Set(studyRows.map((r) => r.p));
    const flagged = new Set(studyRows.filter((r) => r.fl).map((r) => r.p));
    return { rows: studyRows.length, players: players.size, flagged: flagged.size };
  }, [studyRows]);

  const flaggedMedian = useMemo(() => {
    return BAND_CENTERS.map((_, i) => {
      const v = studyRows.filter((r) => r.fl && bandOf(r.r) === i).map((r) => r.acc).sort((a, b) => a - b);
      return v.length >= 8 ? quantile(v, 0.5) : null;
    });
  }, [studyRows]);

  async function start() {
    const ctl = new AbortController();
    abort.current = ctl;
    setRunning(true);
    setMessage(null);
    startRequests.current = net.requests;
    lichess.gapMs = 2000;
    let latest = studyRows;
    let lastSave = 0;
    try {
      const rows = await runStudy(
        lichess,
        { perBand, gamesPerPlayer: 25, maxFlagged: 30 },
        studyRows,
        (p) => {
          latest = p.rows;
          setProgress({ ...p });
          // Persist as we go, so a closed tab or a cancelled run loses nothing.
          if (p.rows.length - lastSave >= 150) {
            lastSave = p.rows.length;
            onStudyRows([...p.rows]);
          }
        },
        ctl.signal,
        base.diff,
      );
      const saved = onStudyRows([...rows]);
      setMessage(saved ? { tone: 'ok', text: `Done. ${fmtInt(rows.length - studyRows.length)} player-games added to the baseline on this device.` } : { tone: 'warn', text: 'The run finished, but this browser would not store the result, so it will be gone after a reload.' });
    } catch (e) {
      if (latest.length > studyRows.length) onStudyRows([...latest]);
      if (isAbort(e)) setMessage({ tone: 'warn', text: `Stopped. The ${fmtInt(Math.max(0, latest.length - studyRows.length))} player-games collected so far were kept.` });
      else setMessage({ tone: 'flag', text: (e instanceof Error ? e.message : 'The run failed.') + ' Anything collected before the failure was kept.' });
    } finally {
      lichess.gapMs = 1500;
      setRunning(false);
    }
  }

  const round = (x: number) => Math.round(x);
  const tierGap = base.tierRates ? [Math.min(...base.tierRates.map((r) => (r[0] - r[2]) * 100)), Math.max(...base.tierRates.map((r) => (r[0] - r[2]) * 100))].map(round) : [0, 0];
  const bandGaps = base.tierRates ? [0, 1, 2].map((t) => (base.tierRates![8][t] - base.tierRates![0][t]) * 100) : [0];
  const bandGap = [Math.min(...bandGaps), Math.max(...bandGaps)].map(round);
  const estRequests = Math.round(perBand * BAND_CENTERS.length * 1.5 + 30);
  const secs = Math.max(0, Math.ceil((net.until - Date.now()) / 1000));
  const lowBand = base.bands.find((b) => b.acc.n >= MIN_BAND_N);
  const highBand = [...base.bands].reverse().find((b) => b.acc.n >= MIN_BAND_N);

  return (
    <div className="space-y-10">
      <div>
        <p className="label mb-2">The study</p>
        <h1 className="font-display text-4xl font-medium leading-[1.05] tracking-tight sm:text-5xl">What ordinary blitz looks like</h1>
        <p className="mt-4 max-w-[66ch] text-[1.05rem] text-soft">
          The peer comparison uses rated blitz games that Lichess’ own servers had already analysed, grouped by the rating of the player
          who made the moves.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
        <Stat label="Games scanned" value={fmtInt(meta.scannedGames)} sub={`Start of the ${meta.month} Lichess database dump`} />
        <Stat label="Rated blitz among them" value={fmtInt(meta.blitzGames)} />
        <Stat label="With server evaluations" value={fmtInt(meta.evaluatedBlitzGames)} sub={`${fmtInt(meta.playerGamesTotal)} player-games measured`} />
        <Stat label="Shipped in this page" value={fmtInt(meta.playerGamesKept)} sub={own.rows ? `plus ${fmtInt(own.rows)} from your own runs` : 'Up to 1,000 player-games per rating band'} />
      </div>

      <Sheet className="p-5 sm:p-8">
        <SectionHead title="Accuracy by rating">
          {lowBand && highBand && (
            <>
              The headline finding: accuracy barely climbs with rating, from {lowBand.acc.mean.toFixed(0)}% on average at the bottom to {highBand.acc.mean.toFixed(0)}% at the top, while single
              games swing far more than that. One brilliant game says almost nothing about a player.
            </>
          )}
        </SectionHead>
        <BandChart base={base} flaggedMedian={flaggedMedian} />
        <div className="mt-6 overflow-x-auto" tabIndex={0} role="region" aria-label="Baseline by rating band">
          <table className="w-full min-w-[620px] border-collapse text-left text-[0.875rem]">
            <thead>
              <tr className="border-b border-ink">
                {['Rating', 'Player-games', 'Accuracy', 'Usual swing', 'Top 10% above', 'Avg. loss', 'Errors', 'Tempo'].map((h, i) => (
                  <th key={h} scope="col" className={`label py-2 pr-3 font-normal ${i > 0 ? 'text-right' : ''}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="num">
              {base.bands.map((b, i) => (
                <tr key={i} className="border-b border-rule">
                  <th scope="row" className="whitespace-nowrap py-2 pr-3 font-normal">
                    {bandLabel(i)}
                  </th>
                  <td className="py-2 pr-3 text-right">{fmtInt(b.acc.n)}</td>
                  {b.acc.n >= MIN_BAND_N ? (
                    <>
                      <td className="py-2 pr-3 text-right">{b.acc.mean.toFixed(1)}%</td>
                      <td className="py-2 pr-3 text-right">±{b.acc.sd.toFixed(1)}</td>
                      <td className="py-2 pr-3 text-right">{b.acc.p90.toFixed(1)}%</td>
                      <td className="py-2 pr-3 text-right">{b.acpl.mean.toFixed(0)} cp</td>
                      <td className="py-2 pr-3 text-right">{fmtPct(b.err.mean, 1)}</td>
                      <td className="py-2 pr-3 text-right">{b.tcv.mean.toFixed(2)}</td>
                    </>
                  ) : (
                    <td colSpan={6} className="py-2 pr-3 text-right text-soft">
                      too few games
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-6 grid gap-x-8 gap-y-4 text-[0.925rem] md:grid-cols-3">
          <p>
            <strong className="font-semibold">Games vary more than players do.</strong> Only about {fmtPct(base.icc.acc)} of the spread in accuracy is down to who is playing. The rest is the game: the
            opening, the opponent, the clock. A larger sample helps smooth out this variation.
          </p>
          <p>
            <strong className="font-semibold">Stronger players are less even on the clock.</strong> Tempo variation rises with rating. Good players bang out the obvious and sink time into the critical
            move, so a flat tempo at a high rating stands out.
          </p>
          <p>
            <strong className="font-semibold">Everyone blunders in blitz.</strong> Even in the top band, about one move in {highBand ? Math.round(1 / highBand.err.mean) : 12} gives away a real share of the position. An account that never does is
            rare.
          </p>
        </div>
      </Sheet>

      <CriticalStudy />

      {base.tierRates && base.tierN && base.hardPerGame && (
        <Sheet className="p-5 sm:p-8">
          <SectionHead kicker="Historical reference" title="Precision by estimated difficulty">
            For each rating band, the table shows the share of moves losing under two win-probability points. Seven board features, including legal choices and available checks, define the tiers. Multiple moves may preserve the evaluation.
          </SectionHead>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Precision by rating and difficulty">
            <table className="w-full min-w-[560px] border-collapse text-left text-[0.875rem]">
              <thead>
                <tr className="border-b border-ink">
                  {['Rating', 'Straightforward', 'Middling', 'Difficult', 'Difficult moves per game'].map((h, i) => (
                    <th key={h} scope="col" className={`label py-2 pr-3 font-normal ${i > 0 ? 'text-right' : ''}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="num">
                {base.tierRates.map((row, i) => (
                  <tr key={i} className="border-b border-rule">
                    <th scope="row" className="whitespace-nowrap py-2 pr-3 font-normal">
                      {bandLabel(i)}
                    </th>
                    {row.map((v, t) => (
                      <td key={t} className="py-2 pr-3 text-right">
                        {isFinite(v) ? `${(v * 100).toFixed(1)}%` : 'n/a'}
                      </td>
                    ))}
                    <td className="py-2 pr-3 text-right">{base.hardPerGame ? base.hardPerGame[i].toFixed(1) : 'n/a'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 max-w-[78ch] text-[0.925rem] text-soft">
            The easiest and hardest tiers differ by {tierGap[0]} to {tierGap[1]} percentage points depending on rating. Across tiers, the difference between the top and bottom rating bands is {bandGap[0]} to {bandGap[1]} points.
            The critical-position comparison uses the separate multi-line study above.
          </p>
        </Sheet>
      )}

      <Sheet className="border-ink p-5 sm:p-8">
        <SectionHead kicker="Optional" title="Extend the study from your browser">
          This samples players of every strength from recent blitz arenas, pulls the games Lichess has already analysed for each, then asks Lichess which of the accounts it met have since
          been marked for a Terms of Service violation. Results stay in this browser.
        </SectionHead>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <Segmented
            legend="Seed players per rating band"
            value={perBand}
            onChange={setPerBand}
            disabled={running}
            options={[
              { value: 3, label: '3' },
              { value: 6, label: '6' },
              { value: 10, label: '10' },
            ]}
          />
          {running ? (
            <Button variant="ghost" onClick={() => abort.current?.abort()}>
              Stop and keep what was collected
            </Button>
          ) : (
            <Button onClick={() => void start()}>Start collecting</Button>
          )}
        </div>
        <p className="mt-3 max-w-[70ch] text-[0.875rem] text-soft">
          About {estRequests} requests, one at a time with a 2-second pause after each: roughly {Math.max(2, Math.round((estRequests * 3.2) / 60))} minutes. If Lichess answers “too many
          requests”, the run stops talking for a full minute, as its API rules ask. Keep the tab open.
        </p>

        {running && progress && (
          <div className="mt-5 border-t border-rule pt-4" aria-live="polite">
            <div className="h-2 border border-ink bg-sheet">
              <div className="h-full bg-ink transition-[width] duration-300" style={{ width: `${Math.min(100, (progress.seedsDone / Math.max(1, progress.seedsTarget)) * 100)}%` }} />
            </div>
            <p className="mt-2 font-semibold">{progress.note}</p>
            <p className="num mt-0.5 text-[0.8125rem] text-soft">
              {progress.seedsDone} of {progress.seedsTarget} seed players · {fmtInt(progress.rowsAdded)} player-games added · {net.requests - startRequests.current} requests
              {progress.flaggedFound ? ` · ${progress.flaggedFound} marked accounts found` : ''}
            </p>
            <p className="mt-0.5 text-[0.8125rem] text-soft">
              {net.phase === 'cooldown' ? `Lichess asked us to slow down. Silent for another ${secs} s.` : net.phase === 'pausing' ? 'Pausing between requests.' : net.phase === 'fetching' ? 'Waiting for Lichess…' : ''}
            </p>
          </div>
        )}
        {message && (
          <div className="mt-5">
            <Notice tone={message.tone}>{message.text}</Notice>
          </div>
        )}
        {own.rows > 0 && !running && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4 text-[0.925rem]">
            <p>
              Your runs so far: <span className="num">{fmtInt(own.rows)}</span> player-games from <span className="num">{fmtInt(own.players)}</span> accounts, <span className="num">{own.flagged}</span> of
              them marked by Lichess.
            </p>
            <button
              type="button"
              className="min-h-9 font-semibold underline underline-offset-[3px]"
              onClick={() => {
                if (window.confirm('Remove the games you collected and go back to the built-in baseline?')) {
                  onStudyRows([]);
                  setMessage(null);
                  setProgress(null);
                }
              }}
            >
              Remove my collected games
            </button>
          </div>
        )}
      </Sheet>

      <p className="max-w-[72ch] text-[0.875rem] text-soft">
        Baseline built on {meta.generatedAt} from the <ExtLink href="https://database.lichess.org/">Lichess open database</ExtLink>, which Lichess releases into the public domain. Player names
        were dropped when the baseline was built; the page ships numbers only.
      </p>
    </div>
  );
}
