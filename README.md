# Blundercheck

A browser-only review of public rated blitz games. The app compares games with rating peers and can run a separate Stockfish search to identify critical decisions. It makes no finding about outside assistance.

## Try the app

Open `dist/index.html` in a modern browser with an internet connection for Lichess. Enter a Lichess username or profile URL and click **Run check**. The default is 30 qualifying games with a full critical-position review at 40,000 nodes per decision. If a browser restricts pages opened from disk, run the Vite preview described below.

**Overview** compares critical moves and accuracy with peers, even when there is no combined rank. Expand the rank calculation for the full breakdown. **Positions** shows the critical choices and board. **Games** charts the three weighted score components against the selected player study and the four move quality inputs against the bundled game reference. The supplementary charts cover difficult positions, accuracy variation and tempo variation. They carry no score weight. Each chart labels both directions and centres the peer average. The diamond shows the adjusted difference in standard deviations (SD), with the position capped at ±4 SD. The numeric label still shows the full value to one decimal place. The text compares the displayed, rounded measurements. The general game comparison requires 10 usable games. Games must have at least 36 half-moves and the player needs at least 10 evaluated moves after move 8. Human peer comparisons are disabled for registered bots.

## Review critical positions

1. **Run check** evaluates games and automatically reviews every eligible decision. In **Analysis options**, you can also include the most recent 20–50 games. The Positions and Games tabs then let you inspect the recent games or the scored set when they differ.
2. The review uses Stockfish 19 lite with up to three lines and a fixed 40,000 nodes per decision, matching the separate reference study. With Standard or Deep selected you can switch to **Deeper review** at your chosen budget. Deeper lines are for exploration only. The browser caches completed searches separately by node budget when local storage is available.
3. The board lists the largest gaps first. **Chronological** orders games by date and moves by ply. **Most unexpected** shows only supported top choices the player found, ordered by increasing predicted peer probability. It requires a complete peer comparison and at least one match. Groups show actual and expected counts below 50%, from 50% to under 70%, and from 70% up. Neither sorting nor grouping changes the score. Choose a move to highlight its source and destination, use **Next** to browse, or open the original position on Lichess. **Include recaptures and smaller gaps** shows the rest of the reviewed decisions.

A decision is eligible after move 8 when the evaluation before the move gives a win chance strictly between 15% and 85% and there are at least two legal options. Selection does not use whether the player made a mistake. A critical position has a gap of at least 10 estimated win-probability points between the two leading choices at a common completed search depth. The 10-point cutoff is defined in `src/lib/critical.ts`.

When the previous move captured and the best line captures back on its destination square, the decision is excluded regardless of what the player did. The same rule applies to model training, testing and live reviews. Other large gaps can still arise in obvious positions.

An exact match uses the played move and the leading engine move in UCI notation. For other moves in the returned lines, the board shows the size of the loss. Moves outside these lines have no exact value in this review.

### What the critical comparison means

Each eligible critical position receives its own expected probability of a top choice. A ridge-regularized logistic regression uses the player's rating in that game, the log of the gap, the leading win estimate, ply, capture and check features, a capture onto the previous destination, check status and the log of the legal move count. The player’s choice supplies the outcome only. Summing the predictions gives the expected matches. The rate difference is measured in percentage points on that same set of positions.

The comparison needs a completed review and at least 10 supported critical moves across five games. Ratings outside 800–2599 and bands with fewer than 50 critical moves or 20 contributing players are excluded. We show the smallest and largest differences after omitting each game in turn. This describes dependence on single games. It is neither a confidence interval nor a cheating probability. The simplified model estimates top choices only and does not implement a full intrinsic performance rating.

Historical difficulty tiers use seven board features, with precision defined as losing less than two estimated win-probability points. The bundled study uses the opening slice of November 2025 including 29,099 rated blitz games with server evaluations and usable rows. It stores 9,000 anonymised player-game rows. Feature version 2 corrects checking captures and promotions. The original pooled blitz clock metric is unchanged.

