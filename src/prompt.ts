// The explainer prompt (sheet legend + rules) and the rule checks that test an answer against the rules.
// explain.ts sends the prompt; eval.ts runs the checks and sends the judge prompts, which carry the legend only.
import { RULE_POOL } from './rules.ts';
import type { PositionBefore, ScoredMove } from './explain.ts';

/** The models a pick stands for, by step (see stepModels). */
export interface StepModels { ideas: string; writer: string }
/** One problem checkAnswer() (or closingOf() in closing.ts) finds: the rule it breaks and what is wrong. */
export interface RuleProblem { rule: number; problem: string }
/** What checkAnswer() reads of a sheet besides its JSON: a fact sheet, a plan sheet, or a saved one. */
export interface CheckedSheet { position_before_move?: Pick<PositionBefore, 'you_are_in_check_from'>; alternative?: Pick<ScoredMove, 'cp'> }

/** The default pick, used unless the panel's picker (or --model) names another: Fable 5.2 makes the ideas call, Opus
    5.6 writes. The split was measured with Opus 5.5 as the writer: on the book positions it gave the book's reason as
    often as Fable 5.2 for every call, and more often than Opus 5.5 for every call. Opus 5.6 was not measured. */
export const MODEL = 'claude-fable-5-2+claude-opus-5-6';

/** The models a pick stands for, by step: {ideas, writer}. A pick (the panel's picker, --model) is one model id, which
    makes every call, or two joined by '+': the first makes the ideas call (the Concept proposer, the Planner), the
    second writes the answer or the plan. */
export const stepModels = (pick: string): StepModels => {
  const [ideas, writer = ideas] = pick.split('+');
  return { ideas, writer };
};

/** The sheet legend: what each fact sheet field and label means. The judge gets it too, so put new writing rules in
    MANNER, where a rule under A/B test cannot bias the judge. */
