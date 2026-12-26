# Blundercheck

A browser-only review of public rated blitz games. The app compares games with rating peers and can run a separate Stockfish search to identify critical decisions. It makes no finding about outside assistance.

## Try the app

Open `dist/index.html` in a modern browser with an internet connection for Lichess. Enter a Lichess username or profile URL and click **Run check**. The default is 30 games at 100,000 nodes per position. If a browser restricts pages opened from disk, run the Vite preview described below.

The main result gives average accuracy, game coverage, six separate measures and links to individual games. The peer comparison requires 10 usable games. Games must have at least 36 half-moves and the player needs at least 10 evaluated moves after move 8. Human peer comparisons are disabled for registered bots.

## Review critical positions

1. Under **Critical positions**, choose the sample or **Review all**. The sample takes up to four evenly spaced decisions per game. The full review uses every eligible decision, including positions from games already analysed by Lichess.
2. **Peer comparison** uses Stockfish 19 lite with up to three lines and a fixed 40,000 nodes per decision, matching the separate reference study. With Standard or Deep selected you can switch to **Deeper review** at your chosen budget. Deeper lines are for exploration only. The browser caches completed searches separately by node budget when local storage is available.
3. The board lists the largest gaps first. Choose a move to highlight its source and destination, use **Next** to browse, or open the original position on Lichess. **Include smaller gaps** shows the rest of the reviewed decisions.

A decision is eligible after move 8 when the evaluation before the move gives a win chance strictly between 15% and 85% and there are at least two legal options. Selection does not use whether the player made a mistake. A critical position has a gap of at least 10 estimated win-probability points between the two leading choices at a common completed search depth. The 10-point cutoff and four-position sample are practical defaults in `src/lib/critical.ts`.

An exact match uses the played move and the leading engine move in UCI notation. For other moves in the returned lines, the board shows the size of the loss. Moves outside these lines have no exact value in this review. A large gap can arise in an obvious position.

### What the critical comparison means

Each eligible critical position receives its own expected probability of a top choice. A ridge-regularized logistic regression uses the player's rating in that game, the log of the gap, the leading win estimate, ply, capture and check features, a capture onto the previous destination, check status and the log of the legal move count. The player’s choice supplies the outcome only. Summing the predictions gives the expected matches. The rate difference is measured in percentage points on that same set of positions.

The comparison needs a completed review and at least 10 supported critical moves across five games. Ratings outside 800–2599 and bands with fewer than 50 critical moves or 20 contributing players are excluded. We show the smallest and largest differences after omitting each game in turn. This describes dependence on single games. It is neither a confidence interval nor a cheating probability. The simplified model estimates top choices only and does not implement a full intrinsic performance rating.

Historical difficulty tiers use seven board features, with precision defined as losing less than two estimated win-probability points. The bundled study uses the opening slice of November 2025 including 29,099 rated blitz games with server evaluations and usable rows. It stores 9,000 anonymised player-game rows. Feature version 2 corrects checking captures and promotions. The original pooled blitz clock metric is unchanged.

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
| October–November 2025, training | 1,005 | 17,869 | 2,483 | 846 |
| December 2025, held out | 317 | 6,291 | 894 | 275 |

On the held-out decisions, the model predicted a 75.9% match rate and the observed rate was 76.4%. Brier score (mean squared prediction error, lower is better) was 0.152 with position features versus 0.179 for rating alone. Results vary by band. In the 1400–1599 test band, 70.4% predicted versus 62.1% observed illustrates why overall accuracy cannot guarantee a precise estimate for one player. The four-position sample contained 194 critical decisions, with 75.7% predicted versus 80.4% observed. Prefer **Review all**.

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
