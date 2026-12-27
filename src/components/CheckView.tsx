import { useContext, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { measure, measures, PerformanceScore, StudyMembers } from './PerformanceScore';
import { performance, qualityBaseline, ratingBand, STUDY_GAMES, weights } from '../lib/performance';
import { playerScale } from '../lib/playerReference';
import type { summarize } from '../lib/criticalPeers';
import { CriticalPanel } from './CriticalPanel';
import { peer, comparePlayer, type Baseline, type Comparison, type SignalKey } from '../lib/baseline';
import { runCheck, type CheckProgress, type CheckResult, type Stage } from '../lib/check';
import { isAbort, lichess, type NetState } from '../lib/lichess';
import { cn } from '../utils/cn';
import { GameStrip, TierBars } from './charts';
import { Button, ExtLink, fmtInt, fmtPct, Notice, Segmented, Sheet, Stat, useTick, ZRuler } from './ui';

const RECENT_KEY = 'fairplay.recent.v2';
interface Recent {
  name: string;
  n: number;
  at: number;
}

const SIGNALS: Record<SignalKey, { name: string; what: string; fmt: (v: number) => string }> = {
  acc: { name: 'Move accuracy', what: 'Average accuracy after the opening.', fmt: v => v.toFixed(1) + '%' },
  prec: { name: 'Precision', what: 'Moves losing under 2 win-probability points in undecided positions.', fmt: v => fmtPct(v, 1) },
  hard: { name: 'Difficult positions', what: 'The same loss threshold in the hardest tier of the historical model.', fmt: v => fmtPct(v, 1) },
  err: { name: 'Error rate', what: 'Moves costing at least 10 win-probability points.', fmt: v => fmtPct(v, 1) },
  acpl: { name: 'Average centipawn loss', what: 'Average loss per move after the opening. Lower is better.', fmt: v => v.toFixed(1) + ' cp' },
  cons: { name: 'Variation across games', what: 'Spread of game accuracy, including both strong and weak games.', fmt: v => '±' + v.toFixed(1) + ' pts' },
  time: { name: 'Tempo variation', what: 'Standard deviation of move times divided by their mean.', fmt: v => v.toFixed(2) },
};

const zText = (z: number) => (z >= 6 ? '+6 SD or more' : z <= -3 ? '−3 SD or less' : `${z >= 0 ? '+' : '−'}${Math.abs(z).toFixed(1)} SD`);

function Indicator({ name, what, values, z, source }: {
  name: string; what: string; values: string; z: number | null; source: string;
}) {
  return <li className="grid gap-x-6 gap-y-2 py-4 md:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] md:items-center">
    <div>
      <p className="font-semibold">{name}</p>
      <p className="text-[0.9rem] text-soft">{what}</p>
      {values && <p className="num mt-1 text-sm">{values}</p>}
    </div>
    <div className="min-w-0">
      <ZRuler z={z} />
      <p className="num flex justify-between gap-3 text-[0.8125rem]">
        <span className="text-soft">{z == null ? 'Not enough data' : source}</span>
        <span>{z == null ? '' : zText(z)}</span>
      </p>
    </div>
  </li>;
}

const qualityKeys: SignalKey[] = ['acc', 'prec', 'err', 'acpl'];

function GameIndicators({ comparison, quality }: { comparison: Comparison; quality: boolean }) {
  return <ul className="mt-3 divide-y divide-rule border-y border-rule">
    {comparison.signals.filter(s => qualityKeys.includes(s.key) === quality).map(s => {
      const meta = SIGNALS[s.key];
      const values = s.value == null || s.peer == null ? '' : meta.fmt(s.value) + ' vs ' + meta.fmt(s.peer) + ' for peers';
      return <Indicator key={s.key} name={meta.name} what={meta.what} values={values} z={s.z}
        source={quality ? 'Bundled game reference' : 'General reference'} />;
    })}
  </ul>;
}

export function ScoreIndicators({ rows, summary, matched }: {
  rows: CheckResult['rows']; summary: ReturnType<typeof summarize>; matched: boolean;
}) {
  const members = useContext(StudyMembers);
  const inputs = useMemo(() => comparePlayer(qualityBaseline(), rows), [rows]);
  const p = matched ? performance(rows, summary) : null;
  const scale = p && playerScale(members, p);
  const components = p && scale?.rank ? scale.breakdown(p).components : [];
  const descriptions = {
    critical: p ? p.hits + ' of ' + p.n + ' top moves found against ' + p.expected.toFixed(1) + ' expected. Values below are Critical Z.' : '',
    quality: 'Average rating-adjusted quality across the four measures below.',
    consistency: p ? Math.round(p.consistency * rows.length) + ' of ' + rows.length + ' games above peer-average move quality.' : '',
  };
  return <Sheet className="border-ink p-5 sm:p-7">
    <h2 className="font-display text-2xl font-medium">Performance score components</h2>
    {p && scale?.rank ? <>
      <p className="mt-1 text-sm text-soft">The markers show the adjusted Z values from the Overview against {scale.fit} {scale.source} study players rated {ratingBand(p.band)}. Right of centre means above average. The grey band spans ±2 SD.</p>
      <ul className="mt-3 divide-y divide-rule border-y border-rule">
        {components.map(c => <Indicator key={c.key} name={measures[c.key] + ' · ' + fmtPct(c.weight)}
          what={descriptions[c.key]} z={c.adjusted} source={'Percentile ' + c.percentile.toFixed(1)}
          values={measure(c.key, c.value) + ' vs ' + measure(c.key, c.mean) + ' for peers'} />)}
      </ul>
    </> : <p className="mt-2 text-sm text-soft">{!matched
      ? 'The recent selection is separate from the score. The charts require 30 qualifying games.'
      : !p ? 'The weighted charts need a complete review of 30 matched games and enough critical decisions.'
        : 'The weighted charts need enough study players. See Overview for details.'}</p>}
    {inputs && <>
      <h3 className="mt-6 font-display text-xl">Move quality inputs</h3>
      <p className="mt-1 text-sm text-soft">These measures share one {fmtPct(weights.quality)} weight. The charts compare the selected games with the bundled game reference. Lower errors and losses move the marker right.</p>
      <GameIndicators comparison={inputs} quality />
    </>}
  </Sheet>;
}

function parseName(raw: string): string {
  let s = raw.trim();
  const m = /lichess\.org\/@\/([^/?#\s]+)/i.exec(s);
  if (m) s = m[1];
  return s.replace(/^@/, '');
}

function useNet(): NetState {
  const [s, set] = useState<NetState>({ phase: 'idle', until: 0, requests: 0, rateLimited: 0 });
  useEffect(() => lichess.subscribe(set), []);
  return s;
}

const STAGES: { key: Stage; label: string }[] = [
  { key: 'profile', label: 'Look up the account' },
  { key: 'games', label: 'Fetch the latest rated blitz games' },
  { key: 'engine', label: 'Evaluate games and identify eligible moves' },
  { key: 'review', label: 'Review critical positions with Stockfish' },
  { key: 'score', label: 'Compare with rating peers and calculate the score' },
];

function ProgressPanel({ name, p, onCancel }: { name: string; p: CheckProgress; onCancel: () => void }) {
  const net = useNet();
  useTick(true, 500);
  const at = STAGES.findIndex((s) => s.key === p.stage);
  const frac = p.positionsTotal ? (p.positionsDone ?? 0) / p.positionsTotal : 0;
  let eta = '';
  if (p.engineStartedAt && frac > 0.04) {
    const left = ((Date.now() - p.engineStartedAt) / frac) * (1 - frac);
    eta = left > 90000 ? `about ${Math.round(left / 60000)} min left` : `about ${Math.max(5, Math.round(left / 5000) * 5)} s left`;
  }
  const secs = Math.max(0, Math.ceil((net.until - Date.now()) / 1000));
  return (
    <Sheet className="rise p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="label">Checking</p>
          <p className="truncate font-display text-2xl font-medium">{name}</p>
        </div>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <ol className="mt-5 space-y-3" aria-live="polite">
        {STAGES.map((s, i) => {
          const state = i < at ? 'done' : i === at ? 'active' : 'todo';
          return (
            <li key={s.key} className="flex gap-3">
              <span
                className={cn('num mt-0.5 flex size-6 shrink-0 items-center justify-center border text-xs', state === 'done' ? 'border-ink bg-ink text-sheet' : state === 'active' ? 'border-ink' : 'border-rule-strong text-soft')}
                aria-hidden
              >
                {state === 'done' ? '✓' : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className={cn(state === 'todo' && 'text-soft', state === 'active' && 'font-semibold')}>
                  {s.label}
                  <span className="sr-only">{state === 'done' ? ' (done)' : state === 'active' ? ' (in progress)' : ''}</span>
                </p>
                {s.key === 'games' && p.fetched != null && (
                  <p className="text-sm text-soft">
                    {p.fetched} games found · {p.withServerEvals} already evaluated by Lichess
                    {p.fromCache ? ` · ${p.fromCache} evaluated here before` : ''}
                  </p>
                )}
                {s.key === 'engine' && state === 'done' && !p.toAnalyse && <p className="text-sm text-soft">Used existing evaluations.</p>}
                {s.key === 'engine' && state === 'active' && (
                  <div className="mt-1.5">
                    <div className="h-2 border border-ink bg-sheet">
                      {p.engines ? <div className="h-full bg-ink transition-[width] duration-300" style={{ width: `${frac * 100}%` }} /> : <div className="working h-full w-full opacity-70" />}
                    </div>
                    <p className="num mt-1.5 text-[0.8125rem] text-soft">
                      {p.engines
                        ? `Stockfish 19 lite × ${p.engines} · game ${Math.min((p.gamesDone ?? 0) + 1, p.toAnalyse ?? 0)} of ${p.toAnalyse} · ${fmtInt(p.positionsDone ?? 0)} / ${fmtInt(p.positionsTotal ?? 0)} positions${eta ? ` · ${eta}` : ''}`
                        : 'Starting Stockfish 19 lite in your browser…'}
                    </p>
                  </div>
                )}
                {s.key === 'review' && p.reviewTotal != null && <div className="mt-1">
                  <div className="h-2 bg-rule" role="progressbar" aria-label="Reviewing positions" aria-valuenow={p.reviewDone} aria-valuemax={p.reviewTotal || 1}>
                    <div className="h-full bg-felt" style={{ width: (p.reviewDone ?? 0) * 100 / (p.reviewTotal || 1) + '%' }} />
                  </div>
                  <p className="num mt-1 text-sm text-soft">{fmtInt(p.reviewDone ?? 0)} / {fmtInt(p.reviewTotal)} positions · 40k nodes</p>
                </div>}
                {state === 'active' && (s.key === 'profile' || s.key === 'games') && (
                  <p className="text-sm text-soft">
                    {net.phase === 'cooldown'
                      ? `Lichess asked us to slow down. Waiting ${secs} s before continuing, as its API rules require.`
                      : net.phase === 'pausing'
                        ? 'Pausing briefly between requests to go easy on Lichess.'
                        : 'Waiting for Lichess…'}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Sheet>
  );
}

export function CheckView({ base, baselineGames }: { base: Baseline; baselineGames: number }) {
  const [input, setInput] = useState('');
  const [max, setMax] = useState(30);
  const [matched, setMatched] = useState(true);
  const [nodes, setNodes] = useState(100000);
  const [formError, setFormError] = useState('');
  const [run, setRun] = useState<{ name: string; progress: CheckProgress } | null>(null);
  const [error, setError] = useState<{ name: string; message: string } | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [recent, setRecent] = useState<Recent[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  });
  const abort = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => abort.current?.abort(), []);


  async function start(raw: string) {
    const name = parseName(raw);
    if (!/^[A-Za-z0-9_-]{2,30}$/.test(name)) {
      setFormError('Enter a Lichess username: 2–30 letters, digits, underscores or hyphens.');
      return;
    }
    setFormError('');
    setInput(name);
    setError(null);
    setResult(null);
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setRun({ name, progress: { stage: 'profile' } });
    try {
      const res = await runCheck(name, { max, nodes, matched }, (progress) => !ctl.signal.aborted && setRun({ name, progress }), ctl.signal, base.diff);
      if (ctl.signal.aborted) return;
      setResult(res);
      setRun(null);
      setRecent((old) => {
        const next = [{ name: res.profile.name, n: res.rows.length, at: res.at }, ...old.filter((r) => r.name.toLowerCase() !== res.profile.name.toLowerCase())].slice(0, 6);
        try {
          localStorage.setItem(RECENT_KEY, JSON.stringify(next));
        } catch {
          /* history is optional */
        }
        return next;
      });
      requestAnimationFrame(() => resultRef.current?.focus({ preventScroll: false }));
    } catch (e) {
      if (isAbort(e) || ctl.signal.aborted) return;
      setRun(null);
      setError({ name, message: e instanceof Error ? e.message : 'Something went wrong. Try again.' });
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void start(input);
  };
  const cancel = () => {
    abort.current?.abort();
    setRun(null);
  };
  const busy = run != null;

  return (
    <div className="space-y-8">
      {!busy && <div className={cn('grid items-center gap-6', !result && 'lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]')}>
        {!result && <div>
          <p className="label mb-2">Lichess · rated blitz</p>
          <h1 className="font-display text-[2.6rem] font-medium leading-[1.02] tracking-tight sm:text-6xl">
            Which moves <em className="font-normal italic">mattered most?</em>
          </h1>
          <p className="mt-4 max-w-[58ch] text-[1.05rem] text-soft">
            See how often a player found the best move when it mattered. Compare up to 30 rated blitz games with players of similar strength.
          </p>
        </div>}
        <details open={!result} className="min-w-0" key={result ? 'again' : 'first'}>
          <summary className={result ? 'cursor-pointer text-sm font-semibold' : 'hidden'}>Run another check</summary>
          <form onSubmit={onSubmit} noValidate className="min-w-0 border border-ink bg-sheet p-4 sm:p-5">
            <label htmlFor="suspect" className="label">
              Lichess username
            </label>
            <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
              <input
                id="suspect"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={busy}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={80}
                placeholder="Name or profile URL"
                aria-invalid={Boolean(formError)}
                aria-describedby={formError ? 'suspect-error' : undefined}
                className="num min-h-11 min-w-0 flex-1 border border-rule-strong bg-paper px-3 text-base placeholder:text-soft/80 focus:border-ink disabled:opacity-60"
              />
              <Button type="submit" disabled={busy || !input.trim()}>
                {busy ? 'Checking…' : 'Run check'}
              </Button>
            </div>
            {formError && (
              <p id="suspect-error" className="mt-2 text-sm text-flag" role="alert">
                {formError}
              </p>
            )}
            <p className="mt-3 text-sm text-soft">Stockfish runs in your browser. You can review moves and games without setting up a player study.</p>
            <details className="mt-3 border-t border-rule pt-3">
              <summary className="cursor-pointer text-sm font-semibold">Analysis options · {matched ? '30 matched games' : '30 matched + ' + max + ' recent'}</summary>
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-ink" checked={!matched} disabled={busy} onChange={e => setMatched(!e.target.checked)} />
                Also analyse the latest games, including those without Lichess evaluations
              </label>
              <div className="mt-4 flex flex-wrap gap-x-5 gap-y-3">
                {!matched && <Segmented legend="Recent games" value={max} onChange={setMax} disabled={busy} options={[20, 30, 40, 50].map((v) => ({ value: v, label: String(v) }))} />}
                <Segmented
                  legend="Optional deeper analysis"
                  value={nodes}
                  onChange={setNodes}
                  disabled={busy}
                  options={[
                    { value: 40000, label: 'Quick', hint: '40k nodes per position' },
                    { value: 100000, label: 'Standard', hint: '100k nodes per position' },
                    { value: 300000, label: 'Deep', hint: '300k nodes per position; about 3× slower' },
                  ]}
                />
              </div>
              <p className="mt-2 text-xs text-soft">Applies to missing game evaluations and optional deeper searches. Scoring always uses 40k nodes per position.</p>
            </details>
            {recent.length > 0 && !busy && (
              <div className="mt-4 border-t border-rule pt-3">
                <p className="label mb-1.5">Checked earlier</p>
                <ul className="flex flex-wrap gap-1.5">
                  {recent.map((r) => (
                    <li key={r.name}>
                      <button
                        type="button"
                        onClick={() => {
                          setInput(r.name);
                          void start(r.name);
                        }}
                        className="num inline-flex min-h-9 max-w-[14rem] items-center gap-2 border border-rule-strong px-2.5 text-[0.8125rem] hover:border-ink"
                      >
                        <span className="truncate">{r.name}</span>
                        <span className="text-soft">{r.n} games</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </form>
        </details>
      </div>}

      {run && <ProgressPanel name={run.name} p={run.progress} onCancel={cancel} />}

      {error && (
        <Notice tone="flag" title={`Could not check “${error.name}”`}>
          <p>{error.message}</p>
          <button type="button" className="mt-2 font-semibold underline underline-offset-[3px]" onClick={() => void start(error.name)}>
            Try again
          </button>
        </Notice>
      )}

      {result && (
        <div ref={resultRef} tabIndex={-1} className="rise space-y-6 outline-none">
          <ResultView result={result} base={base} onRetry={() => void start(result.profile.name)} />
        </div>
      )}

      {!run && !result && !error && (
        <div className="grid gap-x-8 gap-y-5 border-t border-rule pt-6 sm:grid-cols-3">
          {[
            ['Overview', 'Compare critical moves and accuracy with rating peers. A performance rank needs 30 qualifying games and enough study players.'],
            ['Positions and games', 'Inspect engine alternatives and compare individual games with a reference of ' + fmtInt(baselineGames) + ' games.'],
            ['Limits', 'Unusual performance can have many explanations. These measurements cannot establish whether a player received assistance.'],
          ].map(([h, t]) => (
            <div key={h}>
              <h2 className="font-display text-lg font-medium">{h}</h2>
              <p className="mt-1 text-[0.925rem] text-soft">{t}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const sections = ['Overview', 'Positions', 'Games'] as const;
function ResultView({ result, base, onRetry }: { result: CheckResult; base: Baseline; onRetry: () => void }) {
  const { profile, rows, studyRows } = result;
  const [tab, setTab] = useState<typeof sections[number]>('Overview');
  const bot = profile.title === 'BOT';
  const separate = !result.matched && !bot && studyRows.length === STUDY_GAMES &&
    (rows.length !== studyRows.length || rows.some((r, i) => r.g !== studyRows[i].g));
  const [dataset, setDataset] = useState<'primary' | 'study'>(separate ? 'study' : 'primary');
  const study = dataset === 'study';
  const hasMatched = result.matched || (!result.studyError && studyRows.length === STUDY_GAMES);
  const shown = study ? studyRows : rows;
  const positions = study ? result.study : result.primary;
  // The Overview always describes the scored set if available. Browsing recent
  // games should neither change that summary nor reset an ongoing deeper search.
  const overviewRows = separate ? studyRows : rows;
  const overviewPositions = separate ? result.study : result.primary;
  const overviewComparison = useMemo(() => overviewRows.length >= 10 && !bot ? comparePlayer(base, overviewRows) : null,
    [base, overviewRows, bot]);
  const comparison = useMemo(() => shown === overviewRows ? overviewComparison :
    shown.length >= 10 && !bot ? comparePlayer(base, shown) : null, [base, shown, bot, overviewRows, overviewComparison]);
  const facts = [
    profile.blitzRating != null && `Blitz ${profile.blitzRating}${profile.provisional ? '?' : ''}`,
    profile.blitzGames != null && `${fmtInt(profile.blitzGames)} blitz games`,
    profile.createdAt != null && `joined ${new Date(profile.createdAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`,
  ].filter(Boolean);

  return (
    <>
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <div className="min-w-0">
            <p className="label">Rated blitz · player analysis</p>
            <p className="flex min-w-0 items-baseline gap-2 font-display text-2xl font-medium sm:text-3xl">
              {profile.title && <span className="num shrink-0 text-base text-flag">{profile.title}</span>}
              <ExtLink href={`https://lichess.org/@/${encodeURIComponent(profile.name)}`} className="truncate">
                {profile.name}
              </ExtLink>
            </p>
          </div>
          <p className="num text-sm text-soft">{facts.join(' · ')}</p>
        </div>

        <div className="mt-4 space-y-3 empty:hidden">
          {profile.tosViolation && (
            <Notice tone="flag" title="Lichess has already marked this account">
              The account carries a Terms of Service violation mark from Lichess’ own moderators. The mark does not identify what happened in these games.
            </Notice>
          )}
          {profile.disabled && <Notice tone="neutral" title="This account is closed">Closed accounts often have no games left to read.</Notice>}
          {profile.title === 'BOT' && <Notice tone="neutral" title="This is a registered bot">Human peer comparisons are disabled for registered bots.</Notice>}
          {profile.provisional && <Notice tone="warn">A provisional rating may change quickly. Treat the peer comparison as approximate.</Notice>}
          {rows.some(r => r.r < 900 || r.r > 2500) && <Notice>For ratings beyond 900–2500 the comparison uses the nearest available band.</Notice>}
          {(result.engineError || result.reviewError || result.studyError) && (
            <Notice tone="warn" title="Some analysis could not finish">
              {[result.engineError, result.reviewError, result.studyError].filter(Boolean).join(' ')}
              <button type="button" className="ml-2 font-semibold underline" onClick={onRetry}>Retry check</button>
            </Notice>
          )}
        </div>
        <div className="mt-4 flex gap-5 border-b border-rule-strong" role="tablist" aria-label="Player results">
          {sections.map((name,i) =>
            <button key={name} type="button" role="tab" id={'tab-' + name} aria-selected={tab === name} aria-controls={'panel-' + name}
              tabIndex={tab === name ? 0 : -1} onClick={() => setTab(name)}
              onKeyDown={e => {
                const next = e.key === 'ArrowRight' ? (i + 1) % 3 : e.key === 'ArrowLeft' ? (i + 2) % 3 :
                  e.key === 'Home' ? 0 : e.key === 'End' ? 2 : null;
                if (next == null) return;
                e.preventDefault();
                setTab(sections[next]);
                document.getElementById('tab-' + sections[next])?.focus();
              }}
              className={cn('min-h-11 border-b-2 px-1', tab === name ? 'border-ink font-semibold' : 'border-transparent text-soft hover:text-ink')}>
              {name}
            </button>)}
        </div>
      </div>
      <div role="tabpanel" id="panel-Overview" aria-labelledby="tab-Overview" hidden={tab !== 'Overview'}>
        {!bot && <PerformanceScore rows={overviewRows} summary={overviewPositions.peers?.summary ?? null}
          comparison={overviewComparison} matched={hasMatched} matchedCount={result.studyError ? null : studyRows.length}
          onReview={overviewPositions.reviews.length ? () => {
            setDataset(separate ? 'study' : 'primary');
            setTab('Positions');
            document.getElementById('tab-Positions')?.focus();
          } : undefined} />}
        {bot && <p>The Positions and Games tabs contain this account’s analysis.</p>}
      </div>
      {separate && tab !== 'Overview' && <Segmented legend="Game selection" value={dataset} onChange={setDataset} options={[
        { value: 'primary', label: 'Recent · ' + rows.length }, { value: 'study', label: 'Scored · ' + studyRows.length },
      ]} />}
      <div role="tabpanel" id="panel-Positions" aria-labelledby="tab-Positions" hidden={tab !== 'Positions'}>
        <CriticalPanel key={dataset} data={positions} effort={result.nodes} rows={shown} />
      </div>
      <div role="tabpanel" id="panel-Games" aria-labelledby="tab-Games" hidden={tab !== 'Games'} className="space-y-6">
        <GameDetails result={result} rows={shown} study={study} matched={hasMatched && shown === overviewRows} comparison={comparison} base={base} />
      </div>
    </>
  );
}

function GameDetails({ result, rows, study, matched, comparison, base }: {
  result: CheckResult; rows: CheckResult['rows']; study: boolean; matched: boolean; comparison: Comparison | null; base: Baseline;
}) {
  const avgRating = rows.length ? rows.reduce((s, r) => s + r.r, 0) / rows.length : 0;
  const reportUrl = `https://lichess.org/report?username=${encodeURIComponent(result.profile.name)}`;
  if (!rows.length) return <Notice>No usable games in this selection.</Notice>;
  return (
    <>
      <Sheet className="p-5 sm:p-7">
        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <p className="label">Average move accuracy</p>
            <p className="num mt-1 text-5xl tracking-tight sm:text-6xl">{rows.length ? (rows.reduce((s, r) => s + r.acc, 0) / rows.length).toFixed(1) + '%' : '—'}</p>
            {comparison && <p className="mt-2 text-soft">Peers at roughly {Math.round(avgRating)} averaged {peer(base, avgRating, 'acc')?.mean.toFixed(1)}%. The chart shows the middle 80% of peer games.</p>}
            <div className="mt-5 grid grid-cols-2 gap-4">
              <Stat label="Games used" value={study ? rows.length : rows.length + ' / ' + result.fetched} sub={study || result.matched ? 'Player study selection · up to 30 eligible games' : result.tooShort + ' short · ' + result.notAnalysed + ' unavailable'} />
              <Stat label="Evaluation sources" value={study ? rows.length + ' / 0 / 0' : result.fromLichess + ' / ' + result.fromCache + ' / ' + result.fromEngine} sub="Lichess / cached / new" />
              {comparison && <>
                <Stat label="Mean loss per move" value={Math.round(comparison.acplMean) + ' cp'} sub={'Peers ' + peer(base, avgRating, 'acpl')?.mean.toFixed(0) + ' cp'} />
                <Stat label="Top 10% accuracy" value={comparison.elite + ' of ' + comparison.n} sub="By rating in each game" />
              </>}
            </div>
          </div>
          {rows.length > 0 && <div className="min-w-0"><h3 className="mb-3 font-semibold">Accuracy by game</h3><GameStrip rows={rows} peer={comparison ? peer(base, avgRating, 'acc') : null} /></div>}
        </div>
      </Sheet>
      {comparison && <>
        <ScoreIndicators rows={rows} summary={result.study.peers?.summary ?? null} matched={matched} />
        <Sheet className="p-5 sm:p-7">
          <h2 className="font-display text-2xl font-medium">Supplementary indicators</h2>
          <p className="mt-1 text-sm text-soft">These charts provide context and have no weight in the performance score. Right of centre means greater precision or less variation.</p>
          <GameIndicators comparison={comparison} quality={false} />
          {comparison.hard && <div className="mt-6 grid gap-6 md:grid-cols-2">
            <div>
              <h3 className="font-display text-xl">Precision by estimated difficulty</h3>
              <p className="mt-2 text-soft">In the hardest historical tier, {comparison.hard.hits} of {comparison.hard.n} moves lost under two win-probability points. Peers averaged {fmtPct(comparison.hard.peer, 1)}.</p>
              <p className="mt-2 text-sm text-soft">These tiers use board features across all eligible moves. The Positions tab shows the gap between engine choices.</p>
            </div>
            <TierBars tiers={comparison.hard.tiers} />
          </div>}
        </Sheet>
      </>}

      {rows.length > 0 && (
        <Sheet className="p-5 sm:p-8">
          <h2 className="font-display text-2xl font-medium">Games read</h2>
          <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Games table">
            <table className="w-full min-w-[640px] border-collapse text-left text-[0.875rem]">
              <thead>
                <tr className="border-b border-ink">
                  {['Date', 'Opponent', 'Result', 'Accuracy', 'Avg. loss', 'Errors', 'Tempo', 'Evals'].map((h, i) => (
                    <th key={h} scope="col" className={cn('label py-2 pr-3 font-normal', i >= 3 && i <= 6 && 'text-right')}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...rows].reverse().map((r) => (
                  <tr key={r.g} className="border-b border-rule">
                    <td className="num whitespace-nowrap py-2 pr-3 text-soft">{r.t ? new Date(r.t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : ''}</td>
                    <td className="max-w-[14rem] py-2 pr-3">
                      <ExtLink href={`https://lichess.org/${r.g}${r.color === 'black' ? '/black' : ''}`} className="block truncate">
                        {r.opp}
                      </ExtLink>
                      <span className="num text-[0.75rem] text-soft">
                        {r.oppR} · as {r.color}
                      </span>
                    </td>
                    <td className="py-2 pr-3">{r.res === 1 ? 'Won' : r.res === 0 ? 'Lost' : 'Draw'}</td>
                    <td className="num py-2 pr-3 text-right">{r.acc.toFixed(1)}%</td>
                    <td className="num py-2 pr-3 text-right">{Math.round(r.acpl)} cp</td>
                    <td className="num py-2 pr-3 text-right">{fmtPct(r.err)}</td>
                    <td className="num py-2 pr-3 text-right">{r.tcv == null ? 'n/a' : r.tcv.toFixed(2)}</td>
                    <td className="py-2 pr-3 text-soft">{r.src === 'lichess' ? 'Lichess' : r.src === 'cache' ? 'Cached' : 'Stockfish 19 lite'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 max-w-[72ch] text-[0.8125rem] text-soft">
            Avg. loss is centipawns given away per move. Errors is the share of moves costing 10+ points of win probability. Tempo is the variation in time per move (higher is more
            uneven). Only moves after move 8 count.
          </p>
        </Sheet>
      )}

      <div className="grid gap-4 border border-ink bg-sheet p-5 sm:p-7 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-medium">Interpreting the results</h2>
          <p className="mt-1.5 max-w-[70ch] text-[0.925rem] text-soft">
            Strong players on new accounts and short streaks can produce unusual results. The data cannot determine whether someone used outside help. Keep concerns private and use Lichess moderation channels.
          </p>
        </div>
        <a
          href={reportUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex min-h-11 items-center justify-center whitespace-nowrap border border-ink px-5 font-semibold hover:bg-ink hover:text-sheet"
        >
          Report on Lichess
        </a>
      </div>
    </>
  );
}