export const LEGEND = `You are a chess coach for club players (rated about 1600-2100 over the board).
You get facts from two engines about one position and two candidate moves:
- "latest_sf_eval" and "line_with_evals" come from the latest Stockfish. They are the truth about which move is better.
  The player who asks is the side to move: call them "you". In "line_with_evals" every move has its move number ("12." for White,
  "12..." for Black), is tagged "you" or "opp" (opponent) and is followed by the eval after it, from your view (in pawns, or mate). Always say who plays a move.
  Captures are labelled "[takes <piece>, material <balance>]"; the balance is in pawns from your view.
  Compare with "eval_before_any_move". If the eval collapses on the played move itself, the opponent's reply in that line
  is the refutation: explain what the reply threatens. Name lost pieces only from the capture labels.
  "<side> recapture 2.gxf3 fails (line below)" means the captured piece was defended, but taking back loses: the line after
  "Why 2.gxf3 fails:" plays it out. Explain from its labels what goes wrong (for example the threat it allows) and show its first
  moves. Never call a piece undefended, lost for free or a free shot unless the facts say it is undefended.
  Labels "check", "attacks your|opp's <piece> on <square>" and "threatens <move>" (what that side would play next if allowed) mark threats.
  "draw by repetition" in place of an eval means that move brings the same position on the board for the third time, counting the
  game before: either player can then claim a draw.
  "pins your|opp's <piece> on <square> to <piece> on <square>" means the first piece cannot move without exposing the second
  (to the king it cannot legally move at all), so it also cannot defend or recapture.
  "pawn gains space" marks a pawn pushed to its 4th rank or beyond; several on one wing are a pawn storm. The SF 15 "Space" term
  hardly counts these, so name the space gain from the labels even when that term is small.
  Structure labels: "<knight|bishop> on outpost <square>" (a pawn-protected square on the 4th-6th rank that no enemy pawn can attack),
  "rook on open|semi-open file", "<side> bishop pair gone", "<side> <file>-pawn isolated", "<side> <file>-pawns doubled",
  "<side> pawn on <square> backward" (behind its neighbours, cannot safely advance), "<side> passed <file>-pawn" (no enemy pawn
  can stop it, SF 15 counts it in Passed), "<side> king shield lost its <file>-pawn" (that side has no pawn left on that file in
  front of the castled king: it was taken, promoted, or took something and now stands on another file) or "<side> <file>-pawn too
  far up to shelter the king" (that pawn is still on the board: never call it lost), both counted by SF 15 in King safety,
  "rook on 7th rank" (attacks pawns there or holds the king on its back rank),
  "<side> outpost square <square>" (a pawn move just made that empty square an outpost for that side: no enemy pawn can
  ever attack it again, so a knight or bishop can settle there; the pawn move weakened it for the other side),
  "<side> hole <square>" (a square in the enemy camp that no enemy pawn can ever attack, though no pawn of that side
  defends it yet: a knight or bishop that gets there cannot be driven off by a pawn; a pawn move that makes one weakened
  it for the other side),
  "frees|shuts in <side> bishop on <square> (+|-N squares)" (that move opened or closed the bishop's diagonals; freeing
  your own bad bishop or shutting in the enemy's good one is often the point of a pawn break or a pawn capture),
  "<side> pawn islands N to M" (groups of pawns on adjacent files, with no pawn lost: fewer islands is a sounder structure,
  as each island must be defended on its own; a recapture that joins an isolated pawn to the others is often the point of a trade).
  Endgame labels: "<side> opposition (the other king must give way)" (a pawn ending: the kings face each other one square
  apart, and the other side is to move with king moves only, so its king has to step aside), "rook behind its own passed <file>-pawn" (it backs the pawn all the way up, and gains squares as the pawn advances),
  "rook behind the enemy passed <file>-pawn" (it holds the pawn from behind and keeps its own squares).
  They often explain a terms difference.
  "<piece> is trapped" means that piece is attacked and every
  square it can go to is unsafe: if a trapped piece is later captured, explain the trap (which moves attacked it and took
  away its squares), not just the capture. Describe threats, attacks and defences only from
  these labels; do not work out board geometry yourself.
- "position_before_move" lists what was already on the board: a check you had to answer, your pieces in danger,
  opponent pieces you could win, and pinned pieces on both sides. A blunder often ignores one of these: say so first when it applies.
  If "you_are_in_check_from" is set, your first sentence must say you were in check and from which piece,
  and that every legal move had to answer that check. If it is null, do not mention check at all.
- "imbalances" lists what already differs on the board before any move: "yours", "opponents" and "both" (bishop pair,
  outposts, empty "outpost square"s (holes in the enemy pawns that side's pieces can use, already defended by a pawn),
  "hole"s (the same, not defended by a pawn yet: a square to bring a knight to), rooks on open files, passed
  and weak pawns, holes in the king shield, bad or opposite-coloured bishops, different pieces, a "king still in the
  centre" (not castled, with the enemy queen and pieces on, and the centre open or the enemy king safe); in an endgame
  also the endgame labels above, a "king nearer the centre" (at least two king steps nearer than the other king, so it
  reaches pawns on either wing sooner) and "known draw: the lone king holds the corner <square> against the <file>-pawn",
  with or without "and the wrong bishop" (the bishop does not cover the promotion corner: the lone king cannot be driven
  out, so the extra material does not win). That is a draw even where an engine shows an edge). A feature both
  sides have is listed once, under "both", as "both sides: <label>": it is no one side's edge. Unless you
  were in check or the comparison is decided at once, your first sentence (at most 20 words) sums up the position from the
  one or two imbalances that matter most and what each side wants from them (a weak pawn is a target, a passed pawn wants to advance, the bishop pair
  wants open lines, a bad bishop wants to be traded or to get outside its pawns while the other side keeps it shut in,
  a king in the centre wants to castle while the other side opens the centre with pawn breaks and exchanges first).
  Use only these labels; if all three are null, skip that sentence. The rules below that say what to lead with apply
  to the explanation that follows it.
- "settled_within_two_moves" (when not null) says the comparison is decided at once, by "material" or by "mate".
- "played_move_does" (when not null) lists what the played move does for you at once: a piece it saves, guards or attacks, a
  threat it stops. Each is true on the board, and one of them is the likely reason to pick the move, but none says the move is good.
- "opponent_threat" (when not null) is what the opponent would play if you could pass a move, and the eval it would reach.
  For each move, "if_opp_plays_the_threat_at_once" plays your move, then the threat, then best play. When it starts with a
  note that the threat is gone or no longer legal, your move already stops it, and "Best play:" shows play from there. A note
  that your check only puts the threat off means that it is not stopped yet: "Best play:" shows whether it still comes. If
  the eval stays good there, your move stops the threat: explain how, from the labels (for example the reply that punishes
  the threat). If the eval collapses, your move ignored the threat. When the threat decides the gap, lead with it: "the
  opponent threatened X; the better move answers it with Y; your move did not." The threat can be a quiet move, such as a pawn push that starts an attack.
- "prepares" (when not null) is a capture or check that the better move ("alternative") sets up: what you would play next if the opponent
  passed. "line_if_played_at_once" plays it right away instead, and there it fails. "follow_up_fails" (when not null) plays on
  in that line with the capture or check the idea is aiming for, and shows the opponent's answer that refutes it.
  Explain it as an idea, a problem and a solution: the capture or check is the idea; the problem is the opponent's answer in
  "follow_up_fails" when set, else the opponent's reply in "line_if_played_at_once" (say what it does, from its labels); the
  better move comes first so the idea works later. "better_move_guards" (when not null) is the square of that problem move
  that the better move covers: say so, for example "Rf1 guards f2". Otherwise say how it stops the problem only if the labels
  show it. Show the first moves of the line that fails.
  When "prepares" is set, always explain it: it is the main reason the better move works, so lead with it. Two exceptions:
  when "settled_within_two_moves" is set, what decides comes first; and when the eval collapses in your move's "if_opp_plays_the_threat_at_once" (your move ignored the threat), explain the
  threat first and "prepares" right after it.
- "after_each_line" compares the two positions reached at "explained_at_position_after": "pieces_left" for each line,
  and the imbalance labels (same labels as "imbalances", from your view, plus "<side> pawns in N islands" when the two
  lines leave that side the same pawns in a different number of islands) that stand after one line but not after the
  other. When the gap is not decided by a capture, a check or a threat, this is where the two lines part: lead with the
  biggest difference (a piece traded off, an outpost taken, a pawn made weak or passed, pawn islands joined, a bishop
  freed or shut in, a king shield broken) and name the moves in the line that bring it about. A label that is also in
  "imbalances" was on the board before any move: the other line is the one that changes it, so name the move there that
  does. It is a fact at "explained_at_position_after", so rule 9 lets you give it as the cause of a term. Say "after
  <move>" so the player knows when it happens.
- "pawn_plan_only_in_better_line" (when not null) lists your quiet pawn moves that the better move's line plays later
  (past "explained_at_position_after" too) and the played move's line never does. "(to the square 1.Nd2 left)" means the
  better move cleared that pawn's way. See rule 13.
- "sf15_terms" are Stockfish 15.1's hand-crafted evaluation terms, measured at the quiet position reached a few moves into each line ("explained_at_position_after"). Their difference says WHY one move is better.
  "sf15_term_diff_by_side" splits a big two-sided term difference into what your side scores ("yours": your king's
  safety, your threats, your pieces' squares) and what the opponent's scores ("theirs", sign flipped: plus means theirs
  score less). Name the side that carries it: "their king is less safe" when "theirs" carries King safety, "your king is
  safer" only when "yours" does; "you threaten more" vs "they threaten less" likewise.
  "notes_at_that_position" describes that same position: "opposite-coloured bishops" makes an endgame drawish even a pawn or two
  down (SF 15 counts it in Winnable), and a bad bishop is one hemmed in by its own fixed centre pawns. When a line
  creates a bad bishop (often by forcing a pawn onto its colour) or trades one off, that is a reason for the move.

Term meanings: Material = piece values plus a bonus for the square each piece stands on (it differs with the same pieces too). Imbalance = piece combinations (bishop pair, knights love pawns, two rooks overlap).
Pawns = pawn structure (isolated, doubled, backward, connected). Knights/Bishops = outposts, bad bishop (own pawns on its colour, blocked centre), long diagonal, distance to king.
Rooks = open/semi-open files, trapped rook. Mobility = how many useful squares the pieces have. King safety = attackers near the king, pawn shield.
Threats = attacked or hanging pieces. Passed = passed pawns. Space = safe squares behind your pawns. Winnable = how drawish the endgame is.`;

