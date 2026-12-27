import { useEffect, useRef, useState } from 'react';
import { BAND_CENTERS } from '../lib/baseline';
import { bundledBands, bundledPlayers, legacyPlayers } from '../lib/playerReference';
import { isAbort } from '../lib/lichess';
import { calibrate, MIN_FIT, MIN_TEST, ratingBand, STUDY_GAMES } from '../lib/performance';
import { bandTarget, modelExport, playerExport, remaining, runPlayerStudy, savePlayers, studyCounts, type PlayerStudy } from '../lib/playerStudy';
import { Button, fmtInt, Notice, SectionHead, Segmented, Sheet, Stat, useTick } from './ui';

function download(study: PlayerStudy, model = false) {
  const data = model ? modelExport(study) : playerExport(study);
  const blob = new Blob([JSON.stringify(data, null, model ? 0 : 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = (model ? 'blundercheck-inputs-' : 'blundercheck-players-') + data.members.length + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function PlayerStudyView({ study, onChange }: { study: PlayerStudy; onChange: (s: PlayerStudy) => void }) {
  const [target, setTarget] = useState(() => study.focus < 0 ? study.target : bandTarget(study, study.focus));
  const [focus, setFocus] = useState(study.focus);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [timing, setTiming] = useState({ start: 0, count: 0, end: 0 });
  const control = useRef<AbortController | null>(null);
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => () => control.current?.abort(), []);
  useTick(running, 1000);
  const counts = studyCounts(study);
  const reusable = study.members.filter(m => m.inputsV2?.length === m.n).length;
  const left = remaining({ ...study, target, focus });
  const total = target * (focus === -1 ? counts.length : 1);
  const added = study.members.length - timing.count;
  const elapsed = ((timing.end || Date.now()) - timing.start) / 1000;
  const seconds = added && timing.start ? elapsed / added : 0;
  const minutes = Math.ceil(seconds * left / 60);
  const estimate = minutes >= 120 ? (minutes / 60).toFixed(1) + ' hours' : minutes + ' min';
  const started = timing.start || study.tried.length || study.queue.length;
  const single = focus >= 0;
  const minimum = MIN_FIT + MIN_TEST;

  function selectBand(band: number) {
    setFocus(band);
    setTarget(band >= 0 ? bandTarget(study, band) : study.focus === -1 ? study.target : minimum);
    setMessage('');
    setError('');
  }

  async function start() {
    const ctl = new AbortController();
    control.current = ctl;
    setTiming({ start: Date.now(), count: study.members.length, end: 0 });
    setError('');
    setMessage('Starting study…');
    setRunning(true);
    try {
      await runPlayerStudy({ ...study, focus, target }, ctl.signal, s => {
        onChange(s);
        savePlayers(s);
      }, setMessage);
    } catch (e) {
      setMessage('Paused. Resume to retry any unfinished player.');
      if (!isAbort(e)) setError(e instanceof Error ? e.message : 'Could not finish the study.');
    } finally {
      setTiming(t => ({ ...t, end: Date.now() }));
      setRunning(false);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <p className="label mb-2">Player study</p>
        <h1 className="font-display text-4xl font-medium leading-tight sm:text-5xl">How unusual is a run of 30 games?</h1>
        <p className="mt-4 max-w-[72ch] text-soft">The Overview compares each 30-game run with players in the same rating band. It uses your local study when it has enough players. Otherwise it uses the included study where available.</p>
        {bundledBands.length > 0 && <div className="mt-5">
          <h2 className="font-display text-xl">Included with Blundercheck · {bundledPlayers.length} V2 players</h2>
          <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3">{bundledBands.map(band => {
            const scale = calibrate(bundledPlayers, band);
            const fallback = !scale.rank && calibrate(legacyPlayers, band).rank;
            return <Stat key={band} label={ratingBand(band)} value={scale.fit + scale.test + ' players'}
              sub={<>{scale.fit} for comparison<br />{scale.test} for testing<br />{scale.rank ? 'Mean test rank ' + scale.testMean.toFixed(1) : fallback ? 'Original model available' : 'Rank unavailable'}</>} />;
          })}</div>
          {bundledBands.map(band => {
            const v2 = calibrate(bundledPlayers, band);
            const old = calibrate(legacyPlayers, band);
            if (v2.rank || !old.rank) return null;
            const local = calibrate(study.members, band);
            return <p key={band} className="mt-4 max-w-[80ch] text-sm"><strong>{ratingBand(band)}</strong> · {local.rank
              ? 'Your local V2 study is ready for this band, subject to excluding the player being checked.'
              : <>This band uses the original model with its own {old.fit + old.test} players until a V2 study qualifies. Your local V2 study needs {Math.max(0, MIN_FIT - local.fit)} more comparison players and {Math.max(0, MIN_TEST - local.test)} more test players.{' '}
                {!running && <button type="button" className="font-semibold underline" onClick={() => {
                  selectBand(band);
                  if (counts[band] < minimum) setTarget(minimum);
                  controls.current?.focus();
                  controls.current?.scrollIntoView({ block:'center' });
                }}>Set up this band</button>}</>}</p>;
          })}
          <p className="mt-4 max-w-[80ch] text-sm text-soft">We set aside one player in five to test the ranking. Their average percentile should be near 50 over many tests. With so few test players, the average can vary widely.</p>
        </div>}
      </div>
      <Sheet className="border-ink p-5 sm:p-8">
        <SectionHead title="Build a local V2 study" kicker="Optional · this browser only">
          {study.legacyOnly ? <>We carried over players with complete move data. The {study.legacyOnly} older summaries without usable inputs remain in your original study. Only V2 players count toward the target.</> :
            <>Start with one player to estimate the time on this device. Select a rating band to add players just to that band.</>}
        </SectionHead>
        <div ref={controls} tabIndex={-1} className="flex flex-wrap items-end gap-5">
          <label className="label">Rating band
            <select className="num mt-1.5 block min-h-10 border border-rule-strong bg-sheet px-3 text-sm text-ink" value={focus}
              disabled={running} onChange={e => selectBand(Number(e.target.value))}>
              <option value={-1}>All nine bands</option>
              {BAND_CENTERS.map((c,i) => <option key={c} value={i}>{ratingBand(i)}</option>)}
            </select>
          </label>
          {single ? <label className="label">{running ? 'Players remaining' : 'Players to add'}
            <input type="number" min={1} step={1} inputMode="numeric" disabled={running}
              className="num mt-1.5 block min-h-10 w-32 border border-rule-strong bg-sheet px-3 text-sm text-ink"
              value={left || ''} onChange={e => {
                const n = e.currentTarget.valueAsNumber;
                setTarget(n > 0 && Number.isSafeInteger(counts[focus] + n) ? counts[focus] + n : counts[focus]);
                setMessage('');
              }} />
          </label> : <Segmented legend="V2 players per band" value={target} onChange={v => { setTarget(v); setMessage(''); }} disabled={running}
            options={[{ value: 1, label: 'Pilot · 1' }, { value: minimum, label: String(minimum) }, { value: 100, label: '100' }]} />}
          {running ? <Button variant="ghost" onClick={() => control.current?.abort()}>Pause study</Button> :
            <Button disabled={!left} onClick={() => void start()}>{single
              ? left ? 'Add ' + fmtInt(left) + (left === 1 ? ' player' : ' players') : 'Add players'
              : !left ? 'Target reached' : started ? 'Resume study' : 'Start study'}</Button>}
        </div>
        {single && <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span>{ratingBand(focus)} · {counts[focus]} local V2 players{left > 0 && <> → <strong>{fmtInt(target)} total</strong></>}</span>
          {!running && [minimum, 100].filter(goal => goal > counts[focus]).map(goal =>
            <button key={goal} type="button" className="font-semibold underline" onClick={() => {
              setTarget(goal);
              setMessage('');
            }}>Reach {goal} (+{goal - counts[focus]})</button>)}
        </div>}
        <div className="mt-6 flex flex-wrap justify-between gap-2 text-sm">
          <span className="num">{total - left} / {total} players toward target</span>
          <span>{fmtInt(left * STUDY_GAMES)} player-games remaining</span>
        </div>
        <progress aria-label="Study target" value={total - left} max={total} className="mt-1 w-full accent-felt" />
        {message && <p className="mt-2 text-sm" role="status">{message}</p>}
        {error && <div className="mt-3"><Notice tone="warn">{error}</Notice></div>}
        <p className="mt-3 max-w-[80ch] text-sm text-soft">Keep this tab open while running. Stockfish can use several CPU cores for hours. This browser saves each completed account and caches recent positions. You can pause, close and resume on this site. Use one study tab at a time.</p>
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <Stat label="V2 players collected" value={fmtInt(study.members.length)} sub={fmtInt(study.tried.length) + (study.tried.length === 1 ? ' account screened' : ' accounts screened')} />
          <Stat label="Player-games" value={fmtInt(study.members.length * STUDY_GAMES)} sub="30 per accepted account" />
          <Stat label="Time per player" value={seconds ? Math.round(seconds) + ' s' : '—'}
            sub={seconds && left ? 'Roughly ' + estimate + ' left at this pace' : 'Based on the current run'} />
        </div>
      </Sheet>
      <Sheet className="p-5 sm:p-8">
        <SectionHead title="Local calibration by rating" kicker="Experimental performance score">
          A band needs at least {MIN_FIT} players for comparison and {MIN_TEST} for testing. A pilot measures how long the study takes.
        </SectionHead>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[550px] text-right text-sm">
            <thead><tr className="label border-b border-ink">{['Rating', 'Players', 'Comparison', 'Testing', 'Mean test rank', 'In top 10%'].map(h =>
              <th key={h} className="py-2 pr-2 font-normal first:text-left">{h}</th>)}</tr></thead>
            <tbody className="num">{counts.map((count, i) => {
              const scale = calibrate(study.members, i);
              return <tr key={i} className={'border-b border-rule ' + (focus === i ? 'bg-paper' : '')}>
                <th scope="row" className="py-2 text-left font-normal">{ratingBand(i)}</th>
                <td className="pr-2">{count}</td><td className="pr-2">{scale.fit}</td><td className="pr-2">{scale.test}</td>
                <td className="pr-2">{scale.rank ? scale.testMean.toFixed(1) : '—'}</td>
                <td className="pr-2">{scale.rank ? scale.topDecile + ' / ' + scale.test : '—'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <p className="mt-4 max-w-[80ch] text-sm text-soft">The last two columns describe the test players. With representative samples, their mean percentile should be near 50 and roughly one in ten should reach 90. Small groups can vary a lot. These checks cannot validate detection of assistance.</p>
        <p className="mt-3 max-w-[80ch] text-sm text-soft">We draw players from blitz arenas and their opponents, screening public account status and requiring 30 analysed games. This favours active players with frequent analysis. The same game may appear for both sides.</p>
        <div className="mt-5 flex flex-wrap items-center gap-4 text-sm">
          <Button variant="ghost" disabled={!study.members.length} onClick={() => download(study)}>Export anonymous results</Button>
          <span className="text-soft">Includes all local V2 bands. The built-in study is excluded.</span>
          <a href="#check" className="underline">Check a player</a>
          <a href="#method" className="underline">How scoring works</a>
        </div>
        <details className="mt-5 text-sm">
          <summary className="cursor-pointer font-semibold">Reusing a study with a new model</summary>
          <p className="mt-3 max-w-[76ch]">V2 uses saved position and search data. Keep a copy of the inputs to test future model weights without running Stockfish again.</p>
          <p className="my-3 max-w-[76ch] text-soft">{reusable} of {study.members.length} local V2 players have this data. The separate file includes ratings, position features and top-choice results grouped by player and game. It omits names, game IDs and moves.</p>
          <Button variant="ghost" disabled={!reusable} onClick={() => download(study, true)}>Export model inputs</Button>
        </details>
      </Sheet>
    </div>
  );
}
