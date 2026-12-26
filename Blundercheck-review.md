# Blundercheck review

**Release recommendation** — Keep the browser-only design and ship a comparison of recent blitz performance against rating peers. Retire the cheating percentage and verdict labels until independent evidence supports them. The existing game table, rating comparisons and source counts already give players useful information.

Reviewed `lichess-blitz-cheat-detector (1).zip` in a separate copy. Estimates below assume one developer familiar with TypeScript. They cover implementation and focused tests. Data collection and compute time are separate.

## First release

| Order | Change | Estimate | How to check it |
|---|---|---|---|
| 1 | Lead with average accuracy versus peers, sample size and evaluation coverage. Remove the percentage, assumed base rate, verdict colors and stored verdicts. | ½–1 day | The same games show the same measurements. Earlier checks cannot display stale percentages. |
| 2 | Rename “Engine’s move found” to “Moves losing under 2 win-probability points.” Update the chart, method, study and README together. | 1–2 hours | Two different moves that both preserve the evaluation can both qualify. No text claims an exact move match. |
| 3 | Keep the rate-limit deadline across cancellations and exhausted retries. | 2–4 hours | Mock a 429, cancel during the wait, then queue a new check. No request starts before the deadline. Repeat on the final retry. |
| 4 | Save completed engine games in small batches and flush on cancellation or failure. Show actual server, cached, new and skipped counts. | ½–1 day | Stop after three completed games. Restart at the same depth and confirm those games are reused. |
| 5 | Fix checking captures and promotions in the position features. Regenerate the baseline with the same feature code before using the change for scoring. | 2–4 hours plus rebuild | Replay the position below and confirm one capture onto c6. Include tests for checkmate and promotion. |

**Suggested result layout**, with illustrative figures

> **Average accuracy was 84% across 26 games.** Players at similar ratings averaged 81% in the reference sample.  
> 30 games requested · 4 too short · 8 evaluated by Lichess · 18 evaluated locally  
> On difficult moves, 42 of 80 lost under 2 win-probability points. Peers averaged 49% on this tier.  
> These measurements alone cannot determine whether someone used assistance.

Use the existing game-by-game chart and linked games underneath. For small samples, provisional accounts and players outside the supported rating range, show the limitation beside the comparison. Skip the fair-play verdict entirely for registered bots. If a rank is retained, describe it as a rank within the actual reference sample and show its size.

## Findings behind the priorities

### The percentage can change the conclusion without new games

The bundled baseline has zero labelled positive cases. In `src/lib/baseline.ts` around lines 308–315, the default conversion multiplies the assumed odds by about nine for each additional score point. The base-rate control in `src/components/CheckView.tsx` changes the interpretation substantially.

| Assumed rate | Display for a fixed score of 2.5 | Label | Reference scores at “Suspicious” or higher |
|---|---:|---|---:|
| 1 in 20 | 32% | Probably clean | 4 of 442 |
| 1 in 10 | 50% | Unusual | 6 of 442 |
| 1 in 4 | 75% | Suspicious | 8 of 442 |

I ran the app’s conversion on the 442 stored reference scores. These are **alert counts**. The archive cannot establish how many were false alarms. The study can fit a curve from just 12 marked and 25 unmarked players if its slope and separation checks pass. It uses account-level `tosViolation` status, which does not identify which games involved assistance. The displayed AUC measures separation on the same cohort used to decide whether to fit. It cannot validate the percentages.

### Several measurements overlap

Across all 9,000 bundled player-games, I calculated each value’s deviation from the interpolated rating average in units of the peer standard deviation, using the app’s `peer()` function. The correlation between accuracy and fewer errors was **0.90**. Accuracy and precision correlated **0.66** across 8,205 rows with both measurements. These are game-level associations. The first pair together gets 43% of the nominal score weight. Keep the descriptive breakdown, then test whether adding each signal improves results on unseen players before assigning new weights.

In `src/lib/features.ts:148`, a hit means a loss below two points of estimated win probability. The code never compares the played move with Stockfish’s top choice. The least expensive fix is accurate wording. Exact move comparisons would require storing engine choices and building comparable reference data.

### The reference group differs from a live check

The builder scanned the start of November 2025 and retained 29,099 evaluated games from 348,417 rated blitz games. It ships 9,000 player-game rows from 6,655 players. Only 18 of those players have at least 10 rows, the live minimum. The separate 442-score reference comes from players with at least eight games in the larger sample. These counts describe different groups.

The builder computes difficulty for about half the games and scores the full reference before applying the shipped difficulty scale. Live checks attempt difficulty for every replayable game, use the shipped scale and mix local and server evaluations. This makes fine rankings such as “top 1%” hard to justify. A change of just four or five reference players represents about one percentage point.

### Two reproducible bugs and a recovery gap

- **Cooldown** — In a mocked client test, I aborted the first 429 wait and the next request started after about 1.52 seconds. The configured wait is 65 seconds. In `src/lib/lichess.ts:101–106`, record a client-wide deadline on every 429 before checking the retry limit. All jobs should wait until both the ordinary gap and that deadline expire.
- **Checking moves** — After `1. e4 d5 2. Bb5+ c6`, White can play `Bxc6+`. The count of legal moves landing on the previous destination is zero. In `src/lib/difficulty.ts:80` the last two characters are `6+`. Extract the target square after stripping check, mate and promotion suffixes. Test the parser against structured chess.js moves on fixtures.
- **Interrupted analysis** — In `src/lib/check.ts:124–149`, new evaluations are persisted only after the entire worker pool completes. Cancellation discards newly completed work. The failure notice also says only server games were used even if cached or completed local games contributed. Keep the existing bounded cache and report the actual source counts.

## Next iteration

1. **Make comparisons reproducible, 1–2 days.** Add a locked set of anonymized game fixtures with server evaluations and clocks. Extend `scripts/test-engine.ts` to report paired changes in accuracy, precision, difficult-move rates and player rankings at 40k, 100k and 300k nodes. Fail clearly if there are no pairs. Add a test command and run it with the TypeScript check and production build.
2. **Rebuild comparable reference groups, 2–5 days plus data and compute.** Sample across dates, keep complete player histories and start with increment versus no increment. Use the same minimum game count, feature availability, engine settings and scoring version for reference and live comparisons. Match clock precision across PGN and API inputs. If there are too few comparable players, omit the rank. Keep the study experimental so it cannot silently change past results.
3. **Validate before restoring any prediction.** Separate players across training and evaluation, reserve a later time period, and compare with an accuracy-only baseline. Report alert frequency and uncertainty by rating, time control and sample size. For an actual cheating probability, independently labelled cases and a representative target population are prerequisites. The ZIP provides neither. A schedule for that research would depend on access to suitable labels.

Defer a backend, exhaustive multi-line engine searches and a more complex classifier. The first release can stay a single HTML file. Better measurements and tests would still be useful if reliable labels never become available.

## Verification scope

- Installed locked dependencies with lifecycle scripts disabled. The production build and TypeScript check passed. The final HTML was 3.46 MB, about 1.82 MB gzipped.
- Stockfish 19 lite ran in Node on one constructed game at the default 100,000 nodes per position. The 37 searches took 7.8 seconds on this machine. This is a single-worker smoke test. Browser and phone timing may differ.
- The ZIP lacks the paired server-evaluation fixture used by the engine comparison script. I could verify engine execution only. I did not call live Lichess endpoints, run a full browser session, or rebuild the database.