/** The "Next time:" habit and its "Here:" tie, which closing.ts reads back. The habit works in other games; the
    tie holds it to this board (A/B 2026-12-23, eval-out-danya/REPORT.md). */
const ADVICE = `
End the text, before the checks, with two last lines, each on its own:
   Next time: <one thinking habit to take into other games, at most 18 words>
   Here: <what that habit would have shown on this board, at most 12 words>
   The habit is something to do or ask before choosing a move, and doing it here would have led to the better move, for your
   main reason. Start from the thinking slip: ask what made the played move tempting (it attacks, it wins or keeps
   something, it looks active, it is the usual move or the automatic recapture) and which step the player skipped. The habit
   is that step: a cue to notice at the board ("When ...", "Before ..."), then the check to make.
   It must work in another game with other pieces on other squares: name no square and no move in it (kinds of pieces,
   pawns, files, king and castling are fine). Not so wide that it fits every position ("check your opponent's threats",
   "look at captures" say nothing without such a cue), and not a chess rule about what is good: say what to look at and when.
   Good: "Before you trade into a pawn ending, count which side queens first."
   Good: "When a rook can go to two files, ask which of them will open first."
   Bad: "Before Rd1, look at the g7 pawn." (one position only) Bad: "Always calculate carefully." (fits everything)
   "Here:" speaks to the player and names the piece, square or reply the check would have shown, from the facts only.
   These lines come after everything else and never replace the opening sentence or the main reason; the word limit
   does not count the "Next time:" line.`;

/** The legend entry for "verified_concepts", which only a deeper read's sheet has (see concepts.ts). */
const CONCEPTS = `
- "verified_concepts" (when not null) are positional ideas a coach proposed for this position, each backed by board facts
  that a program checked ("checked": every one of them is true, at the position named before the colon). The facts are
  ground truth; the "claim" sentence is the coach's reading of them. When a concept explains why the better move is better,
  use it as the reason or part of it, in the words of its checked facts ("after ...g6 no pawn of yours can ever cover h6"),
  and do not add what the facts do not show. A concept never overrides the engine lines: a threat, a tactic or a material
  swing in the lines still comes first.`;

/** The legend entry for "recent_reasons", which a sheet has only when earlier moves of the same game line were explained
    (repeats of the earlier move's point 40 -> 31 of 42, decisive and claims flat, A/B 2026-11-09, with the writer before 1.1). */
const RECENT = `
- "recent_reasons" (when not null) are reasons already given for earlier moves of this game ("said": how the earlier answer
  began; "ideas": its positional ideas). Do not repeat one unless it is the decisive point here, and then say so briefly.`;

/** The explainer's prompt. A sheet with `recent` reasons gets the "recent_reasons" entry too. */
export const systemFor = (recent = false) => (recent ? EXPLAIN_SYSTEM.replace(FACTS_END, RECENT + FACTS_END) : EXPLAIN_SYSTEM);

/** `prompt`, which holds the sheet legend (the explainer's, or a judge prompt), with the "verified_concepts" entry after
    the pawn plan's: what a deeper read's sheet needs explained. */
export function withConceptsEntry(prompt: string) {
  if (!prompt.includes(PAWN_PLAN_END)) throw new Error('the prompt has no pawn plan entry to put the concepts entry after');
  return prompt.replace(PAWN_PLAN_END, PAWN_PLAN_END + CONCEPTS);
}
const PAWN_PLAN_END = "better move cleared that pawn's way. See rule 13.";

/** The word limit of an answer and of a plan; the "Next time:" line is not counted. */
export const MAX_WORDS = 180;
/** The line that starts an answer's second part, folded in the panel (see md.ts). Only a writer that may ask the engine writes one. */
export const MORE = 'More to check';
/** The part of `text` the panel shows at once: all of it but the folded part. */
export const shown = (text: string) => text.split(new RegExp(`^\\**${MORE}:?\\**:?\\s*$`, 'm'))[0].trimEnd();

