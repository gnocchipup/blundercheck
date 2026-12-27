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

## Bundled player study

The bundled export contains 321 anonymous summaries across all six 200-point bands from 1400 to 2599. The 2000–2199 band includes 71 players. Each other covered band includes 50. A qualifying local study takes priority in its band. Otherwise the app uses the bundled reference where available. The two samples are never pooled. Local comparisons exclude the checked ID. The anonymous comparison excludes matching triples of component values, allowing for rounding. An account with a different set of games may still appear in the bundled sample.

To update the bundle, choose **Export anonymous results** on the Player study page. Run `node --import tsx scripts/bundle-players.ts path/to/export.json` using one complete export, then run the tests and rebuild. The script replaces the reference with only the rating band, split and three component values for each player, plus model metadata. Incompatible bundles are ignored.

## Run the player study

1. Open **Player study**. Choose one rating band and **Pilot · 1**, then **Start study**. The default all-band pilot targets nine accounts.
2. Extend to 50 or 100 players per band with **Resume study**. The full target is 900 accounts × 30 player-games. Keep the tab open while running. CPU time and Lichess limits can stretch this over many hours. Pause and resume in the same browser on the same site. Each completed account is saved. An interrupted account is retried with the recent engine cache.
3. Use **Export anonymous results** for the player summaries without names. The export is for analysis. The local checkpoint also contains public account IDs and the queue, and is specific to this model version. A study run on localhost will not populate GitHub Pages or another browser.
4. Under **Check a player**, run a check. The score uses the first 30 usable games from the latest 50 server-analysed rated blitz games, requiring a rating of 800–2599 and excluding bots. Each account is assigned by mean game rating. The optional recent game selection does not change this rule.
5. “Expected for peers” uses the bundled position model. The selected player study supplies the average, standard deviation and percentile for each measure. The Overview shows how the adjusted values and weights produce the combined total, then ranks that total against the calibration players.

The study recruits from public blitz arenas and opponents, excluding disabled, marked and bot accounts at screening. This favours active players with frequent game analysis. Players can share games. Every fifth accepted account per band is reserved to check the mean percentile and top-decile frequency. The experimental rank needs at least 40 calibration and 10 held-out players after excluding the checked account. Small samples give coarse ranks, and coverage alone does not establish calibration.

The score combines critical Z (50%), move quality (35%) and the share of games above peer-average quality (15%). Quality averages rating-standardised accuracy, precision when available, inverted error rate and inverted centipawn loss within each game using the fixed bundled reference. Games receive equal weight. Timing is descriptive. Each component is standardised using calibration accounts in the same band. The 0–100 score is the empirical percentile of the weighted sum with half credit for ties. The weights are provisional and the components can overlap.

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

## Critical-move study

The critical study covers 24,160 Stockfish searches on 1,322 rated blitz games in the [Lichess open database](https://database.lichess.org/). For each monthly slice the builder takes the first qualifying games up to a cap per 200-point band, assigning one side by game ordinal parity. Games need server evaluations and at least 36 plies. The builder rejects bots and excludes both players from further selection across all months. It caps each band at 60 games per training month and 36 in the test month. Games without critical decisions still count toward the game totals.

| Split | Games | Positions | Critical decisions | Players with critical decisions |
| --- | ---: | ---: | ---: | ---: |
| October–November 2025, training | 1,005 | 17,869 | 1,633 | 704 |
| December 2025, held out | 317 | 6,291 | 578 | 247 |

On the held-out decisions, the model predicted a 66.4% match rate and the observed rate was 66.1%. Brier score (mean squared prediction error, lower is better) was 0.208 with position features versus 0.223 for rating alone. In the 1400–1599 band the model predicted 59.2% and observed 43.5%, a sizeable difference despite the close overall match. The four-position sample contained 127 critical decisions, with 66.7% predicted versus 71.7% observed. Live checks use the full review.

All slices start at the beginning of the month and include games selected for server analysis. Local evaluations may admit different positions. The comparison has no labels for outside assistance, and the reference represents individual decisions, not the spread of skill across multi-game accounts.

Run `npm run critical:fit -- --check` to verify the bundled model from anonymous per-game features and outcomes in `scripts/data/critical-observations.json`. The app ships only the fitted coefficients, search settings and summary statistics from `src/data/critical-reference.json`. Extending the general study in the browser leaves this model unchanged.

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

## Rebuilding the general reference

The baseline builder reads the first 240 MB of the compressed public database. It computes board features on alternate evaluated games. Run from the project root. A successful rebuild replaces `src/data/baseline.json`.

```sh
curl -fL --range 0-239999999 --max-filesize 240000000 -o dump.zst https://database.lichess.org/standard/lichess_db_standard_rated_2025-11.pgn.zst
npx tsx scripts/build-baseline.ts dump.zst 2025-11
npm run build
```

Game data come from the [Lichess open database](https://database.lichess.org/) and [public API](https://lichess.org/api). Independent of Lichess. Engine from [stockfish.js](https://github.com/nmrugg/stockfish.js), using the single-threaded lite build. See `licenses/` for engine and chess.js notices.
