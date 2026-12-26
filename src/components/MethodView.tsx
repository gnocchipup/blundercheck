import { GAP_POINTS, PER_GAME } from '../lib/critical';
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
          <li>On request, run a separate Stockfish search for up to three choices at the selected node budget. Use the last complete set of lines at a common depth. Compare each move from the side to move’s perspective.</li>
          <li>If the two leading choices differ by at least {GAP_POINTS} estimated win-probability points, mark that decision as critical. This is a practical review threshold. A clear best move can still be easy to spot.</li>
          <li>Count exact top choices separately. A second choice that gives up only a fraction of a point gets its measured loss. For moves outside the returned lines the exact loss is unknown.</li>
        </ol>
        <p>This is a limited comparison of alternatives. We do not fit a probability for every legal move or estimate an intrinsic rating. The historical data lack equivalent multi-line searches, so the critical counts have no peer ranking. Deeper searches can change the result.</p>
      </Sheet>

      <Sheet className="space-y-4 p-5 sm:p-8">
        <h2 className="font-display text-2xl font-medium">Limits and local data</h2>
        <p>The built-in sample comes from the beginning of one month and includes games selected for server analysis. It pools blitz time controls. Local and server searches may disagree. A public account mark cannot establish which games, if any, involved assistance.</p>
        <p>The optional study adds player-games to this device’s peer comparison. Historical difficulty rates stay fixed. Registered bots do not receive human peer comparisons.</p>
        <p>Requests go to Lichess. The browser can retain recent usernames, game evaluations, reviewed lines and optional study rows. Clear site data to erase all local records. Cancelling a check preserves completed evaluations when storage is available.</p>
        <p>Keep any concerns private. <ExtLink href="https://lichess.org/report">Lichess moderators</ExtLink> can review reports.</p>
      </Sheet>
      <p className="text-sm text-soft">Independent project using the <ExtLink href="https://database.lichess.org/">Lichess open database</ExtLink>, the <ExtLink href="https://lichess.org/api">Lichess API</ExtLink>, chess.js and <ExtLink href="https://github.com/nmrugg/stockfish.js">Stockfish 19 lite (GPLv3)</ExtLink>.</p>
    </div>
  );
}