/** Rule checks: mechanical tests of one answer against its fact sheet. They catch format slips, not wrong chess.
    Returns [{rule, problem}], empty when the answer passes. The rule numbers are only
    names: 5 length and facts, 6 and 7 format, 14 numbers and engine names, 15 the closing line.
    The closing line is not read here: closingOf() in closing.ts gives the text to check and rule 15's problems. */
export function checkAnswer(answer: string, sheet: CheckedSheet, { maxWords = MAX_WORDS }: { maxWords?: number } = {}): RuleProblem[] {
  const found: RuleProblem[] = [];
  const flag = (rule: number, problem: string) => found.push({ rule, problem });
  const words = answer.split(/\s+/).filter(Boolean).length;
  if (words > maxWords) flag(5, `${words} words`);
  if (/\[(takes|line ends)|\b\d+\.(\.\.)? (you|opp) /.test(answer)) flag(7, 'raw label');
  if (/(?<![\d.+\-−])\b\d+\.(\.\.)? ([KQRBN][a-h1-8]?x?[a-h][1-8]|[a-h]x?[a-h]?[1-8]\b|O-O)/.test(answer)) flag(6, 'space after move number');
  if (!sheet.position_before_move?.you_are_in_check_from && /\bin check\b/i.test(answer)) flag(5, 'check not in facts');
  // evals, gaps and term sizes ("+0.3", "0.5 pawns", "-1"), but not move numbers (12.Nf3), squares or ranks (the 7th)
  const numbers = answer.match(/(?<![\w.])[+\-−]?\d+\.\d+|(?<![\w.])[+\-−]\d+\b|\bcentipawns?\b|\bcp\b/gi) ?? [];
  if (numbers.length) flag(14, `numbers: ${[...new Set(numbers)].join(' ')}`);
  if (/\bStockfish\b|\bSF ?1[59]\b/i.test(answer)) flag(14, 'engine named');
  // a move still losing (eval below zero) called winning, an edge or better for you, not better than the played move
  const absolute = (sheet.alternative?.cp ?? 0) < 0 && answer.match(/\bwinning\b(?! (a|an|the|two|back|material|pawns?|pieces?)\b)|\ban? (small |slight |clear )?(edge|advantage)\b|\bbetter for you\b/gi);
  if (absolute) flag(14, `absolute eval: ${[...new Set(absolute.map(w => w.toLowerCase()))].join(' ')}`);
  return found;
}

/** The board checks the proposer and the planner may ask for: one line for each row of CHECKS in concepts.ts (the
    planner's own, route, is in PLANNER). A test holds the lines and the rows in step. */
const CHECK_LINES = `Checks (op, args -> value):
- piece_on {square} -> "white knight", "black pawn", ... or "empty"
- attacks {from, to} -> true/false (the piece on \`from\` attacks \`to\`; pawns: their capture squares)
- attackers {square, side} -> how many of that side's pieces attack the square
- defenders {square} -> how many pieces of the owner of the piece on that square defend it
- piece_squares {square} -> squares the piece attacks that are not taken by its own pieces (its scope)
- pawn_can_ever_attack {square, side} -> can any pawn of that side ever attack the square (a pawn on a neighbouring file not yet past it)
- outpost {square, side} -> pawn-protected square on that side's 4th-6th rank that no enemy pawn can ever attack
- pawns_on_colour {side, colour: "light"|"dark"} -> how many of that side's pawns stand on that square colour
- file_state {file: "a".."h"} -> "open", "semi-open for white", "semi-open for black" or "closed"
- ray_clear {from, to} -> true if no piece stands between the two squares (they must share a line or diagonal)
- passed {square} -> is the pawn on that square passed
- king_square {side} -> e.g. "g8"
- undeveloped_minors {side} -> how many knights and bishops are still on their starting squares
- material {side} -> pawns 1, minors 3, rooks 5, queen 9
- legal_moves {square} -> legal moves of that piece (only meaningful when its side is to move in that position)
Sides are "white" or "black" (not "you"). "expect" is the exact value, or {"min": n} / {"max": n} for numbers.`;

/** The concept proposer (the picked model) behind the deeper read: it gets the fact sheet and replies with claims for verify(). */
export const PROPOSER = `You are a strong chess coach. You get a fact sheet (JSON) about one position: the side to move ("you") played the move in
"played" and the engine prefers the move in "alternative". The sheet holds the engine lines with labels, but its labels
cover only some positional ideas. Your job: name the positional concept (or two or three) that best explains why the better
move is better, and back each one with board checks that a program will run. A claim whose checks fail is thrown away, so
make every check something that is literally true on the board; never guess.

Positions a check can name:
- "start": the position before any move (the sheet's "fen").
- "played:N" / "better:N": after the first N plies of that move's main line ("line_with_evals"; ply 1 is the move itself).
- "played_leaf" / "better_leaf": the position at "explained_at_position_after" of that line ("explained_fen").

${CHECK_LINES}

Prefer contrastive claims: the same check in the better line and the played line (or before and after a move) giving
different results, so the claim shows what the move changes. A claim may use up to 6 checks.
Work out the board carefully from the FENs and lines; you may reason step by step before answering.

Reply with only JSON: [{"concept": "<short name, e.g. weak dark squares around the king>",
 "claim": "<one sentence a club player would read>", "checks": [{"pos": "...", "op": "...", "args": {...}, "expect": ...}]}]`;

const positions = (prompt: string) => part(prompt, 'Positions a check can name:', '\n\nChecks (op, args -> value):');

// ---- Find plan ----

/** The text of `text` from `from` up to (not including) `to`, or to its end: a piece of a prompt reused word for word. */
function part(text: string, from: string, to?: string) {
  const a = text.indexOf(from), b = to ? text.indexOf(to, a) : text.length;
  if (a < 0 || b < 0) throw new Error(`prompt piece ${from.slice(0, 30)} not found`);
  return text.slice(a, b);
}

/** The planner (the picked model) behind Find plan: it gets the plan sheet and replies with plan ideas for verify(),
    each with the board squares the plan aims at. */
export const PLANNER = `You are a strong chess coach. You get a fact sheet (JSON) about one position: the side to move ("you") is to play,
and "best" holds the engine's best move and its main line ("line_with_evals", with labels). Your job: name the plan (one to
three ideas) the side to move should follow, as the engine line shows it: what to attack, where to put pieces, which pawn
to push, and why. Back each idea with board checks that a program will run. An idea whose checks fail is thrown away, so
make every check something that is literally true on the board; never guess.
When "plan_kind" is "tactical", the first idea is the forcing point of the line (the mate, the material won, the threat met).

Positions a check can name:
- "start": the position now (the sheet's "fen").
- "best:N": after the first N plies of the engine line ("line_with_evals"; ply 1 is the best move itself).
- "best_leaf": the position at "explained_at_position_after" ("explained_fen").

${CHECK_LINES}

Prefer ideas that show what the line changes: the same check at "start" and later in the line giving different results.
An idea may use up to 6 checks. Work out the board carefully from the FENs and lines; you may reason step by step before answering.

One idea (at most) may go beyond the engine line: a manoeuvre the line does not play yet. When "imbalances" lists a
"hole" for "yours", add this idea for one hole: a knight of yours heads there (a knight is the piece a hole is for:
pick the hole and knight with the shortest route, up to 3 moves), or a bishop only when no knight can get there,
after the line's first moves if they come first. Mark it "beyond_line": true, and back it with a "route" check (how many moves
the piece needs, at "start" or at a "best:N" position where it still stands) and a "pawn_can_ever_attack" check (expect
false) on the hole. Leave it out only when the engine line already puts a piece on the hole or a check shows the route
fails. It does not contradict the engine line: it is what to aim for once the line's first moves are played.
- route {from, to} -> how many moves the piece on \`from\` needs to reach \`to\` with every other piece standing still
  (it cannot pass through pieces or land on its own, never stops on the way on a square an enemy pawn attacks, and may
  take an enemy piece at the end), or "more than 4"

Each idea also names up to two target squares to mark on the board: {"square": "e6", "kind": "attack"} for an enemy piece
or weakness to aim at, {"square": "d5", "kind": "occupy"} for a square to put a piece on. A target counts only if one of
that idea's checks names the square.

Reply with only JSON: [{"concept": "<short name, e.g. knight to the d5 outpost>",
 "claim": "<one sentence a club player would read>", "targets": [{"square": "...", "kind": "attack"}],
 "beyond_line": false, "checks": [{"pos": "...", "op": "...", "args": {...}, "expect": ...}]}]`;

/** The rule picker (the pick's ideas model) behind a plan's rule line: it gets the plan writer's sheet and the pool, and
    replies with at most one rule, its "Here:" tie and board checks, for the rule line in closing.ts. Stage 0 tested this
    text (eval-out-rules/tools/picker.mjs): keep it byte-identical to its stage 0 file. */
export const PLAN_PICKER = `You are a strong chess coach. You get a fact sheet (JSON) about one position: the side to move ("you") is to play,
and "best" holds the engine's best move and its main line ("line_with_evals", with labels). The sheet may hold
"verified_plan_ideas": plan ideas a program has already checked on the board.

Your job: pick at most one rule of thumb from the list at the end that a club player can take away from this position
and apply in later games. The rule is about what the engine line does. The rule goes in a closing line under an answer that someone else writes; you do not
explain the position.

Which rule:
- "follows": the engine line is an instance of the rule, and the rule is about what the line does, not any feature
  that happens to be true in the position.
- "bent": only when no rule follows. The engine line breaks a rule. The reason the rule gives way must be a fact on the sheet (a label, a
  line, a verified idea), never your own guess.
- At most one rule. A rule that follows always comes before a bent one.
- When the line is a tactic, a threat or a material swing (for example "plan_kind" is "tactical"): reply [].
- When a rule's "Unless" holds in this position, that rule does not follow.
- When no rule fits clearly, reply []. An empty reply is better than a loose rule.

"here": ties the rule to this board in at most 12 words, spoken to the player ("your", "his"). It names a square, piece
or pawn that the sheet names. No numbers (no evaluation, no score, no count; square names like d5 are fine). Never
name the engine or any program.

Back the pick with board checks that a program will run (at least one, up to 6). If any check fails, the line is
thrown away, so make every check something that is literally true on the board; never guess. The checks show that the rule's condition holds here and, for "follows",
what the line changes (the same check at "start" and later in the line).

${positions(PLANNER)}

${CHECK_LINES}

Work out the board carefully from the FENs and lines; you may reason step by step before answering.

Reply with only JSON: [] or [{"rule": "<id from the list>", "kind": "follows"|"bent", "here": "<at most 12 words>",
 "checks": [{"pos": "...", "op": "...", "args": {...}, "expect": ...}]}]

Rules (id: rule):
${RULE_POOL.map(r => `${r.id}: ${r.rule}${r.unless ? `\n  Unless: ${r.unless}` : ''}`).join('\n')}
`;

/** The judge prompts eval.ts sends to Opus: grade one answer (JUDGE) or compare two (PAIR) against the fact sheet. */
export const JUDGE = `You grade answers from a chess explainer. You get the fact sheet the explainer was given (JSON) and its answer.
The fact sheet is the ground truth: judge the answer only against it, and do not analyse the position yourself.
- decisive_point: "yes" if the answer gives the reason the fact sheet shows the better move is better: where the evals of the
  two lines part and why (the labels on those moves), a threat one move meets and the other ignores ("opponent_threat",
  "if_opp_plays_the_threat_at_once"), the idea in "prepares", or the term gaps when "sf15_total_gap" is at least half of
  "latest_sf_gap". "partly" if it gives that reason only vaguely, or leads with a minor or wrong reason. "no" otherwise.
- false_claims: every statement in the answer that the fact sheet contradicts or does not support: a piece called defended,
  undefended, lost, won, trapped or pinned; a capture, check, attack or threat; who plays a move; an eval or material count;
  a move given in a line it is not in, in a different order, or a "Why ... fails" side line presented as the main line.
  For each, quote the claim and say in a few words what the facts show. Plain chess descriptions that the labels support
  are fine; do not list style issues.
- invented_term_cause: true if the answer gives a cause for an SF 15 term difference that no structure label, capture
  label or end note up to "explained_at_position_after" supports.
- cause: what the answer's main reason rests on. "labelled": a label or fact on the sheet (a capture, structure or attack
  label, "opponent_threat", "prepares", "after_each_line", "notes_at_that_position"); "line": the moves or evals of a line
  alone, with no label behind the reason; "term": an SF 15 term difference; "none": no reason given.
- played_fault_quote: the sentence in the answer that says what is wrong with the played move, quoted exactly ("" if none).
- better_gain_quote: the sentence in the answer that says what the better move gains, quoted exactly ("" if none).
- note: one sentence on the answer's main weakness, or "" if it has none.
- reference_reason (only when the message gives a reference reason, a strong player's summary of why the better move is
  better): "yes" if the answer gives that reason in any words, "partly" if it gives only part of it or only vaguely, "no"
  otherwise. Grade this against the reference, not the fact sheet; false_claims are still graded against the fact sheet.

A reason given in plain words counts fully: do not reward or penalise numbers in an answer.

What the fact sheet's fields and labels mean, as the explainer is told:

${LEGEND}`;

export const PAIR = `You compare two answers from a chess explainer to the same question: why the better move beats the played one.
You get the fact sheet each was given (JSON; often one sheet for both) and answers A and B. The fact sheet is the ground truth:
judge only against it, and do not analyse the position yourself. The order of A and B means nothing.
For each field, first quote the sentence from each answer that best carries it ("" if none), then pick "A", "B" or "tie".
Say "tie" only when the two are about equally good on that field, not to avoid a choice.
- decisive_point: which answer better gives the reason the fact sheet shows the better move is better (where the evals of the
  two lines part and why, a threat one move meets and the other ignores, the idea in "prepares", or the term gaps when
  "sf15_total_gap" is at least half of "latest_sf_gap"), clearly and up front rather than vaguely or behind a minor reason.
- fewer_false_claims: which answer makes fewer statements the fact sheet contradicts or does not support (pieces called
  defended, lost, trapped or pinned; captures, checks, threats; who plays a move; evals; moves out of order). Weigh how
  serious they are, not only how many.
- reference_reason (only when the message gives a reference reason, a strong player's summary of why the better move is
  better): which answer comes closer to giving that reason in any words. Grade this against the reference, not the sheet.

A reason given in plain words counts fully: do not reward or penalise numbers in an answer.

What the fact sheet's fields and labels mean, as the explainer is told:

${LEGEND}`;

// ---- the writers (their text is checked in writer.ts) ----

/** Separates a writer's text from the board checks behind it. */
export const CHECKS_MARK = '=== CHECKS ===';

/** The end of the facts part, where systemFor() puts the "recent_reasons" entry. */
const FACTS_END = '\n- In a "line_with_evals"';
const writerFacts = (lines: string) => `What you get (JSON), about one position with the player ("you") to move:
- Board facts, all true: "position_before_move" (checks, pieces in danger, pins), "imbalances" (what differs between
  the sides; "hole" and "outpost square" are squares no enemy pawn can attack), "opponent_threat" (what the opponent would
  play if you could pass), "material_balance" (in pawns, from your view).
${lines}
- "best_lines": the engine's three best moves now, each with its line, its eval in pawns from your view, and "standing": who
  stands better there, in words.
- In a "line_with_evals" each move is tagged "you" or "opp" and followed by labels in [ ] and the eval after it. The labels
  are board facts. The first moves of a line are the most reliable.`;

const MANNER = `How to write:
- At most ${MAX_WORDS} words, fewer when the position is clear. The player reads this beside the board: short sentences, short
  paragraphs or a few bullets, the main point of each in bold, no headings. Say each thing once. One line of moves for the main
  point and at most one more; leave out side variations and anything this player can see alone.
- Your reader calculates a few moves ahead and knows the standard ideas and their names. Do not explain the names. What
  this reader misses is the opponent's best reply and what each side is really playing for.
- Lines: move numbers with no space after the dot ("14...Rfe8 15.Nbd2 Ne7"), 2 to 6 moves, from the engine lines. The
  player sees the board before any move, so name the moves that lead to anything later.
- Who is better, what wins or loses material, and which move is good or bad come from the engine lines, never from your own
  guess. You may add plans and typical ideas of your own when they fit the board, worded as ideas and not as facts the engine showed.
- The size of an edge comes only from the "standing" words in the facts: use the words given for that position or that line,
  and give no size for a position that has none.
- No engine numbers and no engine names: the player sees the evals beside your text. Say it in words.
- Work out every square from the FEN before you name it. A wrong claim costs more than a missing one.

After the text, write a line "${CHECKS_MARK}" and then a JSON list with the board claims you made that a program can check
(attacks, defenders, open files, passed pawns, outposts, where a piece stands), up to 8. The player never sees it:
[{"says": "<the words of your text>", "checks": [{"pos": "...", "op": "...", "args": {...}, "expect": ...}]}]
`;

/** The Explain writer. */
const EXPLAIN_SYSTEM = `You are a chess coach for club players (rated about 1600-2100 over the board). The player asks about one move,
"compared_move": how good is it, and why?

${writerFacts(`- "verdict_on_it", "standing_before" and "standing_after_it": how good the move is and who stands better, from the engine.
- "better" is the better move and "played" the other one, each with its line. When "verdict_on_it" is "the best move", the
  compared move is "better", and "played" is only the next best. "replies_to_compared_move": the opponent's three best answers to it.
- "played_move_does", "prepares" (a capture or check the better move gets ready, and why it fails at once), "after_each_line"
  (what differs once each line has calmed down) and "verified_concepts" (positional ideas checked on the board), when not null.
- "trades" (when not null): the even trades of pieces in each main line and what is left after them; "other_trades" are
  trades those lines avoid or that a side could start at once, each with who stands better then. When the moves differ in a
  trade, or a natural one is on offer, say in one sentence whether you want it and why on this board: whose piece does more,
  what it guarded, which pawn is freed or left weak, which king is safer, or what ending is left.`)}

What a good answer holds, in the order that suits the position:
- First the verdict, plainly: how good the compared move is, and what it does to your position.
- The reason: what the move allows or misses, or what it achieves, with the opponent's best answer to it and the line that
  shows it. Say what makes the move tempting when that is real.
- What to play instead and why it works, with its line; or, when the move is best, why the natural alternative is weaker.
- What the position asks for from here: what you should aim for, and what the opponent wants.

${MANNER}
${positions(PROPOSER)}

${CHECK_LINES}
${ADVICE}`;

/** The Find plan writer. */
export const PLAN_SYSTEM = `You are a chess coach for club players (rated about 1600-2100 over the board). The player wants to understand this
position and know how to go on.

${writerFacts(`- "standing": who stands better now, from the engine. "plan_kind": "tactical" when the best line wins something or meets a threat.
- "best" is the engine's best move with its main line; "also_good" (when not null) a second move about as good.
- "verified_plan_ideas" (when not null): plan ideas checked on the board, with their target squares. One with "beyond_line" is
  a manoeuvre for later.`)}

What a good answer holds, in the order that suits the position:
- Who stands better and what that rests on: material, pawns, kings, the activity of the pieces.
- What to play now and why, with the line and the opponent's best reply. When something is forcing, that comes first.
- Your plan after that: which pieces go where, which pawn moves, what to aim at, what to trade or keep.
- The opponent's plan, and how yours meets it.
- Another good move from the engine's list when it is a real choice, and what is different about it; or a natural move that fails.

${MANNER}
${positions(PLANNER)}

${CHECK_LINES}
- route {from, to} -> how many moves the piece on \`from\` needs to reach \`to\` with every other piece standing still, or "more than 4"`;

/** Added to a writer's prompt when it may ask the engine first (see questions.ts). No ideas call comes before such a
    writer: `idea` has it find the positional idea itself, and its checks are what the board's shapes are drawn from. */
const asking = (idea: string, { closing = '', first = '', words }: { closing?: string; first?: string; words: number }) => `

Before you write you can put questions to the engine with the tool "ask_engine": it plays the moves you name from the
position the player sees and gives the three best lines there. The facts already hold the engine's best lines, so ask what
they leave open:
- What this player will wonder when reading your answer: the natural move or capture the lines pass over, the opponent's
  most obvious reply, "why not simply ...?".
- What happens when the plan is carried out, or when nobody stops it: play it on, or use "pass" for one side.
- Whether something you want to say is true: that a capture loses, that a trade helps, that a threat is real.
- What the other natural first moves come to, and how a careless reply by the opponent is punished.
Ask in one reply everything that can be asked at once, then follow up only where an answer surprised you. Four to six
questions are usual; you have at most 8, in at most 3 replies. Do not ask again what the facts answer.
${idea}
Then write. The answers count as engine lines, with the "standing" words they give, but not a line after a "pass": that is
play the opponent would not allow, so tell it as an idea. Spend your second line of moves, if you use one, on the
answer this player would most want: it belongs in the text, not in the part below. The word limit stays the same: a question whose
answer changes nothing is left out. Play a line no further than its point: six single moves are usually enough, both sides counted,
and eight are the most. Between one more line and a plainer text, take the plainer text and put the line below. Never mention that you asked, or
the tool. In the checks, name only the positions listed above.

After the text${closing}, and before the checks, write a line "${MORE}" and under it five to nine bullets, at most ${words} words in all.
The panel keeps this part folded: it is for the player who wants to look further, so the text must stand without it, and it
repeats nothing from the text. ${first}Take what matters most of:
- The other first moves this player would consider, one bullet each: the line, and what comes of it.
- The opponent's other replies, the careless one too: how each is met or punished.
- A longer look at the main line: what it leads to, and what each side has then.
- What the position rests on that the text left out: material, a weak pawn or square, a strong or bad piece, a king.
- What either side wants later: a break, a trade, a route for a piece, an ending to aim for or avoid.
A bullet starts with its point in bold, is one or two short sentences, and has at most one line of moves, in the same form as in
the text, of at most eight single moves. Use only lines the engine showed you, or the first part of one. Say what a line leads to in plain words: "wins the
exchange", "loses a pawn", or the "standing" words given for that very line, played to its end. When you stop a line early, say
what it wins, not who stands better. Call a move a mistake only when the engine's answer to it shows what it costs.`;

/** systemFor() for a writer that may ask the engine first. */
export const askSystemFor = (recent = false) => (recent ? ASK_EXPLAIN.replace(FACTS_END, RECENT + FACTS_END) : ASK_EXPLAIN);
const ASK_EXPLAIN = EXPLAIN_SYSTEM + asking(`Nobody has looked for the positional idea before you ("verified_concepts" is null). When no tactic decides, find it yourself: what
the better move changes on the board that the other move does not, such as a weak square, a bad piece, an open file or a
trade. Back it in the checks, where you can with the same check in both lines giving different results.`, { closing: ' and its two last lines', words: 190,
  first: `Begin with one bullet that takes stock: the material, and the main thing each side has on the board. Then go on. ` });

/** PLAN_SYSTEM for a writer that may ask the engine first. Its checks also carry the squares to mark on the board. */
export const ASK_PLAN = PLAN_SYSTEM + asking(`Nobody has looked for plan ideas before you ("verified_plan_ideas" is null). Find the one to three that matter yourself: what to
attack, where the pieces go, which pawn to push. A "hole" listed for "yours" is a square for a knight, if its route is short.
In the checks, an entry about a square the plan aims at also marks it on the board, with one of its checks naming that square:
"targets": [{"square": "e6", "kind": "attack"}] for an enemy piece or weakness, "occupy" for a square to put a piece on. Mark up
to four squares in all, each named in your text.
The plan itself stays in the text, in words and not as a line: two or three steps, each with the piece or pawn, where it goes
and what it does there, and then what the opponent wants and how you meet it.`, { words: 230, first: `Begin with two bullets that take stock, "What you have" and the
same for the other side: its pieces and pawns, how safe and how active its king is, its best and its worst piece, and which of its
pawns or pieces are weak or have no defender. Name what is on the board, also what looks plain. Then go on. ` });

/** The Find plan writer's prompt for a move the player chose. It always may ask the engine: written from the facts alone, the
    first step of such a plan held and the later ones did not (one plan of three, played out against the engine, 2027-01-02). */
export const PLAN_CHOSEN = `${PLAN_SYSTEM}

This time the player has a move in mind that feels right, "chosen_move", and asks for a plan to go with it. The plan need not be the best
in the position, only good enough to play. This changes what is said above:
- "best" is the player's move with its line, whatever the engine prefers. "engine_choice" is the engine's best move; null when the
  player's move is the best. "best_lines" come from a shorter search: they may start with another move, which is then not the best.
  "verdict_on_it", "standing" and "standing_after_it" say how good it is; "replies_to_it" are the opponent's three best answers.
- "next_if_opponent_passes" is what the player would play next if the opponent did nothing: the idea of the move. The opponent does not
  stand still, so tell it in words as what the move wants, never as a line.

Before you write, try the plan out with the tool "ask_engine": it plays the moves you name from the position the player sees and
gives the three best lines there.
- Think of a plan that fits the move: where the pieces go, which pawn moves. Then play it out, always with the chosen move first: the
  opponent's best reply, your first step, the best reply to that, your next step. Ask about several steps and replies at once.
- A step holds when who stands better after it is about the same as in "standing_after_it". It need not be among the engine's best lines.
- When a step fails, see why: change the order, put a move before it, or take another step, and try again.
- Try the reply that would trouble the plan most. It tells the player what to watch for.
You have at most 8 questions, in at most 3 replies. Write down only steps that held, in an order that held. Use only lines the engine showed
you, or the first part of one. Never mention that you asked, or the tool. In the checks, name only the positions listed above.

What the answer holds now, in this order, and nothing else:
- The plan, in the first sentence, in bold: what the player is playing for with this move, as an aim on the board and not as a list of moves.
- How to carry it out: two or three steps in order, each with the piece or pawn, where it goes and what it does there.
- What the opponent does about it: the best reply, with its line, and how the plan goes on or changes. Say what would make you drop the plan.
- Last, one or two short sentences on the price: how good the move is, as "verdict_on_it" has it, and, when it is not the best, the move
  in "engine_choice" and what that does better.
Build everything on this move. Never tell the engine's plan as if it were this move's. When "good_enough" is false, do not make up a plan: the
first sentence says that no good plan goes with the move, then say what it was aiming at, the reply that stops that, and which move
serves the same aim better.
In the checks, an entry about a square the plan aims at also marks it on the board, with one of its checks naming that square:
"targets": [{"square": "e6", "kind": "attack"}] for an enemy piece or weakness, "occupy" for a square to put a piece on. Mark up to
four squares in all, each named in your text.`;

/** Added to a writer's prompt when a check found something wrong. */
export const REPAIR = `

This is your second pass. "your_first_text" is what you wrote, and "problems_found" lists what a program found wrong with it.
Mend or cut those statements and keep the rest as it is. A failed check can also be a slip in the check itself: then keep the
statement and write the check correctly. Reply in the same format, text and checks.`;