The critical Z score is `(hits − Σp) / √Σ[p(1−p)]`. The upper tail comes from a Poisson-binomial distribution over the individual match probabilities. Both assume independent decisions with known probabilities. Correlation and prediction error can exaggerate apparent rarity.

### Compare the two move estimates

**Positions** shows the active model’s estimate. Expand the comparison to see the other model. V2 is the default. A scored review uses one model throughout, including expected totals, difficulty groups, **Most unexpected**, weighted charts and rank.

V2 adds squared terms for rating and log legal move count, a quiet-move indicator (neither check nor capture), the counts of other legal captures and checks, and remaining material for both sides. A checking capture counts in both lists. Three more inputs describe how the engine chose its move. They measure the first depth where the final move led, the beginning of its uninterrupted lead, and the number of changes of leader. Depths are relative to the last complete depth. Only complete sets of lines count. A move can lead early, fall behind, then regain the lead.

The same 40,000-node search supplies both estimates. A cached critical position from an older build may need one new search to recover the depth history. Incomplete reviews, deeper searches and bot accounts get no peer estimate.

## Bundled player study

The V2 bundle contains 579 anonymous summaries from 24,596 critical decisions. The 800–1399 range has 100 players per 200-point band. The five bands from 1400 to 2599 outside 2000–2199 have 50 each. At 2000–2199, V2 has 23 comparison and six test players. Until a V2 study qualifies there, scored reviews use the original model with its separate 100-player reference for that band. The 29 V2 players overlap with that reference. Counts across models must never be added.

On the 5,045 decisions from the 116 reserved players, the original model had a Brier score of 0.2214 and V2 scored 0.2092. V2 predicted 61.2% top choices against 58.9% observed. This checks move prediction. It cannot establish whether a particular high rank is evidence of assistance.

A qualifying local study takes priority in its band. Otherwise the app uses the bundled reference where available. The two samples are never pooled. Local comparisons exclude the checked ID. The anonymous comparison excludes matching triples of component values, allowing for rounding. An account with a different set of games may still appear in the bundled sample.

To update the bundle, choose **Export anonymous results** on the Player study page. Run `node --import tsx scripts/bundle-players.ts path/to/export.json` using one complete V2 export, then run the tests and rebuild. An optional second argument supplies a V1 summary export to refresh only the fallback bands without enough V2 players. The script replaces the reference with only the rating band, split and three component values for each player, plus model metadata. Incompatible bundles are ignored.

## Run the player study

1. Open **Player study**. Select one rating band and enter the number of new accounts under **Players to add**. Start with one to estimate the time. Use **Reach 50** or **Reach 100** to fill the gap to that total, or enter a custom number even after reaching 100. The **Add** button starts the run for that band only.
2. For **All nine bands**, choose a total of 1, 50 or 100 per band. Existing V2 players count toward the total. Keep the tab open while running. CPU time and Lichess limits can stretch this over many hours. Pause and resume in the same browser on the same site. Each completed account is saved. The saved target stays fixed, so the Add button shows only how many more players are needed. An interrupted account is retried with the recent engine cache.
3. Use **Export anonymous results** for the player summaries without names. The export is for analysis. The local checkpoint also contains public account IDs and the queue, and is specific to this model version. A study run on localhost will not populate GitHub Pages or another browser.
4. Under **Check a player**, run a check. The score uses the first 30 usable games from the latest 50 server-analysed rated blitz games, requiring a rating of 800–2599 and excluding bots. Each account is assigned by mean game rating. The optional recent game selection does not change this rule.
5. “Expected for peers” uses the bundled position model. The selected player study supplies the average, standard deviation and percentile for each measure. The Overview shows how the adjusted values and weights produce the combined total, then ranks that total against the calibration players.

The study recruits from public blitz arenas and opponents, excluding disabled, marked and bot accounts at screening. This favours active players with frequent game analysis. Players can share games. One in five accounts per band is reserved to check the mean percentile and top-decile frequency. The experimental rank needs at least 40 calibration and 10 held-out players after excluding the checked account. Small samples give coarse ranks, and coverage alone does not establish calibration.

