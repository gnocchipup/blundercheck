import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckView } from './components/CheckView';
import { PlayerStudyView } from './components/PlayerStudyView';
import { StudyMembers } from './components/PerformanceScore';
import { loadPlayers } from './lib/playerStudy';
import { MethodView } from './components/MethodView';
import { StudyView, type BuiltinMeta } from './components/StudyView';
import bundled from './data/baseline.json';
import { buildBaseline, unpackRows, type FeatKey, type PackedRow } from './lib/baseline';
import type { DiffModel } from './lib/difficulty';
import type { Row } from './lib/features';
import { loadStudyRows, saveStudyRows } from './lib/study';
import { cn } from './utils/cn';

type Tab = 'check' | 'study' | 'players' | 'method';
const TABS: { key: Tab; label: string }[] = [
  { key: 'check', label: 'Check a player' },
  { key: 'study', label: 'The study' },
  { key: 'players', label: 'Player study' },
  { key: 'method', label: 'Method & limits' },
];

const meta = bundled.meta as unknown as BuiltinMeta & { icc: Record<FeatKey, number> | null; diff: DiffModel; tiers: number[][]; tierN: number[][]; hardSd: number[]; hardScale: number };
const builtinRows = unpackRows(bundled.rows as unknown as PackedRow[]);

const tabFromHash = (): Tab => {
  const h = window.location.hash.replace('#', '');
  return h === 'study' || h === 'method' || h === 'players' ? h : 'check';
};

function Mark() {
  // A 2×2 corner of the board.
  return (
    <span className="grid size-6 shrink-0 grid-cols-2 border border-ink" aria-hidden>
      <span className="bg-ink" />
      <span />
      <span />
      <span className="bg-ink" />
    </span>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [studyRows, setStudyRows] = useState<Row[]>(loadStudyRows);
  const [players, setPlayers] = useState(loadPlayers);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = (t: Tab) => {
    setTab(t);
    window.history.replaceState(null, '', t === 'check' ? window.location.pathname + window.location.search : `#${t}`);
    window.scrollTo({ top: 0 });
  };

  const onStudyRows = useCallback((rows: Row[]) => {
    setStudyRows(rows);
    return saveStudyRows(rows);
  }, []);

  const base = useMemo(() => {
    // The built-in between-player variance shares come from the full 58k-row
    // sample; re-estimate only once the user's own study is big enough to add to it.
    const counts = new Map<string, number>();
    for (const r of studyRows) counts.set(r.p, (counts.get(r.p) ?? 0) + 1);
    const multi = [...counts.values()].filter((n) => n >= 5).length;
    return buildBaseline([...builtinRows, ...studyRows], multi >= 150 ? null : meta.icc, { model: meta.diff, tiers: meta.tiers, tierN: meta.tierN, hardSd: meta.hardSd, hardScale: meta.hardScale });
  }, [studyRows]);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-ink bg-paper">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <a href="#" onClick={(e) => (e.preventDefault(), go('check'))} className="flex items-center gap-2.5">
            <Mark />
            <span className="font-display text-xl font-semibold tracking-tight">Blundercheck</span>
          </a>
          <nav aria-label="Sections" className="-mx-1 flex min-w-0 flex-wrap">
            {TABS.map((t) => (
              <a
                key={t.key}
                href={`#${t.key}`}
                onClick={(e) => (e.preventDefault(), go(t.key))}
                aria-current={tab === t.key ? 'page' : undefined}
                className={cn(
                  'mx-1 inline-flex min-h-11 items-center border-b-2 px-1.5 text-[0.925rem] sm:px-2.5',
                  tab === t.key ? 'border-ink font-semibold' : 'border-transparent text-soft hover:text-ink',
                )}
              >
                {t.label}
              </a>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        {/* Keep the check mounted so a running analysis survives a look at the other tabs. */}
        <div hidden={tab !== 'check'}>
          <StudyMembers.Provider value={players.members}>
            <CheckView base={base} baselineGames={meta.evaluatedBlitzGames} />
          </StudyMembers.Provider>
        </div>
        <div hidden={tab !== 'players'}>
          <PlayerStudyView study={players} onChange={setPlayers} />
        </div>
        <div hidden={tab !== 'study'}>
          <StudyView base={base} meta={meta} studyRows={studyRows} onStudyRows={onStudyRows} />
        </div>
        {tab === 'method' && <MethodView />}
      </main>

      <footer className="border-t border-rule">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap justify-between gap-x-6 gap-y-1 px-4 py-5 text-[0.8125rem] text-soft sm:px-6">
          <p>Independent analysis of public blitz games. Unaffiliated with Lichess.</p>
          <p className="num">Stockfish 19 lite · runs in your browser</p>
        </div>
      </footer>
    </div>
  );
}
