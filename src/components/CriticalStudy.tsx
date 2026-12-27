import data from '../data/critical-reference.json';
import trial from '../data/critical-reference-v2.json';
import { SectionHead, Sheet, Stat, fmtInt, fmtPct } from './ui';

export function CriticalStudy() {
  const { training, holdout, validation, sampleValidation, spec } = data;
  const error = (b: typeof trial.bands[number]) => Math.abs(b.validation.expected - b.validation.actual);
  const largest = trial.bands.reduce((a,b) => error(a) > error(b) ? a : b);
  return (
    <Sheet className="border-ink p-5 sm:p-8">
      <SectionHead title="How often peers find the top move" kicker="Critical positions · independent game sample">
        We ran Stockfish 19 lite at {spec.nodes / 1000}k nodes per decision on public rated blitz games with server evaluations. Each game contributes one player’s moves. Neither player appears in another selected game. October and November 2025 were used for fitting, with December reserved for testing.
      </SectionHead>
      <div className="mt-5 grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Training games" value={fmtInt(training.games)} sub={fmtInt(training.complete) + ' positions reviewed'} />
        <Stat label="Critical moves" value={fmtInt(training.critical)} sub={fmtInt(training.players) + ' players contributed'} />
        <Stat label="Test games" value={fmtInt(holdout.games)} sub={fmtInt(holdout.critical) + ' critical decisions'} />
        <Stat label="Test top choices" value={fmtPct(validation.actual,1)} sub={'Model expected ' + fmtPct(validation.expected,1)} />
      </div>
      <p className="mt-5 text-sm text-soft">We excluded positions where the best move immediately recaptures. Training averages below mix different kinds of positions. The live comparison uses the individual rating and the actual mix of decisions, so the expected rate can differ from the table.</p>
      <div className="mt-3 overflow-x-auto" role="region" aria-label="Critical moves by rating" tabIndex={0}>
        <table className="w-full min-w-[700px] text-right text-sm">
          <thead><tr className="label border-b border-ink">
            {['Rating', 'Training players', 'Critical moves', 'Match rate', 'Test moves', 'Predicted', 'Observed'].map(h =>
              <th className="py-2 pr-3 font-normal first:text-left" scope="col" key={h}>{h}</th>)}
          </tr></thead>
          <tbody className="num">
            {data.bands.map(b => <tr key={b.center} className="border-b border-rule">
              <th className="py-2 text-left font-normal" scope="row">{b.center - 100}–{b.center + 99}</th>
              <td className="pr-3">{b.players}</td><td className="pr-3">{b.critical}</td>
              <td className="pr-3">{b.critical ? fmtPct(b.hits / b.critical,1) : '—'}</td>
              <td className="pr-3">{b.validation?.n ?? 0}</td>
              <td className="pr-3">{b.validation ? fmtPct(b.validation.expected,1) : '—'}</td>
              <td className="pr-3">{b.validation ? fmtPct(b.validation.actual,1) : '—'}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-sm text-soft">The last three columns use December games. Differences within individual bands can be much larger than the overall difference, especially with few test moves.</p>
      <details className="mt-5 text-[0.925rem]">
        <summary className="cursor-pointer font-semibold">How well did the model predict new moves?</summary>
        <p className="mt-3">The Brier score averages squared prediction errors. Lower is better. Each outcome here is whether the player chose the engine’s first move. The same test games were used for both models.</p>
        <div className="mt-3 grid gap-5 md:grid-cols-2">
          <Stat label="Position and rating" value={validation.brier.toFixed(3)} sub="Full review on December games" />
          <Stat label="Rating alone" value={validation.ratingOnlyBrier.toFixed(3)} sub="Same training and test split" />
        </div>
        {sampleValidation && <p className="mt-3">For the shorter sample of up to {spec.sample} moves per game, {sampleValidation.n} decisions qualified. Players found the top move {fmtPct(sampleValidation.actual,1)} of the time against {fmtPct(sampleValidation.expected,1)} expected.</p>}
        <p className="mt-3 text-soft">These are slices from the start of each month. Results may differ for other players, local evaluations and other dates. The test measures prediction of moves. It contains no labels for outside assistance.</p>
      </details>
      <details className="mt-5 text-[0.925rem]">
        <summary className="cursor-pointer font-semibold">How does the experimental model compare?</summary>
        <p className="mt-3">We trained two models on {fmtInt(trial.training.critical)} critical decisions from {fmtInt(trial.training.games)} games. One uses the original nine features. The other adds information about the board and how Stockfish reached its choice.</p>
        <p className="mt-3">We tested both alongside the model used for scoring on the same {fmtInt(trial.validation.n)} critical decisions from a separate December sample. Lower Brier scores mean more accurate probabilities.</p>
        <div className="mt-3 grid gap-5 md:grid-cols-3">
          <Stat label="Current model" value={trial.validation.currentBrier.toFixed(4)} sub="Used for scoring" />
          <Stat label="Original features" value={trial.validation.refitBrier.toFixed(4)} sub="Larger training sample" />
          <Stat label="Experimental model" value={trial.validation.brier.toFixed(4)} sub="Larger sample and new features" />
        </div>
        <p className="mt-3">The experimental model predicted a {fmtPct(trial.validation.expected,1)} match rate overall. Players found {fmtPct(trial.validation.actual,1)} of the top moves. The largest gap was at {largest.center - 100}–{largest.center + 99}, with {fmtPct(largest.validation.expected,1)} predicted and {fmtPct(largest.validation.actual,1)} observed over {largest.validation.n} moves.</p>
        <p className="mt-3 text-soft">This tests move predictions only. The player rankings still use the original model.</p>
      </details>
    </Sheet>
  );
}