The score combines critical Z (50%), move quality (35%) and the share of games above peer-average quality (15%). Quality averages rating-standardised accuracy, precision when available, inverted error rate and inverted centipawn loss within each game using the fixed bundled reference. Games receive equal weight. Timing is descriptive. Each component is standardised using calibration accounts in the same band. The 0–100 score is the empirical percentile of the weighted sum with half credit for ties. The weights are provisional and the components can overlap.

### Reuse a player study

Open the updated app in the same browser on the same site. When no V2 checkpoint exists, the app verifies the old critical scores and recomputes them from the saved inputs. It preserves the test split, queue and screened IDs. The older checkpoint stays intact. Resuming saves separately under the V2 version.

Of the 900 original summaries, 579 have complete inputs and 321 predate input collection. For this checkpoint, choose **2000–2199 → Reach 50 (+21) → Add 21 players** to add 17 comparison players and four test players. At exactly 50, excluding the checked player can still leave a group short. **Reach 100 (+71)** fills the band to 100 V2 players. A study from a different site or browser cannot resume from the anonymous bundle.

Newly collected players also keep the inputs for each supported decision in the local checkpoint. Under **Player study → Reusing a study with a new model**, choose **Export model inputs**. This separate export includes only players with complete inputs. It groups decisions by player and local game number and contains ratings, numeric board and search features, and top-choice outcomes. It omits names, game IDs, moves and PGNs. Treat it as more detailed than the summary export.

To try new coefficients using the same inputs and selection rules, run the following command with a new output filename.

```sh
node --import tsx scripts/rescore-players.ts path/to/blundercheck-inputs-579.json players-v2.json
node --import tsx scripts/bundle-players.ts players-v2.json path/to/blundercheck-players-900.json
```

The first command verifies each source score and recomputes it with V2, preserving quality, consistency, band and test assignment. The second rebuilds both references, keeping the models separate. No games are downloaded and no engine runs. Changes to the engine budget, eligibility rules or required inputs may need new searches.

The Overview highlights above typical performance from the 90th percentile and unusually strong performance from the 95th. These provisional descriptions cannot give the probability of outside assistance. The independent-move tail probability does not affect the rank.

## Development

