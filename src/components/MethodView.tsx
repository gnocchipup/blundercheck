import { GAP_POINTS } from '../lib/critical';
import { MAX_RATING, MIN_RATING, PEER_NODES } from '../lib/criticalFeatures';
import { MIN_CRITICAL, MIN_GAMES } from '../lib/criticalPeers';
import { ExtLink, Sheet } from './ui';

export function MethodView() {
  return (
    <div className="space-y-8">
      <div>
        <p className="label mb-2">Method and limits</p>
        <h1 className="font-display text-4xl font-medium leading-tight sm:text-5xl">What can a game tell us?</h1>
        <p className="mt-4 max-w-[68ch] text-soft">Blundercheck measures performance in public rated blitz games. It cannot determine whether a player used outside help. A strong run can reflect preparation, a changing rating or chance.</p>
      </div>

      <Sheet className="space-y-4 p-5 sm:p-8">
        <h2 className="font-display text-2xl font-medium">Comparing games with rating peers</h2>
        <p>Run check selects 30 qualifying rated blitz games analysed by Lichess. Analysis options can also include the latest 20 to 50 games and use Stockfish 19 lite for missing evaluations. Standard games need at least 36 half-moves and the player needs ten evaluated moves after move 8.</p>
        <p>Each move’s change in estimated win probability gives a move accuracy. We average those values within each game, then average games equally. This can differ from the accuracy shown on Lichess. Errors cost at least 10 win-probability points. A precise move loses under two points in a position with a starting chance strictly between 15% and 85%.</p>
        <p>With ten usable games, we compare performance with players at similar ratings. The markers account for rating at each game and for repeated games by the same player. The account overview uses the sample’s mean rating. A positive marker means higher precision, fewer errors, or less variation. Several measures overlap, so they are shown separately.</p>
        <p>Variation across games measures the spread of one player’s game accuracy. The ± figure is one standard deviation in percentage points. We estimate the spread for a typical player by removing the variation between players in the rating band. The chart compares rating-adjusted spreads and accounts for the number of games.</p>
        <p>Move time variation measures how evenly someone plays within a game. We divide the standard deviation of move times by their mean for each game, then average those ratios. Players can have similar ratios even if one plays much faster.</p>
        <p>To estimate difficulty we group undecided positions into three tiers using seven features, including the number of legal moves and available captures and checks. The hardest tier requires at least 20 observations for comparison. Several moves can preserve the same evaluation.</p>
      </Sheet>

      <Sheet className="space-y-4 border-ink p-5 sm:p-8">
        <p className="label">An extension of the simplified Regan-style approach</p>
        <h2 className="font-display text-2xl font-medium">When did one move stand out?</h2>
        <ol className="list-decimal space-y-3 pl-5">
          <li>Review all the player’s undecided positions after move 8, excluding forced moves. Selection is independent of the quality of the move played.</li>
          <li>Search up to three choices using {PEER_NODES / 1000}k nodes, the same search used for the peer model. Use the last complete set of lines at a common depth. Compare each move from the side to move’s perspective. A deeper review is available separately at higher effort settings.</li>
          <li>Require a gap of at least {GAP_POINTS} estimated win-probability points between the two leading choices. If the opponent just captured and the best move captures back on that square, exclude the position whether the player found the move or missed it. Other easy choices can still qualify.</li>
          <li>Count exact top choices separately. A second choice that gives up only a fraction of a point gets its measured loss. For moves outside the returned lines the exact loss is unknown.</li>
        </ol>
        <h3 className="font-display text-xl">What would a peer have played?</h3>
        <p>For each critical decision, a logistic model estimates how often a player of that game’s rating would choose the top move. It uses the gap, the leading evaluation, the stage of the game, the number of legal moves and whether the player is in check. It also considers whether the top move gives check, makes a capture or captures the piece that just moved. The player’s actual choice never enters the prediction.</p>
        <p>The Positions tab groups these choices by the predicted share of peers who find them. “Most unexpected” shows only best moves the player found, starting with the lowest predicted share. The display order and groups have no effect on the score.</p>
        <p>The standard V2 model also considers quiet moves, alternative checks and captures, remaining material and when Stockfish settled on its top move. It allows the effects of rating and legal move count to vary across their ranges. You can compare both estimates in Positions. The model used for the review determines all estimates, groups and ordering.</p>
        <p>We add those chances to get the expected count. For example, 60% and 90% together imply 1.5 expected matches in two positions. We divide by the number of decisions for the expected rate. The difference is the player’s actual rate minus that expected rate.</p>
        <p>We require a completed review with at least {MIN_CRITICAL} supported critical decisions from {MIN_GAMES} games. Only ratings {MIN_RATING}–{MAX_RATING} in bands with at least 50 critical decisions and 20 players qualify. We also recalculate the difference after dropping each game in turn to show how much a single game matters. That range measures sensitivity only.</p>
        <p>The critical Z score is the number of matches above expectation divided by the square root of the sum of p × (1 − p), where p is each predicted chance. A Poisson-binomial calculation gives the chance of at least as many matches under independent choices. Related moves, repeated games by one player and errors in the model can make this estimate misleading.</p>
        <p>This simplified approach estimates the top choice only. It cannot give a probability for every legal move, an intrinsic rating or a cheating probability. See <a className="underline" href="#study">The study</a> for performance on separate games.</p>
      </Sheet>

      <Sheet className="space-y-4 p-5 sm:p-8">
        <h2 className="font-display text-2xl font-medium">How the performance rank works</h2>
        <p>The bundled model supplies “Expected for peers” for each review. The Overview compares the weighted total with a local player study when it qualifies. Otherwise it uses the bundled player study if that rating band is covered. We use one study at a time. Where a band still lacks a V2 reference, a labelled fallback uses the original model and its own study for the entire scored review. A qualifying local V2 study takes priority.</p>
        <p>We use the first 30 qualifying games from the last 50 rated blitz games analysed by Lichess, with the player rated 800–2599 and no registered bots. Each account belongs to the band of its mean game rating. These games may differ from a regular check that includes local evaluations.</p>
        <ul className="list-disc space-y-2 pl-5">
          <li>Critical choices (50%) use the critical Z score recalculated across the 30 matched games.</li>
          <li>Move quality (35%) averages rating-adjusted accuracy, precision when available, and the negatives of error rate and centipawn loss. We standardise each measure against the fixed game reference and give each game equal weight.</li>
          <li>Games above average (15%) measures how often move quality exceeded the peer average. The spread of game accuracy and move timing have no weight.</li>
        </ul>
        <p>We standardise the three measures against calibration players in the same band and rank the weighted sum against their sums. A score of 90 means the combined value outranks about 90% of those players. Ties count half. The weights are experimental and the measures can still overlap.</p>
        <p>The Overview describes a rank from 90 to below 95 as above typical performance, and 95 or higher as unusually strong. These experimental cutoffs have no measured accuracy for detecting assistance.</p>
        <p>The <a href="#players" className="underline">player study</a> reserves one in five accounts per band to check the rankings. We exclude the checked account by name locally. Anonymous bundled results omit names, so we exclude identical sets of score components. The same account with different games could still be included. We require at least 40 remaining calibration players and 10 held out. With 40 calibration players, each one represents 2.5 percentile points. A high rank alone cannot show why someone performed well.</p>
      </Sheet>

      <Sheet className="space-y-4 p-5 sm:p-8">
        <h2 className="font-display text-2xl font-medium">Limits and local data</h2>
        <p>The general reference comes from one month and the critical-move study spans three monthly slices. Both use games selected for server analysis and pool blitz time controls. Live games can also use local evaluations to select undecided positions, which can differ from server evaluations. A public account mark cannot establish which games, if any, involved assistance.</p>
        <p>The optional study adds player-games to this device’s general comparison. Historical difficulty rates and the critical model stay fixed. Registered bots do not receive human peer comparisons.</p>
        <p>Requests go to Lichess. The browser can retain recent usernames, game evaluations, reviewed lines, study summaries and the usernames of candidates and participants. The player study export omits usernames. Clear site data to erase all local records. Cancelling a check preserves completed evaluations when storage is available.</p>
        <p>Keep any concerns private. <ExtLink href="https://lichess.org/report">Lichess moderators</ExtLink> can review reports.</p>
      </Sheet>
      <p className="text-sm text-soft">Independent project using the <ExtLink href="https://database.lichess.org/">Lichess open database</ExtLink>, the <ExtLink href="https://lichess.org/api">Lichess API</ExtLink>, chess.js and <ExtLink href="https://github.com/nmrugg/stockfish.js">Stockfish 19 lite (GPLv3)</ExtLink>.</p>
    </div>
  );
}
