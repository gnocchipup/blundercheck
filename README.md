# Blundercheck

A browser-only review of public rated blitz games. The app compares games with rating peers and can run a separate Stockfish search to identify critical decisions. It makes no finding about outside assistance.

## Try the app

Open `dist/index.html` in a modern browser with an internet connection for Lichess. Enter a Lichess username or profile URL and click **Run check**. The default is 30 games at 100,000 nodes per position. If a browser restricts pages opened from disk, run the Vite preview described below.

The main result gives average accuracy, game coverage, six separate measures and links to individual games. The peer comparison requires 10 usable games. Games must have at least 36 half-moves and the player needs at least 10 evaluated moves after move 8. Human peer comparisons are disabled for registered bots.

## Review critical positions

1. Under **Critical positions**, choose the sample or **Review all**. The sample takes up to four evenly spaced decisions per game. The full review uses every eligible decision, including positions from games already analysed by Lichess.
2. Stockfish 19 lite searches up to three choices at the selected node budget. Progress and stop/resume controls are independent of the game comparison. Completed game evaluations and position reviews are cached locally when storage is available.
3. The board lists the largest gaps first. Choose a move to highlight its source and destination, use **Next** to browse, or open the original position on Lichess. **Include smaller gaps** shows the rest of the reviewed decisions.

A decision is eligible after move 8 when the evaluation before the move gives a win chance strictly between 15% and 85% and there are at least two legal options. Selection does not use whether the player made a mistake. A critical position has a gap of at least 10 estimated win-probability points between the two leading choices at a common completed search depth. The 10-point cutoff and four-position sample are practical defaults in `src/lib/critical.ts`.

An exact match uses the played move and the leading engine move in UCI notation. For other moves in the returned lines, the board shows the size of the loss. Moves outside these lines have no exact value in this review. A large gap can arise in an obvious position. This limited Regan-inspired comparison has no matched multi-line reference population and does not estimate the probability of cheating.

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

## Rebuilding the reference

The baseline builder reads the first 240 MB of the compressed public database. It computes board features on alternate evaluated games. Run from the project root. A successful rebuild replaces `src/data/baseline.json`.

```sh
curl -fL --range 0-239999999 --max-filesize 240000000 -o dump.zst https://database.lichess.org/standard/lichess_db_standard_rated_2025-11.pgn.zst
npx tsx scripts/build-baseline.ts dump.zst 2025-11
npm run build
```

Game data come from the [Lichess open database](https://database.lichess.org/) and [public API](https://lichess.org/api). Independent of Lichess. Engine from [stockfish.js](https://github.com/nmrugg/stockfish.js), using the single-threaded lite build. See `licenses/` for engine and chess.js notices.
