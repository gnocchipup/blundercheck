import { GAP_POINTS, PER_GAME } from '../lib/critical';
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
        <p>We request the latest 20 to 50 rated blitz games. For standard games with at least 36 half-moves, we use existing Lichess evaluations when available. Otherwise Stockfish 19 lite evaluates positions in this browser. Each player needs ten evaluated moves after move 8 for their game to count.</p>
        <p>Each move’s change in estimated win probability gives a move accuracy. We average those values within each game, then average games equally. This can differ from the accuracy shown on Lichess. Errors cost at least 10 win-probability points. A precise move loses under two points in a position with a starting chance strictly between 15% and 85%.</p>
        <p>With ten usable games, we compare performance with players at similar ratings. The markers account for rating at each game and for repeated games by the same player. The account overview uses the sample’s mean rating. A positive marker means higher precision, fewer errors, or less variation. Several measures overlap, so they are shown separately.</p>
        <p>To estimate difficulty we group undecided positions into three tiers using seven features, including the number of legal moves and available captures and checks. The hardest tier requires at least 20 observations for comparison. Several moves can preserve the same evaluation.</p>
      </Sheet>

      <Sheet className="space-y-4 border-ink p-5 sm:p-8">
        <p className="label">An extension of the simplified Regan-style approach</p>
        <h2 className="font-display text-2xl font-medium">When did one move stand out?</h2>
        <ol className="list-decimal space-y-3 pl-5">
          <li>Start from the player’s undecided positions after move 8, excluding forced moves. Divide these into up to {PER_GAME} equal sections per game and take the middle position of each. Select the full review to include every eligible decision instead. Selection is independent of the quality of the move played.</li>
          <li>Search up to three choices using {PEER_NODES / 1000}k nodes, the same search used for the peer model. Use the last complete set of lines at a common depth. Compare each move from the side to move’s perspective. A deeper review is available separately at higher effort settings.</li>
          <li>If the two leading choices differ by at least {GAP_POINTS} estimated win-probability points, mark that decision as critical. This is a practical review threshold. A clear best move can still be easy to spot.</li>
          <li>Count exact top choices separately. A second choice that gives up only a fraction of a point gets its measured loss. For moves outside the returned lines the exact loss is unknown.</li>
        </ol>
        <h3 className="font-display text-xl">What would a peer have played?</h3>
        <p>For each critical decision, a logistic model estimates how often a player of that game’s rating would choose the top move. It uses the gap, the leading evaluation, the stage of the game, the number of legal moves and whether the player is in check. It also considers whether the top move gives check, makes a capture or captures the piece that just moved. The player’s actual choice never enters the prediction.</p>
        <p>We add those chances to get the expected count. For example, 60% and 90% together imply 1.5 expected matches in two positions. We divide by the number of decisions for the expected rate. The difference is the player’s actual rate minus that expected rate.</p>
        <p>We require a completed review with at least {MIN_CRITICAL} supported critical decisions from {MIN_GAMES} games. Only ratings {MIN_RATING}–{MAX_RATING} in bands with at least 50 critical decisions and 20 players qualify. If the sample is short, try the full review. We also recalculate the difference after dropping each game in turn to show how much a single game matters. That range measures sensitivity only.</p>
        <p>This simplified approach estimates the top choice only. It cannot give a probability for every legal move, an intrinsic rating or a cheating probability. See <a className="underline" href="#study">The study</a> for performance on separate games.</p>
      </Sheet>

      <Sheet className="space-y-4 p-5 sm:p-8">
        <h2 className="font-display text-2xl font-medium">Limits and local data</h2>
        <p>The general reference comes from one month and the critical-move study spans three monthly slices. Both use games selected for server analysis and pool blitz time controls. Live games can also use local evaluations to select undecided positions, which can differ from server evaluations. A public account mark cannot establish which games, if any, involved assistance.</p>
        <p>The optional study adds player-games to this device’s general comparison. Historical difficulty rates and the critical model stay fixed. Registered bots do not receive human peer comparisons.</p>
        <p>Requests go to Lichess. The browser can retain recent usernames, game evaluations, reviewed lines and optional study rows. Clear site data to erase all local records. Cancelling a check preserves completed evaluations when storage is available.</p>
        <p>Keep any concerns private. <ExtLink href="https://lichess.org/report">Lichess moderators</ExtLink> can review reports.</p>
      </Sheet>
      <p className="text-sm text-soft">Independent project using the <ExtLink href="https://database.lichess.org/">Lichess open database</ExtLink>, the <ExtLink href="https://lichess.org/api">Lichess API</ExtLink>, chess.js and <ExtLink href="https://github.com/nmrugg/stockfish.js">Stockfish 19 lite (GPLv3)</ExtLink>.</p>
    </div>
  );
}