Tested with Node 24. From the project directory run the following commands.

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run preview
```

Use `npm run dev` for hot reload. The production build embeds the engine and fonts in a single HTML file. No backend or API key is needed. The optional study stores additional game records on this device. Browser storage also holds recent usernames, a bounded cache of evaluations and the multi-line results. Clear site data to remove them.

## Reproducible checks

The test suite uses synthetic positions, mock Lichess responses, five anonymised game fixtures from the same database and a real Stockfish smoke test. Run the paired engine comparison separately.

```sh
npx tsx scripts/test-engine.ts tests/games.json 40000 5 --critical
```

These small fixtures test the implementation. They cannot validate detection accuracy or estimate typical browser performance.

## Original critical-move study

The critical study covers 24,160 Stockfish searches on 1,322 rated blitz games in the [Lichess open database](https://database.lichess.org/). For each monthly slice the builder takes the first qualifying games up to a cap per 200-point band, assigning one side by game ordinal parity. Games need server evaluations and at least 36 plies. The builder rejects bots and excludes both players from further selection across all months. It caps each band at 60 games per training month and 36 in the test month. Games without critical decisions still count toward the game totals.

| Split | Games | Positions | Critical decisions | Players with critical decisions |
| --- | ---: | ---: | ---: | ---: |
| October–November 2025, training | 1,005 | 17,869 | 1,633 | 704 |
| December 2025, held out | 317 | 6,291 | 578 | 247 |

On the held-out decisions, the model predicted a 66.4% match rate and the observed rate was 66.1%. Brier score (mean squared prediction error, lower is better) was 0.208 with position features versus 0.223 for rating alone. In the 1400–1599 band the model predicted 59.2% and observed 43.5%, a sizeable difference despite the close overall match. The four-position sample contained 127 critical decisions, with 66.7% predicted versus 71.7% observed. Live checks use the full review.

All slices start at the beginning of the month and include games selected for server analysis. Local evaluations may admit different positions. The comparison has no labels for outside assistance, and the reference represents individual decisions, not the spread of skill across multi-game accounts.

Run `npm run critical:fit -- --check` to verify the original model from anonymous per-game features and outcomes in `scripts/data/critical-observations.json`. The app ships only the fitted coefficients, search settings and summary statistics from `src/data/critical-reference.json`. Extending the general study in the browser leaves this model unchanged.

To repeat the slower engine searches from scratch in PowerShell, use an empty `ref/critical-work` directory. A rerun reuses finished games from that directory. Use a fresh directory if inputs or search code change.

```powershell
New-Item -ItemType Directory -Force -Path ref | Out-Null
foreach ($month in '2025-10','2025-11','2025-12') {
  curl.exe -fL --range 0-15999999 --max-filesize 16000000 -o "ref/$month.prefix.zst" "https://database.lichess.org/standard/lichess_db_standard_rated_$month.pgn.zst"
  if ($LASTEXITCODE) { throw "Download failed for $month" }
}
npm run critical:search
npm run critical:fit -- --refresh
npm test
npm run build
```

## Reproduce the V2 model

The expanded model trained on 10,633 qualifying decisions from 6,447 October–November games. On 1,452 decisions in 858 December games, it predicted 62.7% top choices against 63.2% observed. The difference was larger for some groups. For example, the 1000–1199 band had 54.0% predicted and 63.0% observed over 165 decisions.

| Model | December Brier score (lower is better) |
| --- | ---: |
| Original model | 0.2189 |
| Original nine features with more training games | 0.2153 |
| Expanded model with the same training games | 0.2047 |

Run `npm run critical:fit:v2 -- --check` to reproduce the coefficients and comparison from `scripts/data/critical-observations-v2.json.gz`. Only the fitted model and diagnostics in `src/data/critical-reference-v2.json` ship in the app. This file is independent of the player study.

The V2 builder uses larger monthly slices with up to 420 games per band in each training month and 100 per band in December. It skips the start of December beyond the original 16 MB test slice. Both players in a selected game are excluded from all later selections in this study. The test compares the original model, its original features refitted on the larger sample, and the expanded model on the same decisions. A positive Brier gain means lower prediction error for the expanded model. Standard errors group decisions from a game together. These results concern top choices in this sample and cannot establish detection accuracy.

To repeat the searches, use the commands below. Checkpoints under `ref/critical-work/v2` allow resuming each month. Keep different search configurations in separate directories.

```powershell
New-Item -ItemType Directory -Force -Path ref | Out-Null
foreach ($month in '2025-10','2025-11','2025-12') {
  curl.exe -fL --range 0-99999999 --max-filesize 100000000 -o "ref/$month.v2.zst" "https://database.lichess.org/standard/lichess_db_standard_rated_$month.pgn.zst"
  if ($LASTEXITCODE) { throw "Download failed for $month" }
}
npm run critical:search:v2
npm run critical:fit:v2 -- --refresh
npm run critical:fit:v2 -- --check
```

## Rebuilding the general reference

The baseline builder reads the first 240 MB of the compressed public database. It computes board features on alternate evaluated games. Run from the project root. A successful rebuild replaces `src/data/baseline.json`.

```sh
curl -fL --range 0-239999999 --max-filesize 240000000 -o dump.zst https://database.lichess.org/standard/lichess_db_standard_rated_2025-11.pgn.zst
npx tsx scripts/build-baseline.ts dump.zst 2025-11
npm run build
```

Game data come from the [Lichess open database](https://database.lichess.org/) and [public API](https://lichess.org/api). Independent of Lichess. Engine from [stockfish.js](https://github.com/nmrugg/stockfish.js), using the single-threaded lite build. See `licenses/` for engine and chess.js notices.
