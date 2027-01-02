// Checks the fact builder and request handling with the LLM stubbed out; lichess's status API is stubbed.
// The lichess board's checks run the build script first: they test the text the bundle ships (see there).
// The engines are replayed from test-engines.json, the UCI output recorded from the real WASM engines on one thread
// (node-limited single-thread search is deterministic). A change that sends the engines a new command fails with
// "not recorded": run with --record to search again with the real engines (about 5 to 10 minutes) and, if every test
// passes, rewrite the file.
// usage: node test.ts [--record]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { Chess, makeFen, makeUci, parseFen, parseSquare, parseUci } from './src/chessops.ts';
import { nodeEngines } from './src/cli.ts';
import {
  DECLINED, NODES, aboutEqual, ask as anthropic, factSheet, llmWith, uciEngine, linePlies, lineToLeaf, moveLabels, opponentThreat, pawnPushes, pickInfos, pins, planFacts, play, position, positionBefore, sanToUci, sf15Terms, standing, trapped, moveDoes, settledAtOnce, onlyPutOff, tradesIn,
} from './src/explain.ts';
import { answer, explainMove, findPlan, panelRequests, planAnswer, punishable, sheetCache } from './src/request.ts';
import { MAX_QUESTIONS, engineQuestions } from './src/questions.ts';
import { doubts, resized } from './src/doubts.ts';
import { STRUCTURES, structureBox, structurePlans } from './src/structures.ts';
import { KINDS, cornerDraw, endNotes, hasOpposition, holes, imbalances, kingNearerCentre, route, isOutpost, leafDiff, outpostSquares, pawnWeaknesses, rookBehind, space, word } from './src/features.ts';
import { boardHold, undoOnClose } from './src/hold.ts';
import { lichessBoard } from './src/lichess.ts';
import { dress, linkMoves, md } from './src/md.ts';
import { pawnDiagram } from './src/diagram.ts';
import { ASK_PLAN, JUDGE, LEGEND, PAIR, PLANNER, PLAN_CHOSEN, PLAN_PICKER, PLAN_SYSTEM, PROPOSER, REPAIR, MAX_WORDS, CHECKS_MARK, askSystemFor, checkAnswer, stepModels, systemFor, withConceptsEntry } from './src/prompt.ts';
import { closingOf } from './src/closing.ts';
import { badLines, chosenGrade, goodEnough, moveGrade, plainText, runsIn } from './src/writer.ts';
import { CHECKS, claimsIn, explainShapes, planShapes, render, verify, withConcepts, withPlan } from './src/concepts.ts';
import { RULE_POOL } from './src/rules.ts';
import type { ChosenMove, Engine, Engines, FullFactSheet, History, Llm, OnText, PlanFacts, Score, UciLink } from './src/explain.ts';
import type { View } from './src/hold.ts';
import type { BoardPosition, BoardShapes, AheadSpot, Run, Shape } from './src/lichess.ts';
import type { ExplainAsk, ExplainGot, ExplainHooks, ExplainOptions, Explained, ExplainerSheet, PanelBoard, Reason, SavedAnswer, Store, Stored } from './src/request.ts';
import type { Check, CheckArgs, CheckValue, ConceptClaim, Expect, PlanIdea, Verified } from './src/concepts.ts';
import type { CheckedSheet } from './src/prompt.ts';
import type { Rule } from './src/rules.ts';
import type { Questions } from './src/questions.ts';
import type { Weigh } from './src/doubts.ts';

const pos = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();

// markdown renderer
assert.equal(md('**Bc4** loses.\n\nc6 *holds*.'), '<p><strong>Bc4</strong> loses.</p><p>c6 <em>holds</em>.</p>');
assert.equal(md('Terms:\n- **Material** +0.5\n- Mobility'),
  '<p>Terms:</p><ul><li><strong>Material</strong> +0.5</li><li>Mobility</li></ul>');
assert.equal(md('1. f3\n2. Bc7'), '<ol><li>f3</li><li>Bc7</li></ol>');
assert.equal(md('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
assert.equal(md('Qxh2# and 2*3'), '<p>Qxh2# and 2*3</p>');
// the closing line is a paragraph of its own, its leads in bold whether the model wrote them so or not; elsewhere they are text
assert.equal(md('c6 holds.\nNext time: look first.\nHere: Bc7.'),
  '<p>c6 holds.</p><p class="closing"><strong>Next time:</strong> look first.<br><strong>Here:</strong> Bc7.</p>');
assert.equal(md('**Rule:** trade.\n**Here**: Bxf6.\n\n**Also good:** a4'),
  '<p class="closing"><strong>Rule:</strong> trade.<br><strong>Here:</strong> Bxf6.</p><p><strong>Also good:</strong> a4</p>');
assert.equal(md('Rule bent: never.\nHere: now.'), '<p class="closing"><strong>Rule bent:</strong> never.<br><strong>Here:</strong> now.</p>');
assert.equal(md('**Next time: look first.**'), '<p class="closing"><strong>Next time:</strong> look first.</p>'); // all of it in bold
assert.equal(md('Here: the rook. Rule: none'), '<p>Here: the rook. Rule: none</p>');
// what follows the "More to check" line is folded
assert.equal(md('c6 holds.\n\n**More to check**\n- **Bc7** loses.'),
  '<p>c6 holds.</p><details><summary>More to check</summary><ul><li><strong>Bc7</strong> loses.</li></ul></details>');
assert.equal(md('c6 holds. More to check: none'), '<p>c6 holds. More to check: none</p>');
// the look of an answer: a bold first sentence leads, a plan's first list is its steps, the price stands apart
assert.equal(dress(md('**Aim at h3.** Then wait.\n\n- Bb6\n- Bb7\n\n**The price:** none.\n\n- a'), true),
  '<p class="lead">Aim at h3.</p><p>Then wait.</p><ul class="steps"><li>Bb6</li><li>Bb7</li></ul><p class="price"><strong>The price:</strong> none.</p><ul><li>a</li></ul>');
assert.equal(dress(md('**Aim at h3.**\n\n- a')), '<p class="lead">Aim at h3.</p><ul><li>a</li></ul>');
assert.equal(dress(md('**Bc4** loses. **Why.**')), '<p><strong>Bc4</strong> loses. <strong>Why.</strong></p>');
// a structure's diagram: its pawns only, the marked squares under them, an arrow for a break; turned round for Black
{
  const fen = '4k3/8/3p4/4p3/4P3/8/8/4K3 b - - 0 1', shapes = [{ orig: 'e5', brush: 'green' }, { orig: 'd6', dest: 'd5', brush: 'green' }];
  const white = pawnDiagram(fen, shapes, false), black = pawnDiagram(fen, shapes, true);
  assert.deepEqual([white.match(/scale/g)!.length, white.includes('M40 30h10v10h-10z"/><path d="M5'), black.includes('M30 40h10v10h-10z"/><path d="M5')], [3, true, true]);
}

// move links: each numbered variation links to its line at that move; a "Why" line keeps its main line's moves
// before it; a move with two possible histories (1...Kd8) or no move number before it (Kd2) is not linked
const links = (html: string) => [...html.matchAll(/<a href="#" data-line="([^"]*)">([^<]*)<\/a>/g)].map(m => `${m[2]}: ${m[1]}`);
assert.deepEqual(links(linkMoves(md('1.Ra7 Kd8 2.Kd2+ wins.\n\n1...Kd8 and Kd2. Not 1.Rb1 Kd8 2.Kf2 Kc7.'), [
    '1. you Ra7 (+9) 1... opp Kd8 (+9) 2. you Kd2 (+9)',
    '1. you Rb1 [x] (+9) 1... opp Kd8 (+9) 2. you Kd2 (+9)\nWhy 2.Kf2 fails: 2. you Kf2 (+9)',
  ])), ['1.Ra7: Ra7', 'Kd8: Ra7 Kd8', '2.Kd2+: Ra7 Kd8 Kd2', '1.Rb1: Rb1', 'Kd8: Rb1 Kd8', '2.Kf2: Rb1 Kd8 Kf2']);
// a "Why" line that starts past its main line's end (prepares.follow_up_fails under the at-once line) goes on from it
assert.deepEqual(links(linkMoves('1.e4 e5 2.Nf3 Nc6', ['1. you e4 (+0.3) 1... opp e5 (+0.3)\nWhy 2.Nf3 fails: 2. you Nf3 (+0.1) 2... opp Nc6 (+0.1)'])),
  ['1.e4: e4', 'e5: e4 e5', '2.Nf3: e4 e5 Nf3', 'Nc6: e4 e5 Nf3 Nc6']);
// two lines may hold the same move: the later moves of its run say which one is meant (1.e4 e5 2.Nf3 fits only the first)
assert.deepEqual(links(linkMoves('1.e4 e5 2.Nf3 and 1...e5 2.Nc3, not 1...e5.', ['1. you e4 (+0.3) 1... opp e5 (+0.3) 2. you Nf3 (+0.3)', '1. you d4 (+0.3) 1... opp e5 (+0.3) 2. you Nc3 (+0.1)'])),
  ['1.e4: e4', 'e5: e4 e5', '2.Nf3: e4 e5 Nf3', '1...e5: d4 e5', '2.Nc3: d4 e5 Nc3']);
// the writers' prompts ask for the board checks after the text, and an answer for the "Next time:" line before them
assert.ok([systemFor(), PLAN_SYSTEM].every(p => p.includes(CHECKS_MARK)) && systemFor().includes('Next time:') && !PLAN_SYSTEM.includes('Next time:'));
assert.ok(!LEGEND.includes('\nRules:'));
// the legend quotes every label kind's wording (it wraps lines, so match across whitespace); a sample is the placeholders
const legend = LEGEND.replace(/\s+/g, ' ');
for (const [kind, { sample }] of Object.entries(KINDS))
  // @ts-expect-error: deliberate bad input, a sample's fields are placeholder text (see KINDS), not a real Feature
  if (sample) assert.ok(legend.includes(word({ kind, ...sample }, 'move')), `legend lacks ${kind}: ${word({ kind, ...sample }, 'move')}`);
// @ts-expect-error: a placeholder again
assert.ok(legend.includes(word({ kind: 'shieldHole', file: '<file>', pushed: true })));
assert.equal(Object.values(KINDS).filter(k => !k.sample).length, 3); // pieceImbalance and badBishop: described, not quoted; space: not described

// rule checks: each answer fails exactly the rules listed; move numbers, squares and ranks are not numbers
const sheet: CheckedSheet & { played: { line_with_evals: string } } = { played: { line_with_evals: '12. you Nf3 [x] (+0.3) 12... opp Nc6 (+0.2)' } };
const failed = (answer: string) => { const { read, found } = closingOf(answer); return [...found, ...checkAnswer(read, sheet)].map(c => c.rule); };
assert.deepEqual(failed('After 12.Nf3 Nc6 your rook reaches the 7th rank.\nNext time: before a knight move, ask what it stops guarding.\nHere: your knight on f3 leaves e5.'), []);
assert.deepEqual(failed('12.Nf3 wins.\nNext time: ask what Nf3 gives up.'), [15]); // a habit names no square
assert.deepEqual(failed('word '.repeat(MAX_WORDS)), []);
assert.deepEqual(failed('word '.repeat(MAX_WORDS + 1)), [5]);
assert.deepEqual(failed('12. Nf3 wins.'), [6]);
assert.deepEqual(failed('12.Nf3 [takes] wins.'), [7]);

assert.deepEqual(failed('12.Nf3 keeps +0.3, half a pawn (0.5) or 30 cp better.'), [14]);
assert.deepEqual(failed('Stockfish likes 12.Nf3.'), [14]);
// the rule line in place of "Next time:": the pool's sentence is not the writer's; its "Here:" tie is checked with the text, and flagged over 12 words
assert.deepEqual(failed('After 12.Nf3 Nc6 your rook reaches the 7th rank.\nRule: we keep the initiative with Nbd7.\nHere: your rook on the 7th rank.'), []);
assert.deepEqual(failed('12.Nf3 wins.\nRule bent: we trade.\nHere: your +0.3 edge.'), [14]);
assert.deepEqual(failed(`12.Nf3 wins.\nRule: we trade.\nHere: ${'word '.repeat(13)}`), [15]);
// a still-losing better move called an edge or winning; "winning a pawn" is a capture, and a positive eval may say edge
const losing = { ...sheet, alternative: { cp: -40 } };
assert.deepEqual(checkAnswer('12.Nf3 is a small edge and winning.', losing).map(c => c.problem), ['absolute eval: a small edge winning']);
assert.deepEqual(checkAnswer('12.Nf3 loses less, winning a pawn.', losing), []);
assert.deepEqual(checkAnswer('12.Nf3 is a small edge.', { ...sheet, alternative: { cp: 40 } }), []);
assert.deepEqual(failed('Next time: ask.\nThen play on.'), [15]);
assert.deepEqual(failed('Next time: ask.\nHere: your rook.\nThen play on.'), [15]);
assert.deepEqual(failed(`Next time: ${'word '.repeat(19)}`), [15]);
// both limits are met by a line at the limit: 18 words of advice (bold or not), a tie of 12
assert.deepEqual(failed(`**Next time:** ${'word '.repeat(18)}`), []);
assert.deepEqual(failed(`${'word '.repeat(MAX_WORDS - 2)}\nNext time: ${'word '.repeat(18)}\nHere: ask.`), []); // the habit is outside the word limit
assert.deepEqual(failed(`12.Nf3 wins.\nRule: we trade.\nHere: ${'word '.repeat(12)}`), []);
// a bent rule line's sentence is skipped too; a "Rule:" line with no "Here:" under it is the writer's own, and is read
assert.deepEqual(failed('12.Nf3 wins.\nRule bent: we keep the initiative.\nHere: your rook.'), []);
assert.deepEqual(failed('Rule: we trade.\nThen +0.3.'), [14]);

assert.deepEqual(sanToUci('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', ['O-O', 'O-O-O']), ['e1g1', 'e8c8']);

// later pawn pushes: Nd2 leaves f3 for the f-pawn, e4 attacks the queen; h3 and the knight's own move have no point
const e4fen = 'r2qk2r/1p1n1ppp/4pn2/p4b2/PpBP4/1Q2PN2/1P3PPP/R1B2RK1 w - - 0 1';
assert.deepEqual(pawnPushes(pos(e4fen), sanToUci(e4fen, ['Nd2', 'Nb6', 'Bb5+', 'Ke7', 'Re1', 'Qd5', 'f3', 'Rac8', 'e4', 'Qxd4+', 'Kh1', 'g6', 'h3']), 'white')
  .map(p => [p.text, p.point]), [['4.f3 (to the square 1.Nd2 left)', true], ['5.e4', true], ['7.h3', false]]);

// white bishop on a7: attacked by the rook, b6 is covered by the c7 pawn, b8 by the rook
assert.deepEqual(trapped(pos('r3k3/B1p5/1p6/8/8/8/8/4K3 w - - 0 1')), [parseSquare('a7')]);
assert.deepEqual(trapped(pos('r3k3/B7/1p6/8/8/8/8/4K3 w - - 0 1')), []); // Bxb6 escapes
// a check traps nothing: after Nc7+ the rook on a8 has its squares once the king is out of check; the bishop on a7 above
// stays trapped with the king in check too; after Re8# the game is over
assert.deepEqual(trapped(pos('r3k3/2N5/8/8/8/8/8/4K3 b - - 1 1')), []);
assert.deepEqual(trapped(pos('r3k3/B1p5/1p6/8/1b6/8/8/4K3 w - - 0 1')), [parseSquare('a7')]);
assert.deepEqual(trapped(pos('4R1k1/5ppp/8/8/8/2n5/5PPP/2R3K1 b - - 1 1')), []);
// the opponent's threat: the engine's reply to a pass (stubbed) is only the opponent's defence when you have a forced
// mate (Re8#; ...g5 makes luft) or your best move is a capture or a check (Nxc7+; ...O-O-O leaves the fork). With a
// quiet best move the same reply is the threat, as before
const passReply = (line: string): UciLink => ({ until: async () => [`info depth 20 multipv 1 ${line}`, `bestmove ${line.split(' pv ')[1].split(' ')[0]}`] });
assert.deepEqual(await opponentThreat(passReply('score cp -1 pv g7g5'), pos('6k1/5ppp/8/8/8/8/r4PPP/4R1K1 w - - 0 1'), 1, { mate: 1 }, 50, ['e1e8']), [null, null]);
const forkFen = 'r3k2r/ppp2ppp/8/1N6/8/8/PPP2PPP/R3K2R w KQkq - 0 1';
assert.deepEqual(await opponentThreat(passReply('score cp -541 pv e8c8'), pos(forkFen), 1, { cp: 682 }, 50, ['b5c7']), [null, null]);
assert.equal((await opponentThreat(passReply('score cp -541 pv e8c8'), pos(forkFen), 1, { cp: 682 }, 50, ['e1g1']))[0], 'e8c8');
// a quiet best move whose line wins material is a tactic too: b3 traps the a2 bishop, so ...Be6 is its escape, not a threat
const trapFen = '6k1/5ppp/8/8/8/8/bPP2PPP/2K5 w - - 0 1';
assert.deepEqual(await opponentThreat(passReply('score cp 152 pv a2e6'), pos(trapFen), 1, { cp: 339 }, 50, sanToUci(trapFen, ['b3', 'Kf8', 'Kb2', 'Ke7', 'Kxa2', 'Kd6'])), [null, null]);
assert.equal((await opponentThreat(passReply('score cp 152 pv a2e6'), pos(trapFen), 1, { cp: 339 }, 50, ['h2h3']))[0], 'a2e6');

// bishop on g2 pins the c6 pawn to the queen on b7; with queen and pawn swapped it is a skewer, not a pin
assert.deepEqual(pins(pos('k7/1q6/2p5/8/8/8/6B1/K7 w - - 0 1'), 'black'),
  [{ pinner: parseSquare('g2'), pinned: parseSquare('c6'), behind: parseSquare('b7') }]);
assert.deepEqual(pins(pos('k7/1p6/2q5/8/8/8/6B1/K7 w - - 0 1'), 'black'), []);
assert.deepEqual(pins(pos('6k1/8/8/8/8/8/8/3r1RK1 w - - 0 1'), 'white'), []); // Rxd1 just takes the pinner
// the g2 queen is pinned to its king by the g8 rook: it can never take the a8 rook behind the b7 pawn
assert.equal(positionBefore(pos('r1b1k1r1/pp3p1p/4n3/5R2/2p5/8/5PQP/2BR2K1 b q - 0 31')).your_pinned_pieces, null);

// structure: outposts, pawn weaknesses, move labels, notes at the end of a line
assert.equal(isOutpost(pos('4k3/8/8/8/4P3/8/8/4K3 w - - 0 1').board, parseSquare('d5'), 'white'), true);
assert.equal(isOutpost(pos('4k3/8/2p5/8/4P3/8/8/4K3 w - - 0 1').board, parseSquare('d5'), 'white'), false); // ...c5 hits it
assert.deepEqual(pawnWeaknesses(pos('4k3/1p6/8/8/8/2P5/2P5/4K3 w - - 0 1').board, 'white'),
  [{ kind: 'doubled', file: 'c' }, { kind: 'isolated', file: 'c' }]);
// with no b7 pawn to stop them they are passed, and a passed pawn is not called isolated
assert.deepEqual(pawnWeaknesses(pos('4k3/8/8/8/8/2P5/2P5/4K3 w - - 0 1').board, 'white'), [{ kind: 'doubled', file: 'c' }]);
assert.deepEqual(pawnWeaknesses(pos('4k3/8/8/4p3/2P1P3/3P4/8/4K3 w - - 0 1').board, 'white'), [{ kind: 'backward', square: 'd3' }]);
const labels = (fen: string, uci: string) => { const p = pos(fen), q = p.clone(); q.play(parseUci(uci)!); return moveLabels(p, q, uci, 'white'); };
assert.deepEqual(labels('4k3/1p6/8/8/8/2n5/1PP5/4K3 w - - 0 1', 'b2c3'), ['your c-pawns doubled', 'your c-pawn isolated']);
assert.deepEqual(labels('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', 'a1d1'), ['rook on open file']);
assert.deepEqual(labels('2b1kb2/8/8/8/8/8/8/2R1K3 w - - 0 1', 'c1c8'), ["opp's bishop pair gone"]);
assert.deepEqual(labels('4k3/8/8/8/4P3/2N5/8/4K3 w - - 0 1', 'c3d5'), ['knight on outpost d5']);
// a passed pawn is not called isolated too; an isolated pawn an enemy pawn can still stop is
assert.deepEqual(labels('4k3/8/8/3p4/2P5/8/8/4K3 w - - 0 1', 'c4d5'), ['your passed d-pawn']);
assert.deepEqual(labels('4k3/4p3/8/3p4/2P5/8/8/4K3 w - - 0 1', 'c4d5'), ['your d-pawn isolated', "opp's e-pawn isolated"]);
assert.deepEqual(labels('6k1/8/8/8/8/8/5PPP/6K1 w - - 0 1', 'g2g4'), ['pawn gains space', 'your g-pawn too far up to shelter the king']);
assert.deepEqual(labels('6k1/8/8/8/8/5n2/5PPP/6K1 w - - 0 1', 'g2f3'), ['your f-pawns doubled', 'your king shield lost its g-pawn', 'your pawn islands 1 to 2']);
// a pushed pawn that is taken is lost then; the shield pawn taken in front of a doubled one leaves that one, too far up;
// a promotion takes no pawn from the shield
assert.deepEqual(labels('6k1/8/8/7p/6P1/8/5P1P/6K1 b - - 0 1', 'h5g4').filter(l => /shield|shelter/.test(l)), ["opp's king shield lost its h-pawn", 'your king shield lost its g-pawn']);
assert.deepEqual(labels('6k1/5pp1/8/6p1/8/8/1B3PPP/6K1 w - - 0 1', 'b2g7').filter(l => /shield|shelter/.test(l)), ["opp's g-pawn too far up to shelter the king"]);
assert.deepEqual(labels('8/5kP1/8/8/8/8/5P1P/6K1 w - - 0 1', 'g7g8q').filter(l => /shield|shelter/.test(l)), []);
// one side's g-pawn pushed and the other's gone: two facts, not one both sides share
const shields = imbalances(pos('5rk1/5p1p/8/8/6P1/8/5P1P/5RK1 w - - 0 1'));
assert.ok(shields.yours!.includes('g-pawn too far up to shelter the king') && shields.opponents!.includes('king shield lost its g-pawn'));
assert.ok(!shields.both?.some(l => /shield/.test(l)));
const gLines = leafDiff(pos('6k1/5ppp/8/8/6P1/8/5P1P/6K1 b - - 0 1'), pos('6k1/5ppp/8/8/8/8/5P1P/6K1 b - - 0 1'), 'white')!;
assert.ok(gLines.only_after_alternative!.includes('your g-pawn too far up to shelter the king') && gLines.only_after_played!.includes('your king shield lost its g-pawn'));
assert.deepEqual(labels('6k1/8/8/8/8/8/5PPP/6K1 w - - 0 1', 'h2h3'), []); // luft keeps the shield
// the e6 pawn is pinned to the e8 king by the e1 rook: it cannot take on d5, so the bishop is not there to win
assert.equal(positionBefore(Chess.fromSetup(parseFen('1r2k3/3b1p1p/3qpP2/p2B1Pr1/1p1Q2p1/8/PPP4P/1K1RR3 b - - 2 23').unwrap()).unwrap())
  .opponent_pieces_you_can_win?.some(p => p.startsWith('bishop on d5')) ?? false, false);
// a piece is to win only when the exchange wins material: Nxe5 dxe5 Rxe5 gives a knight for two pawns; with a knight on
// c6 defending instead, Nxe5 Nxe5 Rxe5 wins a pawn
assert.equal(positionBefore(pos('4k3/8/3p4/4p3/8/5N2/8/4RK2 w - - 0 1')).opponent_pieces_you_can_win, null);
assert.deepEqual(positionBefore(pos('4k3/8/2n5/4p3/8/5N2/8/4RK2 w - - 0 1')).opponent_pieces_you_can_win, ['pawn on e5 attacked by knight on f3']);
// ...Nxf2 Qxf2 opens the c5 bishop's line, but Kxf2 takes back safely; Kxb2 is illegal, the pinned e5 bishop still covers b2
assert.deepEqual(positionBefore(pos('rnb1k2r/pp3ppp/4p3/qPbp4/3Qn3/P1N5/1BP1PPPP/R3KBNR w KQkq - 1 9')).your_pieces_in_danger, ['queen on d4 attacked by bishop on c5']);
assert.deepEqual(positionBefore(pos('4k3/8/8/4b3/8/8/1n6/2K1R3 w - - 0 1')).opponent_pieces_you_can_win, ['bishop on e5 attacked by rook on e1']);
assert.deepEqual(labels('4k3/1p6/8/8/8/8/8/R3K3 w - - 0 1', 'a1a7'), ['rook on 7th rank']);
// c4 can no longer reach d4, and nothing on the e-file can take d5 again: both squares become outposts
assert.deepEqual(labels('4k3/8/8/4p3/8/8/2P5/4K3 w - - 0 1', 'c2c4'), ['pawn gains space', 'your outpost square d5', "opp's outpost square d4"]);
assert.deepEqual(labels('8/8/4k3/8/8/8/8/R3K3 w - - 0 1', 'a1a7'), []); // nothing to attack there
assert.deepEqual(labels('8/2B2pkp/8/8/8/8/8/1R2K3 w - - 0 1', 'b1b7'), []); // its own bishop shuts it off f7 and h7
// d2-d4 opens the c1 bishop's diagonal; a pawn move on the other wing does not
assert.deepEqual(labels('4k3/8/8/8/8/8/3P3P/2B1K3 w - - 0 1', 'd2d4'), ['pawn gains space', 'frees your bishop on c1 (+5 squares)']);
assert.deepEqual(labels('4k3/8/8/8/8/8/3P3P/2B1K3 w - - 0 1', 'h2h3'), []);
// bxc3 joins the b- and d-pawns into one island; taking an isolated pawn is no island change for its owner
assert.deepEqual(labels('4k3/2p5/8/8/8/2n5/1P1P4/4K3 w - - 0 1', 'b2c3'), ['your pawn islands 2 to 1']);
assert.deepEqual(labels('4k3/p1p5/8/8/8/8/8/R3K3 w - - 0 1', 'a1a7'), ['rook on 7th rank']);
assert.deepEqual(endNotes(pos('2b1k3/8/8/8/8/8/8/2B1K3 w - - 0 1'), 'white'), ['opposite-coloured bishops']);
assert.deepEqual(endNotes(pos('4k3/8/4p3/3pP3/3P4/8/8/2B1K3 w - - 0 1'), 'white'),
  ['your bishop on c1 is bad: your pawns on d4, e5 are fixed on its colour']);
// what one line's end has that the other's does not, from White's view, whoever is to move there:
// line A traded the bishops off and put a knight on d5; line P kept them
assert.deepEqual(leafDiff(pos('r4rk1/pp3ppp/8/3Np3/4P3/8/PPP2PPP/R4RK1 b - - 0 15'),
  pos('r1b2rk1/pp3ppp/2p5/4p3/2B1P3/2N5/PPP2PPP/R4RK1 b - - 0 15'), 'white'), {
  pieces_left: { alternative: 'you: R R N, opp: R R', played: 'you: R R B N, opp: R R B' },
  only_after_alternative: ['your knight on outpost d5', 'your hole d6'],
  only_after_played: null,
});
assert.equal(leafDiff(null, pos('8/8/8/8/4k3/4P3/5K2/8 b - - 1 1'), 'white'), null);
// the same shield pawns after both lines (Kg1 against Kh2), the same bad bishop on another square, and a king that had
// castled at the root and stepped to f8: no difference
assert.deepEqual(leafDiff(pos('r4rk1/pp3ppp/8/8/8/7P/PP4PK/R4R2 b - - 0 1'), pos('r4rk1/pp3ppp/8/8/8/7P/PP4P1/R4RK1 b - - 0 1'), 'white')!.only_after_alternative, null);
assert.deepEqual(leafDiff(pos('4k3/8/4p3/3pP3/3P4/8/8/2B1K3 w - - 0 1'), pos('4k3/8/4p3/3pP3/3P4/8/3B4/4K3 w - - 0 1'), 'white')!.only_after_played, null);
const kingRoot = pos('r2q1rk1/pp2bppp/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R2Q1RK1 b - - 0 10');
assert.deepEqual(leafDiff(pos('r2q1r2/pp2bpkp/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R2Q1RK1 w - - 0 11'), pos('r2q1k1r/pp2bp1p/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R2Q1RK1 w - - 0 11'), 'black', kingRoot)!.only_after_played, null);

// imbalances before any move: doubled rooks on the a-file are one label; both bishop pairs cancel out
assert.deepEqual(imbalances(pos('4r3/R4pk1/2pq1rpp/1p1pn3/1P1Q4/2P1P1P1/4BP1P/R5K1 b - - 2 30')), {
  yours: ['rook on semi-open e-file', 'pawn on c6 backward', 'outpost square c4', 'hole b3', 'hole f3'],
  opponents: ['rook on open a-file', 'pawn on c3 backward', 'outpost square c5'],
  both: ["piece imbalance: your knight for opp's bishop"],
});
assert.deepEqual(imbalances(pos('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')), { yours: null, opponents: null, both: null });
// a rook on the open d-file each is no one side's imbalance: it is listed as shared
const dFile = imbalances(pos('3rr1k1/ppp2pbp/2q3p1/8/2P1P3/1P4P1/P1QN1PK1/2RR4 w - - 0 1'));
assert.ok(dFile.both!.includes('both sides: rook on open d-file') && !JSON.stringify([dFile.yours, dFile.opponents]).includes('d-file'));
// above, d3 is held by White's Be2 and Qd4 against one knight; in the King's Indian (user's report) Ne1, Be2 and Qd1
// hold d3 against nothing: a knight sent there is taken, so it is no hole
assert.deepEqual(holes(pos('r1bq1rk1/ppp1npbp/3p1np1/3Pp3/2P1P3/2N5/PP2BPPP/R1BQNRK1 b - - 0 1').board, 'black'), []);
// Silman's b6 and d6 holes (Xie Jun-Larsen): no black pawn can ever cover them and no white pawn defends them yet.
// Only holes a piece can use soon, the two nearest: f6 (the bishop reaches it in 2, as d6) loses the tie to d6
assert.deepEqual(imbalances(pos('r1b2rk1/1p1nqpbp/2p2np1/p3p3/P3P3/2NQBN1P/1PP1BPP1/R4RK1 w - - 0 1')).yours, ['hole b6', 'hole d6']);
// a light-squared bishop can use f5 but not the dark b6 and d6; a knight on d1 reaches f5 and b6 first; one on a1 needs
// 4 moves to b6 and d6, too far to count
assert.deepEqual(holes(pos('4k3/8/2p5/4p3/8/8/8/3BK3 w - - 0 1').board, 'white').map(h => h.square), ['f5']);
assert.deepEqual(holes(pos('4k3/8/2p5/4p3/8/8/8/3NK3 w - - 0 1').board, 'white').map(h => h.square), ['f5', 'b6']);
assert.deepEqual(holes(pos('4k3/8/2p5/4p3/8/8/8/N3K3 w - - 0 1').board, 'white').map(h => h.square), ['f5']);
// a check puts the threat off only while the threatened piece still stands there: Bxf7+ and Bb4+ leave it, Bxh7+ takes the bishop
// itself out of Rxd3; a move that gives no check puts nothing off
assert.equal(onlyPutOff(pos('r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4'), 'c4f7', 'f6e4'), true);
assert.equal(onlyPutOff(pos('rnbqkb1r/pppp1ppp/5n2/4P3/3p4/5N2/PPP2PPP/RNBQKB1R b KQkq - 0 4'), 'f8b4', 'e5f6'), true);
assert.equal(onlyPutOff(pos('r2r2k1/2p1R2p/1pp2p1B/4b3/PP5p/1N1B4/5PP1/6K1 w - - 2 29'), 'd3h7', 'd8d3'), false);
assert.equal(onlyPutOff(pos('r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4'), 'd2d3', 'f6e4'), false);
// Qg4+ guards g2 as well, so Qxg2 is no longer mate: stopped, not put off; a castling threat waits for the check to end
assert.equal(onlyPutOff(pos('5rk1/1b3p1p/p1q5/1p6/8/P1N5/1P3PPP/3Q1RK1 w - - 0 25'), 'd1g4', 'c6g2'), false);
assert.equal(onlyPutOff(pos('1rb1k2r/p3bpp1/1p1p2qp/2pB4/1P2P3/P3Q3/RBP2PPP/5RK1 w k - 5 16'), 'd5c6', 'e8g8'), true);
assert.equal(onlyPutOff(pos('r1b2knr/ppp2ppp/3p4/2b1p2Q/1nBPq3/N7/PPP2PPP/R1B2KNR w - - 0 10'), 'h5f7', 'c5d4'), false); // mate ends it
// Nc7+ forks: the king must move, so castling is stopped for good
assert.equal(onlyPutOff(pos('r3kb1r/pp3ppp/2npb3/1N2p3/4P1nq/2N5/PPPQ1PP1/R1B1KB1R w KQkq - 0 10'), 'b5c7', 'e8a8'), false);
// settled within two moves: Qxd5 loses the queen to ...exd5; a pawn up is not enough, a piece won straight back does not count, a
// capture of your own in between does not hide the lost piece, a small gap or a queen given up by the better move is no blunder, a
// mate on either line counts even where both win, and material thrown in before a mate is the mate
const settled = (fen: string, played: string, better: string, [p, b]: Score[] = [{ cp: -400 }, { cp: 100 }]) =>
  settledAtOnce(pos(fen), { score: p, pv: sanToUci(fen, played.split(' ')) }, { score: b, pv: sanToUci(fen, better.split(' ')) });
const queen = '4k3/8/4p3/3p4/8/8/3Q4/4K3 w - - 0 1';
assert.equal(settled(queen, 'Qxd5 exd5 Kd2 Kd7', 'Qd4 Kd7 Kd2 Kd6'), 'material');
assert.equal(settled(queen, 'Qxd5 exd5 Kd2 Kd7', 'Qd4 Kd7 Kd2 Kd6', [{ cp: 0 }, { cp: 90 }]), null);
assert.equal(settled(queen, 'Qxd5 exd5 Kd2 Kd7', 'Qd4 Kd7 Kd2 Kd6', [{ mate: -4 }, { cp: 300 }]), 'mate');
assert.equal(settled(queen, 'Qd4 Kd7 Kd2 Kd6', 'Qxd5 exd5 Kd2 Kd7'), null);
assert.equal(settled('4k3/8/8/3p4/8/8/3Q4/4K3 w - - 0 1', 'Kf2 Kd7 Kf3 Kd6', 'Qxd5 Ke7 Kf2 Kf6'), null);
assert.equal(settled('4k3/8/8/3n4/2P5/8/1P3n2/4K3 w - - 0 1', 'Kxf2 Nb4 Kf3 Nc6', 'cxd5 Ng4 Kf1 Ne3+ Kf2 Nxd5'), null);
assert.equal(settled('4k3/1p6/2n4p/1B4B1/8/8/P7/4K3 w - - 0 1', 'Kd2 hxg5 Kd3 Kd7 Bxc6+ bxc6 Kd4 Kd6', 'Bd2 Kd7 Kf2 Kd6 Kf3 Kd5'), 'material');
assert.equal(settled('rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2', 'g4 Qh4#', 'e4 Nf6'), 'mate');
assert.equal(settled('6k1/5ppp/8/8/8/8/1Q3PPP/R5K1 w - - 0 1', 'Qb7 g6 Ra8+ Kg7', 'Ra8#', [{ mate: 4 }, { mate: 1 }]), 'mate');
// what a quiet move does at once: g3 guards the attacked h4 pawn; Bd2 breaks the pin on c3, and only then the knight guards a2;
// Kd2 only walks; Nd3 stops a check by standing in its way
assert.deepEqual(moveDoes(pos('4k3/4b3/8/8/7P/8/6P1/4K3 w - - 0 1'), 'g2g3'), ['protects your pawn on h4, which is attacked']);
assert.deepEqual(moveDoes(pos('r3k3/8/8/8/1b6/2N5/P7/2B1K3 w - - 0 1'), 'c1d2'), ['protects your pawn on a2, which is attacked', 'protects your knight on c3, which is attacked']);
assert.equal(moveDoes(pos('4k3/8/8/8/8/8/8/4K3 w - - 0 1'), 'e1d2'), null);
assert.deepEqual(moveDoes(pos('3rk3/8/8/8/8/8/8/2N2K2 w - - 0 1'), 'c1d3', 'd8d1'), ['makes the threat Rd1+ impossible']);
// not told: a threat a check only puts off, a guard that takes another's place, a pawn that can be taken en passant, a king that
// "guards" or "attacks" where it may not take
const does = (fen: string, uci: string, threat?: string) => (moveDoes(pos(fen), uci, threat) ?? []).filter(d => /threat|guard|save|king|on f4/.test(d));
assert.deepEqual(does('r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', 'c4f7', 'f6e4'), []);
assert.deepEqual(does('r2r2k1/3bnpp1/Nppb1q2/3p3p/p2P4/2RQPN1P/PP2BPP1/2R3K1 w - - 0 24', 'd3d1').filter(d => /a6/.test(d)), []);
assert.deepEqual(does('2rq1rk1/1p2bppp/p2p4/P2Bp3/1B2P1Q1/3P3P/R1n2PP1/1R4K1 b - - 1 22', 'b7b5').filter(d => /save/.test(d)), []);
assert.deepEqual(does('4k3/1b6/8/6q1/8/8/8/4K3 w - - 0 1', 'e1f1', 'g5g2'), []);
assert.deepEqual(does('4k3/8/8/6p1/5p2/8/4K3/8 w - - 0 1', 'e2f3'), []);
// ...d5 shuts out one of two attackers of f7: the king guarded it before. Kf2 does save the knight, and Ne4+ blocks Bxd3 for good
assert.deepEqual(does('r1bq1rk1/pppp1ppp/2n2n2/2b1p1N1/2B1P3/3P4/PPP2PPP/RNBQK2R b KQ - 5 5', 'd7d5').filter(d => /f7/.test(d)), []);
assert.deepEqual(moveDoes(pos('5rk1/1ppb3p/2np2p1/p3b3/2P1P2q/P2P1PN1/1P1Q2BP/1R3RK1 w - - 5 20'), 'g1f2'), ['protects your knight on g3, which is attacked']);
assert.deepEqual(does('r2q1b1r/ppp3pp/3k4/3Bpb2/3n4/2NQ4/PPPP1PPP/R1B1K2R w KQ - 3 11', 'c3e4', 'f5d3'), ['makes the threat Bxd3 impossible']);
// a square the enemy's own piece stands on is held, not a hole or an outpost square to bring a piece to: Black's knight
// on c6 and White's bishop on d3, then c6 once d5 has made it an outpost with the knight still there
assert.deepEqual(imbalances(pos('r3kb1r/pbp1q1pp/1pnppn2/5p2/3P1B2/2PBPN1P/PPQN1PP1/R3K2R b KQkq - 0 9')), { yours: null, opponents: null, both: null });
assert.deepEqual(outpostSquares(pos('r3kb1r/pbp1q1pp/1pnp1n2/3Ppp2/5B2/2PBPN1P/PPQN1PP1/R3K2R b KQkq - 0 10').board, 'white').map(f => word(f)), ['outpost square e6']);
// routes: own pieces block, an enemy piece can be taken but not passed; no route for pawns
const xl = pos('r1b2rk1/1p1nqpbp/2p2np1/p3p3/P3P3/2NQBN1P/1PP1BPP1/R4RK1 w - - 0 1').board, at = parseSquare;
assert.deepEqual([route(xl, at('f3'), at('d6')), route(xl, at('e3'), at('b6')), route(xl, at('d3'), at('d7')), route(xl, at('d3'), at('d8'), 1), route(xl, at('a4'), at('a5'))],
  [3, 1, 1, undefined, undefined]);
// White's king on e2 while Black's has castled; with both kings home and able to castle there is no imbalance
assert.ok(imbalances(pos('rnbq2n1/ppp3kr/3p3p/8/2BPPPpb/2N1B3/PPP1K3/R2Q3R b - - 0 13')).opponents!.includes('king still in the centre'));
assert.ok(!JSON.stringify(imbalances(pos('r3k2r/1pqn1pb1/p2p1np1/N2Pp2p/8/4BP2/PPPQB1PP/R3K2R w KQkq - 6 14'))).includes('king still'));
// without queens the king belongs in the centre
assert.ok(!JSON.stringify(imbalances(pos('r1b2rk1/pp3ppp/2n5/8/8/2N5/PPP2PPP/R1B1KB1R w KQ - 0 12'))).includes('king still'));

// space: in the closed King's Indian White's c4, d5 and e4 attack b5, c6, d5, e6 and f5 across the middle, Black's e5
// only d4 and f4: more queenside and central space for White (2 vs 0, 4 vs 2), kingside even (f5 vs f4). With only
// rooks and minor pieces left the room is not counted (SF 15's threshold)
const kid = 'r1bq1rk1/pppnn1bp/3p2p1/3Pp3/2P1P3/2N5/PP2BPPP/R1BQNRK1 w - - 0 1';
assert.deepEqual(space(pos(kid).board, 'white').map(f => word(f)), ['more queenside space', 'more central space']);
assert.deepEqual(space(pos(kid).board, 'black'), []);
assert.deepEqual(space(pos('r4rk1/pp2n1bp/3p2p1/3Pp3/2P1P3/2N5/PP3PPP/R4RK1 w - - 0 1').board, 'white'), []);

// endgames. The opposition: the side NOT to move has it
const opposed = (fen: string) => (['white', 'black'] as const).filter(c => hasOpposition(pos(fen), c));
assert.deepEqual(opposed('4k3/8/4K3/4P3/8/8/8/8 b - - 0 1'), ['white']); // the e6 king wins: Black must let it to d7 or f7
assert.deepEqual(opposed('8/8/4k3/8/4K3/4P3/8/8 w - - 0 1'), ['black']); // the pawn is blocked by its own king: drawn
assert.deepEqual(opposed('8/8/4k3/8/4K3/4P3/8/8 b - - 0 1'), ['white']);
assert.deepEqual(opposed('8/8/8/2k1K3/8/3p4/3P4/8 w - - 0 1'), ['black']); // along a rank
assert.deepEqual(opposed('8/8/4k3/8/4K3/8/4P3/8 w - - 0 1'), []); // e2-e3 passes the move back
assert.deepEqual(opposed('8/8/4k3/8/3PK3/8/8/8 w - - 0 1'), []); // d4-d5+ is there
assert.deepEqual(opposed('8/8/4k3/4p3/4K3/4P3/8/8 b - - 0 1'), []); // a pawn between the kings
assert.deepEqual(opposed('8/8/2k5/8/4K3/4P3/8/8 w - - 0 1'), []); // diagonal
assert.deepEqual(opposed('8/4k3/8/8/8/4K3/4P3/8 w - - 0 1'), []); // distant
assert.deepEqual(opposed('8/8/4k3/8/4K3/8/8/8 w - - 0 1'), []); // no pawns: nothing to fight for
assert.deepEqual(opposed('8/8/4k3/8/4K3/3pP3/8/8 w - - 0 1'), []); // Kxd3 is a free move
assert.deepEqual(opposed('8/8/4k3/8/4K3/4P3/7n/8 w - - 0 1'), []); // not a pawn ending
assert.deepEqual(opposed('7k/5K2/7P/8/8/8/8/8 b - - 0 1'), []); // not facing each other
assert.deepEqual(opposed('8/3k1K2/4P3/8/8/8/8/8 b - - 0 1'), []); // the pawn's check moves the king
assert.deepEqual(opposed('k7/P7/K7/8/8/8/8/8 b - - 0 1'), []); // stalemate
assert.deepEqual(labels('4k3/8/3K4/4P3/8/8/8/8 w - - 0 1', 'd6e6'), ['your opposition (the other king must give way)']);
assert.deepEqual(labels('8/8/3k4/8/4K3/4P3/8/8 b - - 0 1', 'd6e6'), ["opp's opposition (the other king must give way)"]);
assert.deepEqual(labels('4k3/8/3K4/4P3/8/8/8/8 w - - 0 1', 'd6d5'), []);
assert.deepEqual(imbalances(pos('4k3/8/4K3/4P3/8/8/8/8 b - - 0 1')), { yours: null, opponents: ['passed e-pawn', 'opposition (the other king must give way)', 'king nearer the centre'], both: null });

// a king two steps nearer the centre, where the centre matters
const nearer = (fen: string) => (['white', 'black'] as const).filter(c => kingNearerCentre(pos(fen).board, c));
assert.deepEqual(nearer('8/pp3ppp/8/3k4/8/8/PP3PPP/6K1 w - - 0 1'), ['black']);
assert.deepEqual(nearer('r7/pp3ppp/8/4k3/8/8/PP3PPP/R5K1 w - - 0 1'), ['black']);
assert.deepEqual(nearer('8/pp2kppp/8/8/8/8/PP3PPP/6K1 w - - 0 1'), []); // one step nearer only
assert.deepEqual(nearer('8/5ppp/8/3k4/8/8/5PPP/6K1 w - - 0 1'), []); // all the pawns on one wing: the g1 king is where it is needed
assert.deepEqual(nearer('2q5/pp3ppp/8/3k4/8/8/PP3PPP/1Q4K1 w - - 0 1'), []); // with queens on it is a target
assert.deepEqual(nearer('r1b2r2/pp3ppp/8/3k4/8/8/PP3PPP/R1B2RK1 w - - 0 1'), []); // three pieces a side: no endgame yet
assert.deepEqual(nearer('8/8/8/3k4/8/8/8/R5K1 w - - 0 1'), []); // no pawns

// a rook behind a passed pawn, Tarrasch's rule, with the a-pawn of Alekhine-Capablanca 1927 as the model
const behind = (fen: string, sq: string) => { const b = pos(fen).board, s = parseSquare(sq)!; return rookBehind(b, s, b.getColor(s)!).map(f => word(f)); };
assert.deepEqual(behind('8/1r3pk1/6p1/P6p/7P/6P1/5P2/R5K1 w - - 0 1', 'a1'), ['rook behind its own passed a-pawn']);
assert.deepEqual(behind('r7/5pk1/6p1/P6p/7P/6P1/5P2/R5K1 w - - 0 1', 'a8'), []); // in front of it
assert.deepEqual(behind('8/5pk1/6p1/P6p/7P/6P1/r4P2/1R4K1 w - - 0 1', 'a2'), ['rook behind the enemy passed a-pawn']);
assert.deepEqual(behind('8/5pk1/6p1/7p/p6P/6P1/5P2/R5K1 w - - 0 1', 'a1'), []); // in front of a black pawn
assert.deepEqual(behind('r7/5pk1/6p1/7p/p6P/6P1/5P2/6K1 w - - 0 1', 'a8'), ['rook behind its own passed a-pawn']);
assert.deepEqual(behind('8/5pk1/6p1/P6p/7P/N5P1/5P2/R5K1 w - - 0 1', 'a1'), []); // a knight in between
assert.deepEqual(behind('8/1p3pk1/6p1/P6p/7P/6P1/5P2/R5K1 w - - 0 1', 'a1'), []); // not passed: the b7 pawn covers a6
assert.deepEqual(behind('3q4/5pk1/6p1/P6p/7P/6P1/5P2/R2Q2K1 w - - 0 1', 'a1'), []); // not an endgame
// on a move: only when the rook gets behind the pawn, not when it stays there
assert.deepEqual(labels('8/1r3pk1/6p1/P6p/7P/6P1/5P2/1R4K1 w - - 0 1', 'b1a1'), ['rook behind its own passed a-pawn']);
assert.deepEqual(labels('8/1r3pk1/6p1/P6p/7P/6P1/5P2/R5K1 w - - 0 1', 'a1a4'), []);

// the known draw with a rook pawn: the lone king at the corner, against no bishop or one that does not cover it
const draw = (fen: string) => { const f = cornerDraw(pos(fen).board); return f && word(f); };
const wrong = 'known draw: the lone king holds the corner h8 against the h-pawn and the wrong bishop';
assert.equal(draw('7k/8/5K2/7P/8/3B4/8/8 w - - 0 1'), wrong);
assert.equal(draw('8/6k1/8/5K1P/8/3B4/8/8 b - - 0 1'), wrong); // next to the corner is enough
assert.equal(draw('k7/8/1K6/P7/8/8/8/8 w - - 0 1'), 'known draw: the lone king holds the corner a8 against the a-pawn');
assert.equal(draw('8/8/8/8/p7/2b5/3k4/1K6 w - - 0 1'), null); // a1 is dark, and so is the c3 bishop: the right one
assert.equal(draw('8/8/8/8/p7/3b4/3k4/1K6 w - - 0 1'), 'known draw: the lone king holds the corner a1 against the a-pawn and the wrong bishop');
assert.equal(draw('7k/8/5K2/7P/8/4B3/8/8 w - - 0 1'), null); // the right bishop
assert.equal(draw('8/5k2/8/5K1P/8/3B4/8/8 w - - 0 1'), null); // the king is not there yet
assert.equal(draw('6k1/8/5K2/6P1/8/8/8/8 w - - 0 1'), null); // a knight pawn
assert.equal(draw('7k/8/5K2/6PP/8/3B4/8/8 w - - 0 1'), null); // a second pawn on another file
assert.equal(draw('7k/8/5K2/7P/8/3N4/8/8 w - - 0 1'), null); // a knight can drive the king out
assert.equal(draw('7k/p7/5K2/7P/8/3B4/8/8 w - - 0 1'), null); // the king is not alone: a pawn move can spoil the stalemate
assert.deepEqual(endNotes(pos('7k/8/5K2/7P/8/3B4/8/8 w - - 0 1'), 'black'), [wrong]);
assert.ok(imbalances(pos('7k/8/5K2/7P/8/3B4/8/8 w - - 0 1')).both!.includes(wrong));
// one line trades into the draw, the other keeps the right bishop
assert.ok(leafDiff(pos('7k/8/5K2/7P/8/3B4/8/8 b - - 0 1'), pos('7k/8/5K2/7P/8/4B3/8/8 b - - 0 1'), 'white')!.only_after_alternative!.includes(wrong));

// SF 15 terms: middlegame column with all pieces on, endgame column with none, from the asking side's view, in pawns
const evalTable = ['|      Term    |    White    |    Black    |    Total    |', '|              |   MG    EG  |   MG    EG  |   MG    EG  |',
  '|     Mobility |  0.85  1.26 |  0.83  1.20 |  1.00  2.00 |', 'Final evaluation       +0.10 (white side)'];
const fakeSf15: UciLink = { until: async () => evalTable };
assert.deepEqual(await sf15Terms(fakeSf15, pos('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), 'white'), { terms: { Mobility: 0.58 }, sides: { Mobility: { yours: 0.49, theirs: -0.48 } } });
assert.deepEqual(await sf15Terms(fakeSf15, pos('4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1'), 'black'), { terms: { Mobility: -1.15 }, sides: { Mobility: { yours: 0.69, theirs: -0.73 } } });
// a table SF 15 did not fill: all 0 in a specialized endgame (KQK), and Threats and Space skipped by its lazy evaluation
// (Material + Imbalance + Pawns + piece terms far past its threshold): those terms are left out, not read as 0
const row = (t: string, ...n: number[]) => `| ${t} | ${n.length > 2 ? `${n[0].toFixed(2)} ${n[1].toFixed(2)} | ${n[2].toFixed(2)} ${n[3].toFixed(2)}` : '---- ---- | ---- ----'} | ${n.at(-2)!.toFixed(2)} ${n.at(-1)!.toFixed(2)} |`;
const zeros = ['Material', 'Imbalance', 'Pawns'].map(t => row(t, 0, 0)).concat(['Knights', 'Mobility', 'Threats', 'Space'].map(t => row(t, 0, 0, 0, 0, 0, 0)), row('Total', 0, 0));
assert.deepEqual(await sf15Terms({ until: async () => [...zeros, 'Final evaluation       +61.18 (white side)'] }, pos('6k1/8/6K1/8/8/8/8/1Q6 w - - 0 1'), 'white'), { terms: {}, sides: {} });
const lazy = [row('Material', 12, 12), row('Imbalance', 0, 0), row('Pawns', 0, 0), row('Mobility', 0.5, 0.5, 0.1, 0.1, 0.4, 0.4),
  ...['Threats', 'Space'].map(t => row(t, 0, 0, 0, 0, 0, 0)), row('Total', 12.4, 12.4), 'Final evaluation       +7.00 (white side)'];
assert.deepEqual(Object.keys((await sf15Terms({ until: async () => lazy }, pos('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), 'white')).terms), ['Material', 'Imbalance', 'Pawns', 'Mobility', 'Total']);

// the leaf: the last quiet position in the first plies, before an exchange; a line that is all captures falls back to its end
const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
assert.deepEqual(lineToLeaf(pos(start), sanToUci(start, ['e4', 'd5', 'exd5', 'Qxd5'])).leafSans, ['1.e4', 'd5']);
const afterD5 = 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2';
assert.deepEqual(lineToLeaf(pos(afterD5), sanToUci(afterD5, ['exd5', 'Qxd5'])).leafSans, ['2.exd5', 'Qxd5']);
const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
assert.deepEqual(lineToLeaf(pos(afterE4), sanToUci(afterE4, ['e5', 'Nf3', 'Nc6'])).leafSans, ['1...e5', '2.Nf3', 'Nc6']);
// 16.Bxc5 Ba6 17.d4 leaves the c5 bishop to be taken back by 17...dxc5: no quiet position there, so the line's end serves
const d24 = '2rqr1k1/pb3ppp/3p1n2/1pn1p3/2P1P3/B2P2P1/P1Q1NPBP/1R3RK1 b - - 0 15';
assert.deepEqual(lineToLeaf(pos(d24), sanToUci(d24, ['bxc4', 'Bxc5', 'Ba6', 'd4', 'dxc5', 'dxe5'])).leafSans, ['15...bxc4', '16.Bxc5', 'Ba6', '17.d4', 'dxc5', '18.dxe5']);
// boards Stockfish 19 refuses (33 pieces; 8 pawns and a second queen) are refused here; two bishops on one colour are fine
for (const fen of ['rnbqkbnr/pppppppp/8/8/4N3/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', '4k3/8/8/8/8/8/PPPPPPPP/QQ2K3 w - - 0 1']) assert.throws(() => position(fen));
assert.ok(position('4k3/8/8/8/8/B1B5/PPPPPPPP/4K3 w - - 0 1'));
// mates of different length are never about equal; the same mate is
const mates = (p: string, a: string, gap: number) => aboutEqual({ latest_sf_gap: gap, played: { latest_sf_eval: p }, alternative: { latest_sf_eval: a } });
assert.deepEqual([mates('gets mated in 1', 'gets mated in 2', 0.01), mates('mates in 2', 'mates in 2', 0), mates('+0.10', '+0.30', 0.2)], [false, true, true]);

// MultiPV lines: the real end of a 2M-node MultiPV 2 search (quiet-132 0fm0O2a2-19b). At depth 22 Nf5 and g6 swap and
// the search stops with line 2 only a bound, so the last exact line 2 is depth 21's Nf5, line 1's move again. The two
// lines then come from depth 21, the last iteration both finished; with no repeat each keeps its last exact line
const multipv = [
  'info depth 20 seldepth 31 multipv 1 score cp -6 nodes 1404887 nps 1371959 hashfull 25 time 1024 pv e7f5 d6c5 g7g6 a1f1 h7h5 h3f3 g8g7 e3e4 d5e4 d3e4 h5h4 f3f4 e8h8 f1f2 a8c8 e4b7 d8c7 b7a6 c8a8 a6b5 a8a2 b5e2 a2a1 f2f1 a1f1 f4f1 c7b7',
  'info depth 20 seldepth 32 multipv 2 score cp -7 nodes 1404887 nps 1371959 hashfull 25 time 1024 pv g7g6 d6e7 d8e7 h3f3 e8f8 f3f6 a8c8 d3d2 e7c7 a1f1 c7c2 d2f2',
  'info depth 21 seldepth 33 multipv 1 score cp -2 nodes 1735936 nps 1384318 hashfull 32 time 1254 pv g7g6 d6e7 e8e7 h3f3 e7c7 f3f6 a8c8 a1f1 d8e8 d3a3 c7c1 a3a6 c1f1 f6f1 c8a8 a6d6 a8a2 d6b4 h7h5',
  'info depth 21 seldepth 30 multipv 2 score cp -5 nodes 1735936 nps 1384318 hashfull 32 time 1254 pv e7f5 d6c5 g7g6 a1f1 h7h5 h3f3 g8g7 f3f4 e8h8 h2h3 h5h4 f4g4 h8h5 f1f4 d8a5 e3e4 a5e1 g1h2',
  'info depth 22 seldepth 33 multipv 1 score cp 0 nodes 2000196 nps 1396784 hashfull 40 time 1432 pv e7f5 d6c5 g7g6 a1f1 h7h5 h3f3 g8g7 f3f4 e8h8 h2h3 h5h4 e3e4 d5e4 d3e4 a6a5 e4b7 a8b8 b7a7 b8a8',
  'info depth 22 seldepth 27 multipv 2 score cp -4 upperbound nodes 2000196 nps 1396784 hashfull 40 time 1432 pv g7g6 d6e7',
];
assert.deepEqual(pickInfos([...multipv, 'bestmove e7f5 ponder d6c5']), multipv.slice(2, 4));
assert.deepEqual(pickInfos(multipv.slice(0, 4)), multipv.slice(2, 4));
assert.deepEqual(pickInfos([multipv[0], multipv[1], multipv[5]]), multipv.slice(0, 2));

// deeper read: a claim survives only if every check holds; the survivors go in after the pawn plan, in words
const cSheet = {
  fen: start, side_to_move: 'White', pawn_plan_only_in_better_line: null, latest_sf_gap: 0.5,
  played: { move: 'e4', latest_sf_eval: '+0.30', cp: 30, line_with_evals: '1. you e4 (+0.30) 1... opp e5 (+0.30)', explained_fen: null },
  alternative: { move: 'd4', latest_sf_eval: '+0.80', cp: 80, line_with_evals: '1. you d4 (+0.30) 1... opp d5 (+0.30)', explained_at_position_after: '1.d4 d5', explained_fen: 'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq d6 0 2' },
} as FullFactSheet; // partial: only what the checks and prompts below read
const claims: ConceptClaim[] = [
  { concept: 'centre', claim: 'd4 takes the centre.', checks: [
    { pos: 'better:1', op: 'piece_on', args: { square: 'd4' }, expect: 'white pawn' },
    { pos: 'played:1', op: 'piece_on', args: { square: 'd4' }, expect: 'empty' },
    { pos: 'better_leaf', op: 'attackers', args: { square: 'e5', side: 'white' }, expect: { min: 1 } }] },
  { concept: 'wrong', claim: 'x', checks: [{ pos: 'start', op: 'piece_on', args: { square: 'd4' }, expect: 'white pawn' }] },
  { concept: 'broken', claim: 'y', checks: [{ pos: 'start', op: 'attacks', args: { from: 'e4', to: 'e5' }, expect: true }] },
];
const v = verify(cSheet, claims);
assert.deepEqual(v.map(c => [c.verified, c.contrast]), [[true, true], [false, false], [false, false]]);
// checks that cannot be answered fail instead of passing vacuously
const one = (fen: string, k: Omit<Check, 'pos'>) => verify({ ...cSheet, fen }, [{ concept: 'c', claim: 'c', checks: [{ pos: 'start', ...k }] }])[0].checks[0];
assert.ok(one(start, { op: 'legal_moves', args: { square: 'g8' }, expect: 0 }).error); // black knight, white to move
assert.ok(one(start, { op: 'passed', args: { square: 'g1' }, expect: true }).error); // not a pawn
const doubled = '4k3/8/8/4P3/4P3/8/8/4K3 w - - 0 1';
assert.deepEqual([one(doubled, { op: 'passed', args: { square: 'e5' }, expect: true }).ok, one(doubled, { op: 'passed', args: { square: 'e4' }, expect: false }).ok], [true, true]);
assert.ok(one(start, { op: 'file_state', args: { file: 'E' }, expect: 'closed' }).ok);
assert.ok(one(start, { op: 'file_state', args: { file: 'z' }, expect: 'open' }).error);
assert.ok(one(start, { op: 'pawns_on_colour', args: { side: 'white', colour: 'white' }, expect: 4 }).error);
assert.ok(verify(cSheet, [{ concept: 'c', claim: 'c', checks: [{ pos: 'played_leaf', op: 'piece_on', args: { square: 'e4' }, expect: 'white pawn' }] }])[0].checks[0].error);
// @ts-expect-error: deliberate bad input, a null claim and checks that are no list
assert.deepEqual(verify(cSheet, [null, { concept: 'c', checks: 'x' }]).map(c => c.verified), [false, false]);
// sides render the same whatever their case
assert.deepEqual(render(cSheet, verify(cSheet, [{ concept: 'k', claim: 'k', checks: [{ pos: 'start', op: 'king_square', args: { side: 'White' }, expect: 'e1' }] }]))![0].checked, ['now, before your move: your king on e1']);
// every board check, once: its value on a board and its wording on the sheet. A row with no case here fails.
const rows: Record<string, [fen: string, args: CheckArgs, value: CheckValue, words: string]> = {
  piece_on: [start, { square: 'e7' }, 'black pawn', "e7: opp's pawn"],
  attacks: [start, { from: 'g1', to: 'f3' }, true, 'the piece on g1 attacks f3: yes'],
  attackers: [start, { square: 'f6', side: 'black' }, 3, "opp's pieces attacking f6: 3"], // the g8 knight and two pawns
  defenders: [start, { square: 'e2' }, 4, 'defenders of the piece on e2: 4'],
  piece_squares: [start, { square: 'g1' }, 2, 'the piece on g1 reaches 2 squares'], // f3 and h3; e2 is its own pawn's
  pawn_can_ever_attack: [start, { square: 'e5', side: 'black' }, true, "a pawn of the opponent's can still ever attack e5: yes"],
  outpost: [start, { square: 'e5', side: 'white' }, false, 'e5 is an outpost for you: no'],
  pawns_on_colour: [start, { side: 'black', colour: 'light' }, 4, "opp's pawns on light squares: 4"],
  file_state: [doubled, { file: 'e' }, 'semi-open for black', "e-file: semi-open for opp's rooks"],
  ray_clear: [start, { from: 'a1', to: 'a8' }, false, 'nothing stands between a1 and a8: no'],
  passed: [doubled, { square: 'e5' }, true, 'the pawn on e5 is passed: yes'],
  king_square: [start, { side: 'black' }, 'e8', "opp's king on e8"],
  undeveloped_minors: [start, { side: 'white' }, 4, 'your knights and bishops still on their starting squares: 4'],
  material: [start, { side: 'white' }, 39, 'your material: 39'],
  route: [start, { from: 'g1', to: 'e5' }, 2, 'the piece on g1 can reach e5 in 2 moves, the other pieces standing still'],
  legal_moves: [start, { square: 'g1' }, 2, 'the piece on g1 has 2 legal moves'],
};
assert.deepEqual(Object.keys(rows).sort(), Object.keys(CHECKS).sort());
for (const [op, [fen, args, value, words]] of Object.entries(rows)) {
  const k = one(fen, { op, args, expect: value });
  assert.ok(k.ok, `${op}: ${k.error ?? JSON.stringify(k.value)}`);
  assert.equal(render({ ...cSheet, fen }, [{ verified: true, checks: [k] } as Verified])![0].checked[0], `now, before your move: ${words}`);
}
assert.match(one(start, { op: 'toString', args: {}, expect: 'x' }).error!, /unknown op/);
// the proposer and the planner are told of every row, and of nothing that is not a row; route is the planner's alone
const told = (prompt: string) => [...prompt.matchAll(/^- ([a-z_]+) \{/gm)].map(m => m[1]).sort();
assert.deepEqual(told(PLANNER), Object.keys(CHECKS).sort());
assert.deepEqual(told(PROPOSER), Object.keys(CHECKS).filter(op => op !== 'route').sort());
// the rule picker gets the proposer's check rows word for word, and every rule of the pool, with
// the plan sheet's position names; the pool has the 231 rules stage 0 tested plus 6 Workbook rules, unique ids and no source
const rowLines = (prompt: string) => prompt.split('\n').filter(l => /^- [a-z_]+ \{/.test(l));
assert.deepEqual(rowLines(PLAN_PICKER), rowLines(PROPOSER));
assert.ok(PLAN_PICKER.includes('"best_leaf"') && !PLAN_PICKER.includes('"better_leaf"'));
assert.ok(RULE_POOL.length > 0 && RULE_POOL.length <= 237 && new Set(RULE_POOL.map(r => r.id)).size === RULE_POOL.length);
assert.ok(!/flores/i.test(JSON.stringify(RULE_POOL)) && RULE_POOL.every(r => PLAN_PICKER.includes(`\n${r.id}: ${r.rule}\n`)));
// the claim list is found past brackets in the reasoning; no list at all is told apart from an empty one
assert.deepEqual(claimsIn('The sheet says [takes pawn]. Claims:\n[{"concept": "a"}]\nDone [ok].'), [{ concept: 'a' }]);
assert.deepEqual([claimsIn('none [here]'), claimsIn('[]')], [null, []]);
assert.match(v[2].checks[0].error!, /no piece on e4/);
assert.deepEqual(render(cSheet, v), [{ concept: 'centre', claim: 'd4 takes the centre.', checked: [
  'after 1.d4: d4: your pawn', 'after 1.e4: d4: empty', 'after 1.d4 d5: your pieces attacking e5: 1'] }]);
// a sheet without the field the concepts go after fails loudly, before any LLM call
// @ts-expect-error: deliberate bad input, a sheet without the field the concepts go after
await assert.rejects(withConcepts({ fen: start }, () => assert.fail('called the LLM')), /pawn_plan_only_in_better_line/);
// a sheet that holds an earlier read's concepts (the eval's --facts on a --deep run): the proposer never sees them,
// and the new ones take their place
{
  const seen: object[] = [], again = await withConcepts({ ...cSheet,
    // @ts-expect-error: placeholder for an earlier read's concepts: only that they are replaced is tested
    verified_concepts: ['old'] }, async (system, facts) => (seen.push(facts), JSON.stringify(claims)));
  assert.deepEqual([seen[0], again.facts.verified_concepts], [cSheet, again.concepts]);
  assert.equal(again.concepts![0].concept, 'centre');
}
// the shapes Explain draws: a held idea's attacks and undefended pieces, in the position each check names, when the text
// names the squares; the opponent's in red, nothing twice, at most 4 a position
{
  const check = (pos: string, op: string, args: object, expect: string | number | boolean) => ({ pos, op, args, expect });
  const { held, concepts, facts } = await withConcepts(cSheet, async () => JSON.stringify([
    { concept: 'a', claim: 'a', checks: [check('better:1', 'attacks', { from: 'd4', to: 'e5' }, true), check('better:2', 'attacks', { from: 'd5', to: 'e4' }, true),
      check('better:1', 'attacks', { from: 'd4', to: 'd5' }, false), check('better:1', 'attacks', { from: 'd4', to: 'c5' }, true)] },
    { concept: 'b', claim: 'b', checks: [check('better:1', 'attacks', { from: 'd4', to: 'e5' }, true), check('start', 'defenders', { square: 'a1' }, 0), check('start', 'defenders', { square: 'd2' }, 4)] },
    { concept: 'does not hold', claim: 'c', checks: [check('start', 'attacks', { from: 'b1', to: 'c3' }, true), check('start', 'piece_on', { square: 'e4' }, 'white pawn')] }]));
  assert.deepEqual([held.map(c => c.concept), concepts!.length], [['a', 'b'], 2]);
  const at = (text: string) => explainShapes(facts, held, text).map(([fen, s]) => [fen.split(' ')[0], ...s]);
  assert.deepEqual(at('d4 hits e5, and d5 hits e4. The rook on a1 is loose; d2, b1, c3 are named too.'), [
    ['rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR', { orig: 'd4', dest: 'e5', brush: 'green' }],
    ['rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR', { orig: 'd5', dest: 'e4', brush: 'red' }],
    ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR', { orig: 'a1', brush: 'yellow' }]]);
  assert.deepEqual(at('Only d4 is named.'), []);
  // the player is the side to move: with Black to move, Black's piece is green and White's red
  const black = { fen: 'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 2', side_to_move: 'Black' as const };
  const both = verify(black, [{ concept: 'c', claim: 'c', checks: [check('start', 'attacks', { from: 'd5', to: 'e4' }, true), check('start', 'attacks', { from: 'd4', to: 'e5' }, true)] }]);
  assert.deepEqual(explainShapes(black, both, 'd5 e4 d4 e5')[0][1].map(s => s.brush), ['green', 'red']);
  const six = [...'abcfgh'].map(f => ({ ...held[0], checks: [{ pos: 'start', op: 'attacks', args: { from: `${f}2`, to: `${f === 'a' ? 'b' : f === 'h' ? 'g' : String.fromCharCode(f.charCodeAt(0) + 1)}3` }, expect: true, value: true, ok: true }] }));
  assert.equal(explainShapes(facts, six, 'a2 b3 b2 c3 c2 d3 f2 g3 g2 h3 h2')[0][1].length, 4);
}
// the named pawn structures: one position for each (pawns only here, the pieces are added), so none is hidden behind an
// earlier one, with plans for whichever side is to move. Turned round, it has the same ones for the other side
{
  const pawns: Record<string, string> = {
    'Hanging pawns': 'p4ppp/1p2p3/8/2PP4/8/P4PPP', 'Isolated queen pawn': 'pp3ppp/4p3/8/3P4/8/PP3PPP',
    'Carlsbad structure': 'pp3ppp/2p5/3p4/3P4/4P3/PP3PPP', 'Stonewall': 'pp3ppp/4p3/2pp4/3P1P2/2P1P3/PP4PP',
    'Sicilian with a pawn on d5': '1p3ppp/p2p4/3Pp3/8/8/PPP2PPP', 'Sicilian with a hole on d5': '1p3ppp/p2p4/4p3/4P3/8/PPP2PPP',
    'Hedgehog': '5ppp/pp1pp3/8/2P1P3/8/PP3PPP', 'Maroczy bind': 'pp2pp1p/3p2p1/8/2P1P3/8/PP3PPP',
    'Space advantage with d5 against d6 and e7': 'pp2pp1p/3p2p1/3P4/4P3/8/PP3PPP', 'Benoni structure': 'pp3p1p/3p2p1/2pP4/4P3/8/PP3PPP',
    'Symmetrical Benoni': 'pp3ppp/3p4/2pP4/2P5/8/PP3PPP', 'Closed Spanish centre': '5ppp/p2p4/1p1Pp3/2p1P3/2P5/PP3PPP',
    "King's Indian centre with an open c-file": 'pp3p1p/3p2p1/3Pp3/4P3/8/PP3PPP',
    "King's Indian centre with a pawn on c5": 'pp3p1p/3p2p1/2pPp3/2P1P3/8/PP3PPP', "King's Indian centre": 'ppp2p1p/3p2p1/3Pp3/2P1P3/8/PP3PPP',
    "King's Indian centre with e4 free for a piece": 'ppp4p/3p4/3Ppp2/2P5/8/PP3PPP', "King's Indian centre with tension": 'ppp2p1p/3p2p1/4p3/2PPP3/8/PP3PPP', "Open King's Indian centre": 'pp3p1p/2pp2p1/8/2P1P3/8/PP3PPP',
    'Fixed centre, e4 against e5, with the d-file open': 'pp3ppp/2p5/4p3/2P1P3/8/PP3PPP',
    'French structure with a backward e-pawn': 'pp4pp/4p3/3p4/3P4/8/PP3PPP', 'French structure with d4 free for a piece': 'pp3ppp/4p3/3pP3/8/8/PPP2PPP',
    'French pawn chain': 'pp3ppp/4p3/2ppP3/3P4/2P5/PP3PPP', 'Queenside space with a pawn on c5': 'pp3ppp/4p3/2Pp4/3P4/8/PP3PPP',
    'Dragon structure': 'pp2pp1p/3p2p1/8/4P3/8/PPP2PPP', 'Scheveningen structure': '1p3ppp/p2pp3/8/4P3/8/PPP2PPP',
    'Caro-Kann structure': 'pp3ppp/2p1p3/8/3P4/2P5/PP3PPP', "Slav and Queen's Gambit Accepted centre": 'pp3ppp/2p1p3/8/3P4/4P3/PP3PPP',
    "Queen's Gambit with the pawn still on c4": 'pp3ppp/2p1p3/8/2pP4/4P3/PP3PPP', 'Sicilian with pawns on d7 and e6': '1p1p1ppp/p3p3/8/4P3/8/PPP2PPP',
    'French pawn chain with a pawn on c4': 'pp3ppp/4p3/3pP3/2pP4/2P5/PP3PPP', 'Kingside majority with an advanced e-pawn': 'ppp2ppp/8/3pP3/3P4/8/PP3PPP',
    'Spanish and Philidor centre': 'ppp2ppp/3p4/4p3/3PP3/2P5/PP3PPP',
    'Grünfeld centre': 'pp2pp1p/6p1/8/3PP3/8/P4PPP', 'Queenside majority against kingside majority': 'pp3ppp/4p3/8/8/2P5/PP3PPP',
    'Italian and Spanish centre': '1pp2ppp/p2p4/4p3/4P3/2PP4/PP3PPP', 'Symmetrical centre with an open c-file': 'pp3ppp/4p3/3p4/3P4/4P3/PP3PPP',
    'Exchange French structure': 'pp3ppp/2p5/3p4/3P4/2P5/PP3PPP',
    'Open d-file, e4 against e5': 'pp3ppp/2p5/4p3/4P3/2P5/PP3PPP', 'Closed centre with a pawn on c5': 'pp3ppp/2p1p3/2Pp4/3P4/4P3/PP3PPP',
    "Queen's Gambit centre": 'pp3ppp/2p1p3/3p4/2PP4/4P3/PP3PPP', 'Closed centre, d4 against d5': 'pp3ppp/2p1p3/3p4/3P4/2P1P3/PP3PPP',
    'Closed Sicilian centre': 'pp2pp1p/3p2p1/2p5/4P3/3P2P1/PPP2P1P', 'Broad centre, d4 and e4 against d6': 'ppp2ppp/3pp3/8/3PP3/2P5/PP3PPP',
    'Half-open centre, e4 against d6': 'ppp2ppp/3p4/8/4P3/8/PPP2PPP', 'Open e-file, d4 against d6': 'ppp2ppp/3p4/8/2PP4/8/PP3PPP',
    'Open e-file, d5 against d6': 'ppp2ppp/3p4/3P4/2P5/8/PP3PPP', 'Two isolated queen pawns': 'pp3ppp/8/3p4/3P4/8/PP3PPP',
    'Open d-file': 'pp3ppp/4p3/8/8/4P3/PP3PPP', 'Open centre': 'ppp2ppp/8/8/8/8/PPP2PPP',
  };
  assert.deepEqual(Object.keys(pawns).sort(), STRUCTURES.map(s => s.name).sort());
  const swap = (s: string) => s.replace(/[a-z]/gi, c => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
  const turn = (s: string) => s.replace(/([a-h])([1-8])/g, (_, f, r) => f + (9 - r)).replace(/light|dark/g, c => (c === 'light' ? 'dark' : 'light'));
  for (const [name, p] of Object.entries(pawns)) {
    const board = `r1bqnrk1/${p}/R1BQNRK1`, back = swap(board).split('/').reverse().join('/');
    for (const [side, other] of ['wb', 'bw']) {
      const got = structurePlans(position(`${board} ${side} - - 0 1`)), round = structurePlans(position(`${back} ${other} - - 0 1`));
      // an opening's name says so when the colours are reversed, except where both sides fit and White's view is taken
      const twin = /Symmetrical centre|Exchange French|Italian/.test(name), { opening, theirs } = STRUCTURES.find(s => s.name === name)!, called = theirs && !twin ? name.replace(/([a-h])([1-8])/g, (_, f, r) => f + (9 - r)) : name;
      assert.deepEqual([got?.name, round?.name], [name, !opening || twin ? called : opening === true ? `${called}, colours reversed` : opening]);
      assert.ok(got!.plans.length, `${name}: no plan for ${side}`);
      assert.doesNotMatch(got!.idea + round!.idea + got!.plans.map(x => x.text).join(), /[{}]/);
      if (twin) continue;
      assert.deepEqual(round!.plans.map(x => turn(x.text)), got!.plans.map(x => x.text), name);
      assert.deepEqual(round!.pawns.map(p => p ^ 56).sort(), [...got!.pawns].sort(), name);
      // the idea names the sides by colour, so the same one turned round is about the other colour
      assert.equal(turn(round!.idea).replace(/White|Black/g, c => (c === 'White' ? 'Black' : 'White')), got!.idea, name);
    }
  }
  // White's c4 against d6 and e5 is a King's Indian or an English, whatever that is with colours reversed
  const called = (p: string, side = 'b') => structurePlans(position(`r1bqnrk1/${p}/R1BQNRK1 ${side} - - 0 1`))?.name;
  for (const side of ['w', 'b']) {
    assert.equal(called('ppp2p1p/3p2p1/4p3/2PPP3/6P1/PP3P1P', side), "King's Indian centre with tension");
    for (const p of ['ppp2p1p/3p2p1/4p3/2P5/3P2P1/PP2PP1P', 'pp3p1p/2pp2p1/4p3/2P1P3/3P2P1/PP3P1P']) assert.equal(called(p, side), "King's Indian centre against the English");
    assert.equal(called('pp3p1p/4p1p1/2pp4/4P3/3P2P1/PPP2P1P', side), "King's Indian Attack centre");
    assert.equal(called('pp3ppp/4p3/2pp4/3P4/2P1P3/PP3PPP', side), 'London and Colle centre');
  }
  // one pawn that the rule overlooked makes it another structure, or none of them
  for (const [p, name] of [
    ['pp1p1ppp/p3p3/8/4P3/8/PPP2PPP', 'Sicilian with pawns on d7 and e6'], ['1p3ppp/p2pp3/8/4P3/8/PPP2PPP', 'Scheveningen structure'], ['1p3ppp/p2pp3/8/3pP3/8/PPP2PPP', undefined],
    ['ppp2ppp/3p4/4p3/3PP3/8/PPP2PPP', 'Spanish and Philidor centre'], ['pp3ppp/2p5/3pP3/3P4/8/PP3PPP', 'Kingside majority with an advanced e-pawn'],
    ['pp3ppp/4p3/3pP3/2pP4/2P5/PP3PPP', 'French pawn chain with a pawn on c4'], ['pp3ppp/4p3/3pP3/3p4/8/PPP2PPP', undefined], ['pp2pp1p/3p2p1/8/3pP3/8/PPP2PPP', undefined],
  ] as const) for (const side of ['w', 'b']) assert.equal(called(p, side), name, p);
  // a centre that is Black's is named with the squares it stands on
  assert.equal(called('ppp2ppp/8/4p3/8/3P4/PPP2PPP'), 'Half-open centre, e5 against d3');
  // the text: the idea, then the plans of the side to move alone; a pawn's way starts where it stands; the plan the
  // engine's line plays comes first and says so
  const carlsbad = 'r2qr1k1/pp1nbppp/2p2n2/3p4/3P4/1PNBPN2/P1Q2PPP/R4RK1', c5 = /Free the position with c6-c5/;
  const text = (fen: string, ...lines: string[]) => structureBox(position(fen), lines)!.text;
  const whites = text(`${carlsbad} w - - 0 12`, '12. you b4 (+0.30) 12... opp Ne4 (+0.30)');
  assert.match(whites, /^### Carlsbad structure\n\nWhite has the half-open c-file [^\n]+\n\nWhite's usual plans [^\n]+\n\n- Minority attack: .* \*\*Stockfish's line plays 12\.b4\.\*\*\n/);
  assert.doesNotMatch(whites, c5);
  assert.match(text(`${carlsbad} w - - 0 12`, '12. you Rac1 (+0.30) 12... opp Ne4 (+0.30)'), /position:\n\n- Use the half-open c-file.* \*\*Stockfish's line plays 12\.Rac1\.\*\*\n- Minority/);
  const blacks = text(`${carlsbad} b - - 0 12`, '12... you c5 (+0.30) 13. opp b4 (+0.30)');
  assert.match(blacks, /\n\nBlack's usual plans [^]*Free the position with c6-c5.* \*\*Stockfish's line plays 12\.\.\.c5\./);
  assert.doesNotMatch(blacks, /Minority|b7-b5/); // no enemy pawn on b4 yet
  // the other good lines count too, where the best one plays none of it; a piece taken on arrival was a trade
  assert.match(text(`${carlsbad} w - - 0 12`, '12. you h3 (+0.30)', '12. you b4 12... opp a6'), /weak pawn there\. Stockfish likes 12\.b4 about as much as its first choice\./);
  assert.match(text(`${carlsbad} w - - 0 12`, '12. you h3 (+0.30)', '12. you a3 12... opp a6 13. you b4'), /there\. Stockfish's other line, 12\.a3, plays 13\.b4\./);
  assert.doesNotMatch(text(`${carlsbad} b - - 0 12`, '12... you Ne4 (+0.30) 13. opp Nxe4 (+0.30) 13... you dxe4 (+0.30)'), /line plays/);
  assert.match(text(`${carlsbad.replace('2p2n2/3p4/3P4', '2p5/3p4/3Pn3')} b - - 0 12`), /Put a knight on e4 and turn to the kingside\. The half-open e-file helps\. It is there already\./);
  // where the engine's line leads: another structure that stays, or this one given up; one named for a single ply is not
  const iqp = text(`${carlsbad} b - - 0 12`, '12... you c5 (+0.30) 13. opp dxc5 (+0.30) 13... you bxc5 (+0.30)');
  assert.doesNotMatch(iqp, /comes next/); // bxc5 is no move there: the line is read up to it, and dxc5 is half an exchange
  assert.match(text(`${carlsbad} b - - 0 12`, '12... you c5 (+0.30) 13. opp dxc5 (+0.30) 13... you Nxc5 (+0.30) 14. opp Rfd1 (+0.30)'),
    /\*\*What comes next:\*\* with 13\.dxc5 Stockfish's line turns this into another structure: Isolated queen pawn\. Black's d5-pawn has no neighbour/);
  // a position with none of its own gets the one the line leads to, with that one's plans and its pawns on that board
  const half = 'r2q1rk1/pp2bppp/2p1pn2/3N4/3P4/4PN2/PP3PPP/R1BQKB1R b KQ - 0 9';
  assert.match(text(half, '9... you exd5 (+0.30) 10. opp Bd3 (+0.30) 10... you Re8 (+0.30)'), /^### Carlsbad structure\n\nStockfish's line leads to this pawn structure with 9\.\.\.exd5\.\n/);
  assert.match(text(half), /^### Slav and Queen's Gambit Accepted centre/); // before the engines have run
  const tension = 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1 w - - 0 8';
  assert.equal(structureBox(position(tension)), null);
  const led = structureBox(position(tension), ['8. you cxd5 (+0.30) 8... opp exd5 (+0.30) 9. you dxc5 (+0.30) 9... opp Bxc5 (+0.30) 10. you Na4 (+0.30)'])!;
  assert.match(led.text, /^### Isolated queen pawn\n\nStockfish's line leads to this pawn structure with 9\.dxc5\.\n\nBlack's d5-pawn [^]*White's usual plans/);
  assert.deepEqual([led.shapes, led.there[0][0].split(' ')[0], led.there[0][1][0]], [[], 'r1bq1rk1/pp2bppp/2n2n2/2Pp4/8/2N1PN2/PP2BPPP/R1BQ1RK1', { orig: 'd5', brush: 'blue' }]);
  // the shapes: the pawns that make the structure circled, an arrow for each pawn break still there
  assert.deepEqual(structureBox(position(`${carlsbad} w - - 0 12`))!.shapes, [[`${carlsbad} w - - 0 12`, [...['d4', 'd5', 'c6'].map(orig => ({ orig, brush: 'blue' })),
    { orig: 'b3', dest: 'b5', brush: 'blue' }, { orig: 'e3', dest: 'e4', brush: 'blue' }]]]);
  // a plan whose pawn is gone, or cannot get past another pawn, is not given; nor one for a piece that is off the board
  const plans = (fen: string) => structurePlans(position(fen))!.plans.map(x => x.text).join('\n');
  assert.doesNotMatch(plans('r2qr1k1/pp3ppp/2p5/3p4/3P4/4P3/P4PPP/R2Q1RK1 w - - 0 20'), /Minority|knight/);
  assert.doesNotMatch(plans('r2q1rk1/pp2nppp/2n1p3/8/3P4/2p5/PP3PPP/R1BQ1RK1 w - - 0 15'), /light-squared/);
  // nor one for a piece on a square that a pawn covers: e4 here; a pawn's way names each square it has to stop on
  assert.doesNotMatch(plans('r1bqnrk1/pp3ppp/2p5/3p4/3P4/4PP2/PP4PP/R1BQNRK1 b - - 0 12'), /e4/);
  assert.match(plans("r1bqnrk1/ppp2p1p/3p2p1/3Pp3/4P3/8/PPP2PPP/R1BQNRK1 w - - 0 12"), /c2-c4-c5/);
  // no structure, or too few pieces left for its plans
  assert.equal(structureBox(position(start)), null);
  assert.equal(structurePlans(position('6k1/pp3ppp/4p3/8/3P4/8/PP3PPP/3R2K1 w - - 0 30')), null);
}
// the player's own move: as good as the best within Explain's own limit, else lichess's words; good enough to plan for while it
// costs less than a mistake, or leaves the opponent at most slightly better
{
  const c = (cp: number, best_cp: number, best_move = 'd4'): ChosenMove => ({ move: 'e4', cp, best_move, best_eval: '', best_cp, next_if_opponent_passes: null });
  assert.deepEqual([c(20, 20, 'e4'), c(0, 20), c(38, 183), c(-87, 18), c(-322, -163)].map(x => [chosenGrade(x), goodEnough(x)]),
    [['the best move', true], ['about as good as the best move', true], ['a mistake', true], ['an inaccuracy', true], ['a mistake', false]]);
}
// Find plan's deeper read: best:N / best_leaf name the plan line's positions; an idea keeps only targets its checks name
const pSheet = {
  fen: start, side_to_move: 'White', plan_kind: 'positional',
  best: { move: 'e4', latest_sf_eval: '+0.30', line_with_evals: '1. you e4 (+0.30) 1... opp e5 (+0.30) 2. you Nf3 (+0.30)', explained_at_position_after: '1.e4 e5 2.Nf3',
    explained_fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2' },
  pawn_pushes_in_line: null,
} as PlanFacts; // partial: only what the planner's checks and the closing line read
const planner = JSON.stringify([
  { concept: 'centre', claim: 'e4 takes the centre and the knight hits e5.', targets: [{ square: 'e5', kind: 'attack' }, { square: 'h7', kind: 'attack' }, { square: 'e4', kind: 'occupy' }, { square: 'e', kind: 'occupy' }],
    checks: [{ pos: 'best:1', op: 'piece_on', args: { square: 'e4' }, expect: 'white pawn' }, { pos: 'best_leaf', op: 'attacks', args: { from: 'f3', to: 'e5' }, expect: true },
      { pos: 'best_leaf', op: 'file_state', args: { file: 'e' }, expect: 'closed' }] },
  { concept: 'wrong', claim: 'x', targets: [{ square: 'd4', kind: 'occupy' }], checks: [{ pos: 'start', op: 'piece_on', args: { square: 'd4' }, expect: 'white pawn' }] }]);
const pr = await withPlan(pSheet, async (system, f, model) => (assert.deepEqual([system, model], [PLANNER, 'claude-fable-5-2']), planner)); // the default pick's ideas model
assert.deepEqual(pr.ideas, [{ concept: 'centre', claim: 'e4 takes the centre and the knight hits e5.',
  checked: ['after 1.e4: e4: your pawn', 'after 1.e4 e5 2.Nf3: the piece on f3 attacks e5: yes', 'after 1.e4 e5 2.Nf3: e-file: closed'],
  targets: [{ square: 'e5', kind: 'attack' }, { square: 'e4', kind: 'occupy' }] }]);
assert.deepEqual(Object.keys(pr.facts).slice(-2), ['verified_plan_ideas', 'pawn_pushes_in_line']);
// a reply with no idea list is told apart from one whose ideas all failed
const unread = await withPlan(pSheet, async () => 'No plan.'), noneHeld = await withPlan(pSheet, async () => '[]');
assert.deepEqual([unread.ideas, unread.read, noneHeld.ideas, noneHeld.read], [null, false, null, true]);
assert.equal(pr.read, true);
// a saved plan sheet to its plan, as the eval's --facts does: the planner, then the writer, both with their own prompt
const pCalls: string[][] = [];
const pa = await planAnswer(pSheet, async (system, f, model) => (pCalls.push([system, model]), system === PLANNER ? planner : 'Play 1.e4.'), { model: 'claude-fable-5-2' });
assert.deepEqual(pCalls, [[PLANNER, 'claude-fable-5-2'], [PLAN_SYSTEM, 'claude-fable-5-2'], [PLAN_PICKER, 'claude-fable-5-2']]); // the picked model plans, writes and picks the rule
// a pick of two models, joined by '+': the first makes the ideas call and picks the rule, the second writes
assert.deepEqual([stepModels('m1'), stepModels('m1+m2')], [{ ideas: 'm1', writer: 'm1' }, { ideas: 'm1', writer: 'm2' }]);
pCalls.length = 0;
await planAnswer(pSheet, async (system, f, model) => (pCalls.push([system, model]), system === PLANNER ? planner : 'Play 1.e4.'), { model: 'm1+m2' });
assert.deepEqual(pCalls, [[PLANNER, 'm1'], [PLAN_SYSTEM, 'm2'], [PLAN_PICKER, 'm1']]);
assert.deepEqual([pa.text, pa.ideas, pa.facts.verified_plan_ideas], ['Play 1.e4.', pr.ideas, pr.ideas]);
await assert.rejects(planAnswer(pSheet, async () => 'No plan.'), /Could not read the plan ideas in the reply/);
assert.deepEqual((await planAnswer(pSheet, async system => (system === PLAN_SYSTEM ? 'Play 1.e4.' : '[]'))).ideas, []); // no idea held: the engine's lines carry the plan
// a plan's rule line: the picker gets the writer's sheet; the line is a block of its own, before the "Also good:" line
// when the plan has one, else last. No list, a failing check or a picker that throws leaves the plan as written, a
// decline stays a decline, and a tactical plan asks no picker
{
  const [r] = RULE_POOL, rule = `Rule: ${r.rule[0].toLowerCase()}${r.rule.slice(1)}\nHere: your e4 pawn`;
  const e4 = (expect: Expect) => JSON.stringify([{ rule: r.id, kind: 'follows', here: 'your e4 pawn', checks: [{ pos: 'best:1', op: 'piece_on', args: { square: 'e4' }, expect }] }]);
  const asked: [string, object][] = [];
  const plan = async (written: string, reply: string | Error = e4('white pawn'), sheet = pSheet) => (await planAnswer(sheet, async (system, f) => {
    asked.push([system, f]);
    if (system !== PLAN_PICKER) return system === PLANNER ? planner : written;
    if (reply instanceof Error) throw reply;
    return reply;
  })).text;
  const why = 'White has more space.\n\n**Goal:** the centre.\n\n1. Push with 1.e4.\n\n**Why:** the pawn takes **e5** from the knight.';
  assert.equal(await plan(why), `${why}\n\n${rule}`);
  assert.deepEqual(asked.map(([system]) => system), [PLANNER, PLAN_SYSTEM, PLAN_PICKER]);
  assert.ok('verified_plan_ideas' in asked[2][1] && 'also_good' in asked[2][1] && !('top' in asked[2][1]));
  assert.equal(await plan(`${why}\n\n**Also good:** 1.d4 takes the centre too.\n`), `${why}\n\n${rule}\n\n**Also good:** 1.d4 takes the centre too.`);
  assert.equal(await plan('Push.\nAlso good: 1.d4.'), `Push.\n\n${rule}\n\nAlso good: 1.d4.`);
  for (const reply of [e4('empty'), 'No rule.', new Error('down')]) assert.equal(await plan(`${why}\n`, reply), why);
  assert.equal(await plan(DECLINED), DECLINED);
  asked.length = 0;
  assert.equal(await plan(why, e4('white pawn'), { ...pSheet, plan_kind: 'tactical' }), why);
  assert.deepEqual(asked.map(([system]) => system), [PLANNER, PLAN_SYSTEM]);
  await assert.rejects(plan(''), /cut off/); // no text is no plan, rule line or not
  // which pick counts: a pool rule whose checks all hold, a followed rule before a bent one; a failing check, no check, an
  // unknown id, another kind, an empty tie or one over 12 words gives no rule line
  const [a, b] = RULE_POOL, said = (r: Rule) => r.rule[0].toLowerCase() + r.rule.slice(1);
  const held = [{ pos: 'best:1', op: 'piece_on', args: { square: 'e4' }, expect: 'white pawn' }];
  const pick = (rule: string, kind = 'follows', here = 'your e4 pawn', checks: Check[] = held) => ({ rule, kind, here, checks });
  const line = async (...picks: ReturnType<typeof pick>[]) => (await plan('Fine.', JSON.stringify(picks))).replace(/^Fine\.\s*/, '') || null;
  assert.equal(await line(pick(a.id, 'bent'), pick(b.id)), `Rule: ${said(b)}\nHere: your e4 pawn`);
  assert.equal(await line(pick(a.id, 'bent')), `Rule bent: ${said(a)}\nHere: your e4 pawn`);
  assert.equal(await line(pick('Z9-999'), pick(b.id)), `Rule: ${said(b)}\nHere: your e4 pawn`); // a pick that does not count is passed over
  assert.equal(await line(pick(a.id, 'follows', ' your e4 pawn ')), `Rule: ${said(a)}\nHere: your e4 pawn`);
  assert.equal(await line(pick(a.id, 'follows', 'word '.repeat(12))), `Rule: ${said(a)}\nHere: ${'word '.repeat(12).trim()}`);
  for (const bad of [pick(a.id, 'follows', 'x', [{ ...held[0], expect: 'empty' }]), pick(a.id, 'follows', 'x', []), pick('Z9-999'), pick(a.id, 'maybe'),
    pick(a.id, 'follows', ' '), pick(a.id, 'follows', 'word '.repeat(13))])
    assert.equal(await line(bad), null);
  // a picker that never answers holds a plan for 30 seconds (here: none) from when it is written, then it goes as written
  const timeout = globalThis.setTimeout, waits: (number | string | undefined)[] = [];
  globalThis.setTimeout = ((f: () => void, ms?: number, ...args: []) => (waits.push(ms), timeout(f, 0, ...args))) as typeof timeout;
  try {
    assert.equal((await planAnswer(pSheet, async system => {
      if (system === PLANNER) return planner;
      if (system === PLAN_PICKER) return new Promise<string>(() => {});
      await new Promise(setImmediate);
      waits.push('written');
      return why;
    })).text, why);
  } finally { globalThis.setTimeout = timeout; }
  assert.deepEqual(waits, ['written', 30_000]);
}
// the board: an arrow for the first move, circles only on targets the text names, red to attack, at most 4
assert.deepEqual(planShapes(pSheet, pr.ideas, 'Play 1.e4, then hit **e5**.'),
  [{ orig: 'e2', dest: 'e4', brush: 'green' }, { orig: 'e5', brush: 'red' }, { orig: 'e4', brush: 'green' }]);
assert.deepEqual(planShapes(pSheet, pr.ideas, 'Nothing named; Ne55 is no square.'), [{ orig: 'e2', dest: 'e4', brush: 'green' }]);
const many = [{ targets: ['a3', 'b3', 'c3', 'd3', 'f3'].map(square => ({ square, kind: 'occupy' })) }] as PlanIdea[]; // partial: targets only
assert.equal(planShapes(pSheet, many, 'a3 b3 c3 d3 f3').length, 5);
// the lichess board, on a fake of lichess's page: its analysis controller, its sounds and the user tag. Each page
// function runs from the text the build script wrote into the bundle, which is the text chrome.scripting sends, so one
// that leans on a name from lichess.ts, or on a helper a build flag put into its body, fails here too.
{
  // node --run runs package.json's build script, so with the real flags; piped, so it prints only when it fails
  execFileSync(process.execPath, ['--run', 'build'], { cwd: new URL('.', import.meta.url), stdio: 'pipe' });
  /** run() on what extension/`file` ships: the page function's top-level declaration there, re-parsed as in the tab. */
  const shipped = (file: string): Run => {
    const js = readFileSync(new URL(`extension/${file}`, import.meta.url), 'utf8');
    return async (func, args) => {
      // esbuild numbers a name two modules share (readPage2): the plain name may then be the other module's function
      const found = js.match(new RegExp(`^function ${func.name}\\d*\\(.*?^}$`, 'gms')) ?? [];
      const names = found.map(f => f.split('(')[0]).join(', ') || 'none';
      assert.ok(found.length === 1 && found[0].startsWith(`function ${func.name}(`),
        `extension/${file} must hold one top-level "function ${func.name}(", found: ${names}`);
      return new Function(`return (${found[0]})`)()(...args);
    };
  };
  const other = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';
  interface FakeNode { id?: string; fen?: string; san?: string; children?: FakeNode[]; ceval?: { nodes?: number; pvs: { moves: string[] }[] } }
  interface FakeGround { drawn: (Shape | string)[] | null; setAutoShapes(shapes: (Shape | string)[]): void }
  interface FakeStudy { data?: { chapter: { id: string } }; relay?: object }
  interface FakeCtrl {
    path: string; node: FakeNode; nodeList?: FakeNode[]; chessground: FakeGround; isCevalAllowed?: () => boolean; cevalEnabled: () => boolean;
    study?: FakeStudy; ongoing: boolean | null; data?: { game: { id: string } };
    userJumpIfCan(path: string): void; playUciList(ucis: string[]): void; setChessground(c: FakeGround): void; setAutoShapes(): void;
  }
  type PageNode = NonNullable<NonNullable<Window['site']>['analysis']>['node']; // lichess.ts's TreeNode
  interface FakePageOptions { allowed?: boolean; engineOn?: boolean; study?: FakeStudy; ongoing?: boolean | null; data?: { game: { id: string } } }
  const fakePage = ({ allowed = true, engineOn = true, study, ongoing = false, data }: FakePageOptions = {}) => {
    const cg = (): FakeGround => ({ drawn: null, setAutoShapes(shapes) { this.drawn = shapes; } });
    const nodes: Record<string, FakeNode> = { '': { fen: start, children: [{ san: 'e4' }], ceval: { pvs: [{ moves: ['d2d4', 'd7d5'] }] } }, zz: { fen: other, children: [] } };
    const sounds: (string | undefined)[] = [];
    const ctrl: FakeCtrl = {
      path: '', node: nodes[''], chessground: cg(),
      isCevalAllowed: () => allowed, cevalEnabled: () => engineOn, study, ongoing, data,
      userJumpIfCan(path: string) { if (nodes[path]) [ctrl.path, ctrl.node] = [path, nodes[path]]; },
      playUciList(ucis: string[]) {
        for (const uci of ucis) {
          ctrl.path += uci;
          ctrl.node = nodes[ctrl.path] = { fen: `after ${ctrl.path}`, children: [] };
          globalThis.window.site!.sound.move!(ctrl.node as PageNode);
        }
      },
      setChessground(c: FakeGround) { ctrl.chessground = c; },
      setAutoShapes() { ctrl.chessground.setAutoShapes(['auto']); },
    };
    (globalThis as { window?: object }).window = { site: { analysis: ctrl, sound: { move: (node: FakeNode) => sounds.push(node.fen) } } };
    (globalThis as { document?: object }).document = { querySelector: (sel: string) => sel === '#user_tag' && { textContent: ' fable6 ' } };
    return { ctrl, sounds, cg };
  };
  const board = lichessBoard(shipped('panel.js'));
  // one read for both flows; lichess's top move only while lichess shows its engine
  let page = fakePage();
  assert.deepEqual(await board.read(), { fen: start, path: '', best: 'd2d4', next: 'e4', user: 'fable6', ahead: [], last: null, game: null, practice: false, history: null });
  // the game: the study chapter's id, else the game's; none on a board that is no game
  fakePage({ data: { game: { id: 'AbCd1234' } } });
  assert.equal((await board.read()).game, 'AbCd1234');
  fakePage({ data: { game: { id: 'synthetic' } } });
  assert.equal((await board.read()).game, null);
  fakePage({ data: { game: { id: 'synthetic' } }, study: { data: { chapter: { id: 'ch4pt3r1' } } } });
  assert.equal((await board.read()).game, 'ch4pt3r1');
  fakePage({ engineOn: false });
  assert.equal((await board.read()).best, undefined);
  // the rule, decided in read(): where lichess allows its engine, and it fails closed
  const refused = /does not allow its engine here \(a game in progress, or a broadcast\)/;
  fakePage({ allowed: false });
  await assert.rejects(board.read(), refused);
  delete fakePage().ctrl.isCevalAllowed;
  await assert.rejects(board.read(), refused);
  // and in a study where lichess does not allow it: computer analysis turned off, or an interactive lesson
  fakePage({ allowed: false, engineOn: false, study: {} });
  assert.deepEqual(await board.read(), { fen: start, path: '', best: undefined, next: 'e4', user: 'fable6', ahead: [], last: null, game: null, practice: false, history: null });
  // but not in a broadcast or with a game in progress; an `ongoing` that cannot be read fails closed
  for (const page of [{ study: { relay: {} } }, { study: {}, ongoing: true }, { study: {}, ongoing: null }]) {
    fakePage({ allowed: false, ...page });
    await assert.rejects(board.read(), refused);
  }
  // the same side's next two turns on the game line (first children, two and four plies on), each with its next
  // move; one with no next move is left out
  page = fakePage();
  const n5 = { id: 'ee', san: 'Bb5', fen: 'f5', children: [] }, n4 = { id: 'dd', san: 'Nc6', fen: 'f4', children: [n5] };
  const n3 = { id: 'cc', san: 'Nf3', fen: 'f3', children: [n4] }, n2 = { id: 'bb', san: 'e5', fen: 'f2', children: [n3] };
  const n1 = { id: 'aa', san: 'e4', fen: 'f1', children: [n2, { id: 'xx', san: 'c5', fen: 'side line', children: [{ san: 'Nf3' }] }] };
  Object.assign(page.ctrl, { path: '', node: { fen: start, children: [n1] } });
  assert.deepEqual((await board.read()).ahead, [{ fen: 'f2', path: 'aabb', next: 'Nf3', history: null }, { fen: 'f4', path: 'aabbccdd', next: 'Bb5', history: null }]);
  Object.assign(page.ctrl, { path: 'aa', node: n1 });
  assert.deepEqual((await board.read()).ahead, [{ fen: 'f3', path: 'aabbcc', next: 'Nc6', history: null }]);
  // the move that led here, in the position it was played in: a side line's too (never its parent's first child), with
  // the engine's top move of that position, not of this one; none at the first position or with the engine off
  const tried = { id: 'yy', san: 'd4', fen: 'tried', children: [], ceval: { pvs: [{ moves: ['a7a6'] }] } };
  const from = { id: 'aa', san: 'e4', fen: 'f1', children: [n2, tried], ceval: { nodes: NODES, pvs: [{ moves: ['g8f6', 'b1c3'] }] } }, root = { fen: start, children: [from] };
  Object.assign(page.ctrl, { path: 'aayy', node: tried, nodeList: [root, from, tried] });
  const leaf = await board.read();
  assert.deepEqual([leaf.fen, leaf.path, leaf.best, leaf.next, leaf.ahead, leaf.last],
    ['tried', 'aayy', 'a7a6', undefined, [], { fen: 'f1', path: 'aa', best: 'g8f6', next: 'd4', history: null }]);
  // that search stopped when the move was played: one shorter than the extension's own names no best
  from.ceval.nodes = NODES - 1;
  assert.deepEqual((await board.read()).last, { fen: 'f1', path: 'aa', best: undefined, next: 'd4', history: null });
  from.ceval.nodes = NODES;
  Object.assign(page.ctrl, { path: 'aa', node: from, nodeList: [root, from] });
  assert.deepEqual((await board.read()).last, { fen: start, path: '', best: undefined, next: 'e4', history: null });
  Object.assign(page.ctrl, { path: '', node: root, nodeList: [root] });
  assert.equal((await board.read()).last, null);
  page = fakePage({ engineOn: false });
  Object.assign(page.ctrl, { path: 'aayy', node: tried, nodeList: [root, from, tried] });
  assert.deepEqual((await board.read()).last, { fen: 'f1', path: 'aa', best: undefined, next: 'd4', history: null });
  // a wrong try in an interactive lesson, where lichess allows no engine
  page = fakePage({ allowed: false, engineOn: false, study: { data: { chapter: { id: 'ch4pt3r1' } } } });
  Object.assign(page.ctrl, { path: 'aayy', node: tried, nodeList: [root, from, tried] });
  const lesson = await board.read();
  assert.deepEqual([lesson.last, lesson.game], [{ fen: 'f1', path: 'aa', best: undefined, next: 'd4', history: null }, 'ch4pt3r1']);
  // the game's repetitions: 1.e4 e5, then the knights go out and back. The position after 1...e5 stands there again
  // after ply 6 (its en passant square is gone by then: no black pawn could take), so from there each spot gets the moves since 1...e5; before it, none does
  {
    const sans = ['e4', 'e5', 'Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8', 'd4'], p = pos(start);
    const nodes: Required<Pick<FakeNode, 'id' | 'fen' | 'children'>>[] & FakeNode[] = [{ id: '', fen: start, children: [] }];
    for (const [i, uci] of sanToUci(start, sans).entries()) {
      p.play(parseUci(uci)!);
      nodes.push({ id: String(i + 10), san: sans[i], fen: makeFen(p.toSetup()), children: [] });
      nodes[i].children.push(nodes[i + 1]);
    }
    const readAt = async (n: number) => {
      page = fakePage();
      Object.assign(page.ctrl, { path: nodes.slice(1, n + 1).map(x => x.id).join(''), node: nodes[n], nodeList: nodes.slice(0, n + 1) });
      return board.read();
    };
    const since = (n: number) => ({ fen: nodes[2].fen, sans: sans.slice(2, n) });
    const five = await readAt(5), six = await readAt(6), eleven = await readAt(11);
    assert.deepEqual([five.history, five.ahead.map(a => a.history), five.last!.history], [null, [since(7), since(9)], null]);
    assert.deepEqual([six.history, six.ahead.map(a => a.history), six.last!.history], [since(6), [since(8), since(10)], null]);
    assert.deepEqual([eleven.history, eleven.last!.history], [null, since(10)]); // a pawn move ends it
  }
  fakePage();
  delete globalThis.window.site!.analysis;
  await assert.rejects(board.read(), /Open a lichess analysis board or study/);
  // a line: back to the position that was read, the moves played from there, one sound for the last, sounds restored
  page = fakePage();
  page.ctrl.userJumpIfCan('zz');
  const soundMove = globalThis.window.site!.sound.move;
  await board.play(start, '', ['e2e4', 'e7e5']);
  assert.equal(page.ctrl.path, 'e2e4e7e5');
  assert.deepEqual(page.sounds, ['after e2e4e7e5']);
  assert.equal(globalThis.window.site!.sound.move, soundMove);
  await assert.rejects(board.play('8/8/8/8/8/8/8/8 w - - 0 1', '', ['e2e4']), /Could not go back to the explained position/);
  // no moves: the board only goes to the position (the about-equal verdict's Find plan)
  page = fakePage();
  await board.play(other, 'zz', []);
  assert.equal(page.ctrl.path, 'zz');
  assert.deepEqual(page.sounds, []);
  // punish: the losing move is played, the board turned only when the side to move is not at the bottom, and practice
  // started on that position; the next play() ends it first and turns the board back, however the player left it
  for (const bottom of ['white', 'black']) for (const left of [false, true]) {
    page = fakePage();
    const c = Object.assign(page.ctrl, {
      practice: undefined as object | undefined, side: bottom,
      bottomColor: () => c.side, flip: () => { c.side = c.side === 'white' ? 'black' : 'white'; },
      redraw: () => { c.shown = !!c.practice; }, shown: true,
      togglePractice: (on: boolean) => { c.practice = on ? { from: c.path, bottom: c.side } : undefined; },
    });
    const list = c.playUciList;
    c.playUciList = ucis => { assert.equal(c.practice, undefined, 'moves are played with practice off'); list(ucis); c.node.fen = other; };
    assert.equal((await board.read()).practice, true);
    c.practice = {}; // one the player had running
    await board.punish(start, '', 'd2d4');
    assert.deepEqual([c.path, c.side, c.practice], ['d2d4', 'black', { from: 'd2d4', bottom: 'black' }]);
    if (left) c.practice = undefined; // ended from lichess's own menu
    await board.play(start, '', []);
    assert.deepEqual([c.path, c.side, c.practice, c.shown], ['', bottom, undefined, false]);
    c.flip(); // the player's own turn of the board stays
    await board.play(start, '', []);
    assert.notEqual(c.side, bottom);
    c.flip();
    // where lichess does not start it: an error, and the board as it was
    c.togglePractice = () => {};
    await assert.rejects(board.punish(start, '', 'd2d4'), /could not start its practice mode/);
    assert.deepEqual([c.path, c.side], ['', bottom]);
    // a study: no practice of ours, and one that is running there is the chapter's own, so a line leaves it on
    c.togglePractice = on => { c.practice = on ? {} : undefined; };
    c.study = {};
    assert.equal((await board.read()).practice, false);
    await assert.rejects(board.punish(start, '', 'd2d4'), /could not start its practice mode/);
    assert.equal(c.practice, undefined);
    c.practice = {};
    await board.play(start, '', []);
    assert.ok(c.practice);
  }
  // shapes: added to lichess's own on the position they belong to, kept when lichess rebuilds the board, then cleared
  page = fakePage();
  const arrow = { orig: 'e2', dest: 'e4', brush: 'green' };
  const circle = { orig: 'e4', brush: 'yellow' };
  // (a position is its board: the move counters may differ)
  await board.draw([[start, [arrow]], [other.replace('0 1', '7 31'), [circle]]]);
  assert.deepEqual(page.ctrl.chessground.drawn, ['auto', arrow]);
  page.ctrl.userJumpIfCan('zz');
  page.ctrl.setAutoShapes();
  assert.deepEqual(page.ctrl.chessground.drawn, ['auto', circle]);
  page.ctrl.userJumpIfCan('');
  page.ctrl.setChessground(page.cg());
  page.ctrl.setAutoShapes();
  assert.deepEqual(page.ctrl.chessground.drawn, ['auto', arrow]);
  await board.clear();
  assert.deepEqual(page.ctrl.chessground.drawn, ['auto']);
  // the background clears them when the panel closes, with its own bundle's text
  await board.draw([[start, [arrow]]]);
  await lichessBoard(shipped('background.js')).clear();
  // the move list: one style rule, which holds only while lichess's practice box is on the page, gone when shown again
  const styles: { id?: string; textContent?: string; remove(): void }[] = [];
  Object.assign(globalThis.document, { getElementById: (id: string) => styles.find(s => s.id === id), head: { append: (s: typeof styles[0]) => styles.push(s) },
    createElement: () => { const s = { remove: () => void styles.splice(styles.indexOf(s), 1) }; return s; } });
  await board.hide(true);
  await board.hide(true);
  assert.deepEqual(styles.map(s => s.textContent), ['main.analyse:has(.practice-box) .analyse__moves { visibility: hidden; }']);
  await lichessBoard(shipped('background.js')).hide(false);
  assert.equal(styles.length, 0);
  assert.deepEqual(page.ctrl.chessground.drawn, ['auto']);
  delete (globalThis as { window?: object }).window;
  delete (globalThis as { document?: object }).document;
}
// the hold: what the panel has drawn and hidden on the lichess boards. Each fake board keeps what it shows; the fake port
// joins the panel's end to the background's
{
  const setup = () => {
    const shown: Record<number, { drawn: string; list: boolean }> = {}, log: string[] = [];
    const board = (tab: number) => {
      shown[tab] ??= { drawn: '', list: true };
      const does = (what: string, change: () => void) => async () => { log.push(`${what} ${tab}`); await gate; change(); };
      return {
        tab,
        draw: (s: BoardShapes) => does('draw', () => { shown[tab].drawn = s[0][0]; })(),
        clear: does('clear', () => { shown[tab].drawn = ''; }),
        hide: (on: boolean) => does(on ? 'hide' : 'show', () => { shown[tab].list = !on; })(),
      };
    };
    let gate: Promise<void> | undefined, ports: { heard: number[][]; drop(background?: boolean): void }[] = [];
    const connect = () => {
      if (made.broken) throw new Error('no background');
      const heard: number[][] = [], panelEnd: (() => void)[] = [], tell: ((tabs: number[]) => void)[] = [], backgroundEnd: (() => void)[] = [];
      undoOnClose({ onMessage: { addListener: f => tell.push(f) }, onDisconnect: { addListener: f => backgroundEnd.push(f) } }, board);
      // the panel closes: the background's end hears it; an idle background is stopped: only the panel's end does
      ports.push({ heard, drop: stopped => (stopped ? panelEnd : backgroundEnd).forEach(f => f()) });
      return { postMessage: (tabs: number[]) => { heard.push(tabs); tell.forEach(f => f(tabs)); }, onDisconnect: { addListener: (f: () => void) => panelEnd.push(f) } };
    };
    const at = { view: 'explain' as View, front: 1 as number | null };
    const hold = boardHold({ view: () => at.view, activeBoard: async () => at.front && board(at.front) || null, connect });
    const made = { hold, at, board, shown, log, ports, broken: false, slow: () => { let go!: () => void; gate = new Promise(r => (go = r)); return () => { gate = undefined; go(); }; } };
    return made;
  };
  const shapes = (name: string): BoardShapes => [[name, []]];
  const tick = () => new Promise(r => setTimeout(r));

  // each view draws only while it shows. Nothing drawn yet: what an earlier panel left on the board in front goes
  let t = setup();
  t.board(1);
  t.shown[1].drawn = 'left behind';
  await t.hold.draw('explain', t.board(1), null);
  assert.deepEqual([t.shown[1].drawn, t.ports.length], ['', 0]); // and no port for nothing held
  await t.hold.draw('explain', t.board(1), shapes('E'));
  await t.hold.draw('plan', t.board(1), shapes('P')); // its view does not show
  assert.equal(t.shown[1].drawn, 'E');
  t.at.view = 'plan';
  await t.hold.viewChanged();
  assert.equal(t.shown[1].drawn, 'P');
  await t.hold.draw('plan', t.board(1), null);
  assert.equal(t.shown[1].drawn, '');
  Object.assign(t.at, { view: 'explain', front: null }); // no lichess tab in front: the board it was asked for
  await t.hold.viewChanged();
  assert.equal(t.shown[1].drawn, 'E');

  // a hunt: Explain's shapes and the move list are hidden, through a look at Plan and a new answer; then all is back
  t = setup();
  await t.hold.draw('explain', t.board(1), shapes('E'));
  await t.hold.draw('plan', t.board(1), shapes('P'));
  const started = t.hold.hunt(t.board(1));
  assert.equal(t.hold.hunting, true); // from the call on: a request that fails meanwhile must know
  await started;
  assert.deepEqual(t.shown[1], { drawn: '', list: false });
  t.at.view = 'plan';
  await t.hold.viewChanged();
  assert.deepEqual(t.shown[1], { drawn: 'P', list: false });
  t.at.view = 'explain';
  await t.hold.viewChanged();
  await t.hold.draw('explain', t.board(1), shapes('E2'));
  assert.deepEqual(t.shown[1], { drawn: '', list: false });
  await t.hold.hunt(null);
  assert.deepEqual([t.hold.hunting, t.shown[1]], [false, { drawn: 'E2', list: true }]);
  const calls = t.log.length;
  await t.hold.hunt(null); // every line played on the board ends the hunt, if there is one
  assert.equal(t.log.length, calls);

  // a new request ends the hunt: its old shapes are never drawn again on the way
  await t.hold.hunt(t.board(1));
  t.log.length = 0;
  t.hold.hunt(null);
  await t.hold.draw('explain', t.board(1), null);
  assert.deepEqual([t.log.filter(l => l.startsWith('draw')), t.shown[1]], [[], { drawn: '', list: true }]);

  // calls while a slow change runs: one change at a time, and the last call wins
  t = setup();
  await t.hold.draw('explain', t.board(1), shapes('E'));
  let go = t.slow();
  const all = [t.hold.hunt(t.board(1)), t.hold.hunt(null)];
  await tick();
  all.push(t.hold.hunt(t.board(1)), t.hold.draw('explain', t.board(1), shapes('E3')), t.hold.hunt(null));
  await tick();
  assert.ok(t.log.length <= 3, 'later changes wait'); // the first draw, then one change
  go();
  await Promise.all(all);
  assert.deepEqual(t.shown[1], { drawn: 'E3', list: true });

  // the background knows of a tab before anything changes there: the panel may close halfway
  t = setup();
  go = t.slow();
  const hiding = t.hold.hunt(t.board(1)), again = t.hold.hunt(t.board(1)).then(() => t.shown[1].list);
  await tick();
  assert.deepEqual([t.ports[0].heard, t.shown[1].list], [[[1]], true]);
  go();
  await hiding;
  assert.equal(await again, false); // the same hunt asked for twice: both wait for it
  await t.hold.hunt(t.board(2)); // a hunt that moves to another board
  assert.deepEqual([t.shown[1].list, t.shown[2].list, t.ports[0].heard.at(-1)], [true, false, [2]]);

  // two boards: the answer of another tab moves the shapes there; both tabs are undone when the panel closes
  t = setup();
  t.board(3);
  t.shown[3] = { drawn: "another panel's", list: false };
  await t.hold.draw('explain', t.board(1), shapes('E'));
  await t.hold.draw('explain', t.board(2), shapes('E'));
  assert.deepEqual([t.shown[1].drawn, t.shown[2].drawn], ['', 'E']);
  await t.hold.draw('explain', t.board(2), null); // cleared where it was drawn, not on the board in front
  assert.equal(t.shown[2].drawn, '');
  t.log.length = 0;
  await t.hold.draw('explain', t.board(2), shapes('E'));
  await t.hold.draw('explain', t.board(2), shapes('E2'));
  assert.deepEqual(t.log, ['draw 2', 'draw 2']); // new shapes replace the old ones there
  await t.hold.hunt(t.board(1));
  await t.hold.draw('plan', t.board(2), shapes('P'));
  t.at.view = 'plan';
  await t.hold.viewChanged();
  assert.deepEqual([t.shown[1], t.shown[2]], [{ drawn: '', list: false }, { drawn: 'P', list: true }]);
  t.ports[0].drop();
  await tick();
  assert.deepEqual(t.shown, { 1: { drawn: '', list: true }, 2: { drawn: '', list: true }, 3: { drawn: "another panel's", list: false } });
  assert.equal(t.ports.length, 1);

  // an idle background is stopped: the panel connects again and says what it holds, unless it holds nothing
  t = setup();
  await t.hold.draw('explain', t.board(1), shapes('E'));
  t.ports[0].drop(true);
  assert.deepEqual(t.ports.map(p => p.heard.at(-1)), [[1], [1]]);
  assert.equal(t.shown[1].drawn, 'E');
  await t.hold.draw('explain', t.board(1), null);
  assert.deepEqual(t.ports[1].heard.at(-1), []);
  t.ports[1].drop(true);
  assert.equal(t.ports.length, 2);

  // a tab closed meanwhile: its error is logged, and the other board still gets its shapes
  const { error } = console, logged: unknown[] = [];
  console.error = e => logged.push(e);
  const closed = async () => { throw new Error('No tab with id: 4'); };
  await t.hold.draw('explain', { ...t.board(4), clear: closed }, shapes('E'));
  await t.hold.draw('explain', t.board(1), shapes('E'));
  assert.equal(t.shown[1].drawn, 'E');
  await t.hold.hunt({ ...t.board(4), hide: closed });
  await t.hold.hunt(null);
  await t.hold.draw('explain', { ...t.board(4), clear: closed }, shapes('E'));
  go = t.slow();
  let shown = false;
  const drawn = t.hold.draw('explain', t.board(1), shapes('E')).then(() => (shown = true));
  await tick();
  assert.equal(shown, false); // it still waits for the board that is there
  go();
  await drawn;
  console.error = error;
  assert.deepEqual([logged.map(String), t.shown[1].drawn], [Array(4).fill('Error: No tab with id: 4'), 'E']);

  // no connection to the background: that change fails, not the ones after it
  t = setup();
  t.broken = true;
  await assert.rejects(t.hold.draw('explain', t.board(1), shapes('E')), /no background/);
  t.broken = false;
  await t.hold.draw('explain', t.board(1), shapes('E'));
  assert.equal(t.shown[1].drawn, 'E');
}
// a compared move the player may punish: it hands over the game; not one from a won, lost or level position to another
assert.deepEqual([[100, -300], [300, -10000], [733, 315], [-400, -900], [30, -30], [-100, -150]].map(([before, after]) => punishable(before, after)),
  [true, true, false, false, false, false]);
// one Messages API call: the system prompt, the sheet as the user message, the reply's text
let sent!: Record<string, unknown>;
globalThis.fetch = (async (url, { body }: RequestInit) => ((sent = JSON.parse(body as string)),
  Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Fine.' }] }))) as typeof fetch;
assert.equal(await anthropic(PROPOSER, cSheet, 'key', 'claude-opus-5-6'), 'Fine.');
const cached = (text: string) => [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];
assert.deepEqual([sent.model, sent.system, sent.messages], ['claude-opus-5-6', cached(PROPOSER), [{ role: 'user', content: JSON.stringify(cSheet, null, 1) }]]);
// prompt caching: with depth on, the proposer's prompt and then the explainer's go as one cached block each
{
  const seen: unknown[] = [];
  globalThis.fetch = (async (url, { body }: RequestInit) => (seen.push(JSON.parse(body as string).system), Response.json({ stop_reason: 'end_turn',
    content: [{ type: 'text', text: seen.length === 1 ? JSON.stringify(claims) : 'Fine.' }] }))) as typeof fetch;
  const r = await answer(cSheet, llmWith('key'), { model: 'claude-opus-5-6', depth: true });
  assert.deepEqual([r.text, r.concepts!.length], ['Fine.', 1]);
  assert.deepEqual(seen, [cached(PROPOSER), cached(systemFor())]);
}
// the writer's questions: moves are played from the position, an illegal one comes back with the legal ones, a pass's
// lines are not the game's, and the limits hold. Questions asked at once share one fair-play check, and its refusal is kept
{
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', searched: string[] = [];
  const fake: UciLink = { until: async cmds => {
    const at = cmds.find(c => c.startsWith('position'));
    if (!at) return ['readyok'];
    searched.push(at);
    return ['info depth 20 multipv 1 score cp 30 nodes 1 pv e7e5 g1f3', 'bestmove e7e5'];
  } };
  let checks = 0;
  const heard: string[] = [], q = engineQuestions({ sf: fake, sf2: fake }, START, { before: async () => { checks++; }, onAsk: t => heard.push(t) });
  const [one, two] = await Promise.all([q.run({ question: 'What if e4?', moves: '1. e4' }), q.run({ question: 'Ke2?', moves: 'Ke2' })]);
  assert.deepEqual([JSON.parse(one).after, JSON.parse(one).to_move, JSON.parse(one).best_lines[0].line], ['1.e4', 'opponent', '1...e5 2.Nf3']);
  assert.match(two, /^Error: Ke2 is not legal here\. Legal moves: .*\bNf3\b/);
  assert.deepEqual([checks, heard, q.seen], [1, ['What if e4?'], [['e4'], ['e4', 'e5', 'Nf3']]]);
  assert.equal(JSON.parse(await q.run({ question: '', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6' })).to_move, 'you');
  assert.match(await q.run({ question: '', moves: 'f3 e5 g4 Qh4' }), /"checkmate: you lose"/);
  const before = q.seen.length;
  assert.match(await q.run({ question: '', moves: 'e4 pass' }).then(r => JSON.parse(r).after), /pass/);
  assert.equal(q.seen.length, before);
  for (let n = 5; n < MAX_QUESTIONS; n++) await q.run({ question: '', moves: 'd4 zz' });
  const asked = searched.length;
  assert.match(await q.run({ question: '', moves: 'e4' }), /^No questions left/);
  assert.equal(searched.length, asked);
  // the word on one position for the check of a finished text: one fair-play check for all of them, whose refusal stands
  let once = 0;
  const AFTER = pos('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  const w = engineQuestions({ sf: fake, sf2: fake }, START, { before: async () => { once++; } });
  assert.deepEqual([await w.weigh(AFTER), await w.weigh(AFTER), once], [{ cp: 30, best: 'e5' }, { cp: 30, best: 'e5' }, 1]);
  const halted = searched.length;
  await assert.rejects(engineQuestions({ sf: fake, sf2: fake }, START, { before: async () => { throw new Error('You are playing a game'); } }).weigh(pos(START)), /playing/);
  assert.equal(searched.length, halted);
  // the same tool in a request, for both companies: the model asks, reads the answers and writes; told to stop, it must
  const DONE = 'data: [DONE]\n\n';
  type Sent = { headers: Headers; url: string; body: any };
  const reqs: Sent[] = [], out = (events: object[], end = '') => new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + end, { headers: { 'content-type': 'text/event-stream' } });
  const block = (index: number, content_block: object, delta?: object) => [{ type: 'content_block_start', index, content_block }, ...delta ? [{ type: 'content_block_delta', index, delta }] : [], { type: 'content_block_stop', index }];
  const message = (blocks: object[], stop_reason: string) => out([{ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } },
    ...blocks, { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } }, { type: 'message_stop' }]);
  const call = () => message([...block(0, { type: 'thinking', thinking: '', signature: '' }, { type: 'signature_delta', signature: 'SIG' }),
    ...block(1, { type: 'tool_use', id: 'a', name: 'ask_engine', input: {} }, { type: 'input_json_delta', partial_json: '{"question":"","moves":"e4"}' })], 'tool_use');
  const says = (stop = 'end_turn') => message(block(0, { type: 'text', text: '' }, { type: 'text_delta', text: 'Fine.' }), stop);
  const chunk = (delta: object, finish_reason: string | null = null) => ({ id: 'g', object: 'chat.completion.chunk', created: 1, model: 'x', choices: [{ index: 0, delta, finish_reason }] });
  const replies = (...all: (() => Response)[]) => { reqs.length = 0; globalThis.fetch = (async (url, { headers, body }: RequestInit) => (reqs.push({ url: String(url), headers: new Headers(headers), body: JSON.parse(body as string) }), all[Math.min(reqs.length, all.length) - 1]())) as typeof fetch; };
  const run = (key: string, tool = engineQuestions({ sf: fake, sf2: fake }, START), hear?: OnText) => llmWith(key)('SYS', { a: 1 }, 'some-model', hear, tool);
  replies(call, says);
  const text: string[] = [];
  assert.equal(await run('key', undefined, t => text.push(t)), 'Fine.');
  assert.deepEqual([text, reqs.length, reqs[0].url, reqs[0].headers.get('x-api-key'), reqs[0].headers.get('user-agent')], [['Fine.'], 2, 'https://api.anthropic.com/v1/messages', 'key', null]);
  const [, thought, result] = reqs[1].body.messages;
  assert.deepEqual([thought.content[0].signature, result.content[0].tool_use_id, /1\.\.\.e5/.test(JSON.stringify(result.content))], ['SIG', 'a', true]);
  replies(() => out([chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'a', type: 'function', function: { name: 'ask_engine', arguments: '{"question":"","moves":"e4"}' } }] }), chunk({}, 'tool_calls')], DONE),
    () => out([chunk({ content: 'Fine.' }), chunk({}, 'stop')], DONE));
  assert.equal(await run('sk-or-key'), 'Fine.');
  assert.deepEqual([reqs.length, new URL(reqs[0].url).host, reqs[0].headers.get('authorization'), reqs[0].headers.has('x-api-key'), reqs[1].body.messages.at(-1).role], [2, 'openrouter.ai', 'Bearer sk-or-key', false, 'tool']);
  replies(call, call, call, says);
  assert.equal(await run('key'), 'Fine.');
  assert.deepEqual(reqs.map(r => r.body.tool_choice?.type), ['auto', 'auto', 'auto', 'none']);
  replies(call, call, call, call, says); // a model that calls it all the same
  assert.deepEqual([await run('key'), 'tools' in reqs[4].body], ['Fine.', false]);
  replies(() => says('max_tokens'));
  assert.equal(await run('key'), '');
  replies(() => says('refusal'));
  assert.equal(await run('key'), DECLINED);
  replies(() => Response.json({ type: 'error', error: { type: 'authentication_error', message: 'no' } }, { status: 401 }));
  await assert.rejects(run('key'), /Anthropic rejected the API key/);
  // a game that starts between the request and a question: the engine stays still and no answer is written
  const still = searched.length;
  replies(call, says);
  await assert.rejects(run('key', engineQuestions({ sf: fake, sf2: fake }, START, { before: async () => { throw new Error('You are playing a game on lichess'); } })), /You are playing a game/);
  assert.deepEqual([reqs.length, searched.length], [1, still]);
}
// streaming: with onText the reply comes as server-sent events, cut here at awkward bytes (mid-line, mid-event, inside
// a UTF-8 character). onText hears the text so far after each piece; thinking and the fallback block add none; the text
// returned is the unstreamed one. An error event throws and closes the connection; a refusal stop is the decline, as
// unstreamed. A stream that stops arriving says so; so does a reply that cannot be read.
{
  const parts = ['**Nf3** keeps ', 'the knight — and ', 'wins the e5 pawn.'];
  type SseEvent = [type: string, data: object];
  const sse = (events: SseEvent[]) => {
    const bytes = new TextEncoder().encode(events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join(''));
    const cuts = [...Array(Math.ceil(bytes.length / 9)).keys()].map(i => i * 9).concat(bytes.indexOf(0xe2) + 1, bytes.length).sort((a, b) => a - b);
    return new ReadableStream({ start(c) { cuts.slice(1).forEach((end, i) => c.enqueue(bytes.slice(cuts[i], end))); c.close(); }, cancel() { cancelled++; } });
  };
  let cancelled = 0;
  const delta = (index: number, delta: object): SseEvent => ['content_block_delta', { index, delta }];
  const transcript = (stop: string, mid: SseEvent[] = []): SseEvent[] => [
    ['message_start', { message: { id: 'msg', role: 'assistant', content: [] } }],
    ['content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } }],
    delta(0, { type: 'thinking_delta', thinking: '' }), delta(0, { type: 'signature_delta', signature: 'sig' }),
    ['content_block_stop', { index: 0 }],
    ['content_block_start', { index: 1, content_block: { type: 'text', text: '' } }],
    ['ping', {}], delta(1, { type: 'text_delta', text: parts[0] }), ...mid, delta(1, { type: 'text_delta', text: parts[1] }),
    ['content_block_stop', { index: 1 }],
    ['content_block_start', { index: 2, content_block: { type: 'fallback' } }], ['content_block_stop', { index: 2 }],
    ['content_block_start', { index: 3, content_block: { type: 'text', text: '' } }],
    delta(3, { type: 'text_delta', text: parts[2] }), ['content_block_stop', { index: 3 }],
    ['message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 9 } }], ['message_stop', {}]];
  let events: SseEvent[], streamedReq!: Record<string, unknown>;
  globalThis.fetch = (async (url, { body }: RequestInit) => {
    const b = JSON.parse(body as string);
    if (!b.stream) return Response.json({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: parts[0] + parts[1] },
      { type: 'fallback' }, { type: 'text', text: parts[2] }] });
    streamedReq = b;
    return new Response(sse(events), { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
  const heard: string[] = [];
  events = transcript('end_turn');
  const text = await anthropic(PROPOSER, cSheet, 'key', 'claude-opus-5-6', t => heard.push(t));
  assert.deepEqual(heard, [parts[0], parts[0] + parts[1], parts.join('')]);
  assert.equal(text, parts.join(''));
  assert.equal(text, await anthropic(PROPOSER, cSheet, 'key', 'claude-opus-5-6'));
  assert.deepEqual([streamedReq.stream, streamedReq.fallbacks, streamedReq.system], [true, 'default', cached(PROPOSER)]);
  events = transcript('end_turn', [['error', { error: { type: 'overloaded_error', message: 'Overloaded' } }]]);
  await assert.rejects(anthropic(PROPOSER, cSheet, 'key', 'claude-opus-5-6', () => {}), /Anthropic API error: Overloaded/);
  assert.equal(cancelled, 1);
  events = transcript('refusal');
  assert.equal(await anthropic(PROPOSER, cSheet, 'key', 'claude-opus-5-6', () => {}), '(the model declined to answer)');
  events = transcript('end_turn').slice(0, -2); // cut off before its stop reason: not an answer
  await assert.rejects(anthropic(PROPOSER, cSheet, 'key', 'claude-opus-5-6', () => {}), /cut off/);
  assert.equal(cancelled, 1); // a stream read to its end has nothing left to close
  globalThis.fetch = async () => new Response(new ReadableStream({ pull(c) { c.error(new Error('timed out')); } }));
  await assert.rejects(anthropic(PROPOSER, cSheet, 'key', 'claude-opus-5-6', () => {}), /stopped arriving \(timed out\)/);
  globalThis.fetch = async () => new Response('<html>');
  await assert.rejects(anthropic(PROPOSER, cSheet, 'key', 'claude-opus-5-6'), /Could not read the reply from the Anthropic API/);
  // a reply that ran out of room is no reply, streamed or not
  globalThis.fetch = (async (url, { body }: RequestInit) => JSON.parse(body as string).stream ? new Response(sse(transcript('max_tokens')))
    : Response.json({ stop_reason: 'max_tokens', content: [{ type: 'text', text: parts[0] }] })) as typeof fetch;
  for (const hear of [undefined, () => {}]) assert.equal(await anthropic(PROPOSER, cSheet, 'key', 'claude-opus-5-6', hear), '');
  // an OpenRouter key goes to OpenRouter, and only there: its own header, no anthropic-* one (a browser may not send
  // them there) and no fallbacks. Auto also gets its settings.
  const AUTO = 'openrouter/auto', claude = '~anthropic/claude-opus-latest', key = 'sk-or-v1-key';
  let sentTo!: { url: string; headers: Record<string, string>; body: Record<string, unknown> };
  let reply = () => new Response(sse(transcript('end_turn')));
  globalThis.fetch = (async (url, { headers, body }: RequestInit) => {
    sentTo = { url: String(url), headers: headers as Record<string, string>, body: JSON.parse(body as string) };
    return reply();
  }) as typeof fetch;
  for (const model of [claude, AUTO]) {
    assert.equal(await anthropic(PROPOSER, cSheet, key, model, () => {}), parts.join(''));
    assert.deepEqual([sentTo.url, sentTo.headers], ['https://openrouter.ai/api/v1/messages', { 'content-type': 'application/json', authorization: `Bearer ${key}` }]);
    const { plugins, ...body } = sentTo.body;
    assert.deepEqual(body, { model, max_tokens: 16000, output_config: { effort: 'high' }, stream: true, system: cached(PROPOSER),
      messages: [{ role: 'user', content: JSON.stringify(cSheet, null, 1) }] });
    assert.deepEqual(plugins, model === AUTO ? [{ id: 'auto-router', cost_tier: 'high',
      allowed_models: ['~anthropic/claude-opus-latest', '~openai/gpt-sol-latest'] }] : undefined);
  }
  await anthropic(PROPOSER, cSheet, 'sk-ant-key', 'claude-opus-5-6', () => {});
  assert.deepEqual([sentTo.url, sentTo.headers, sentTo.body.fallbacks, sentTo.body.plugins], ['https://api.anthropic.com/v1/messages', { 'content-type': 'application/json',
    'x-api-key': 'sk-ant-key', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'anthropic-beta': 'server-side-fallback-2026-07-01' }, 'default', undefined]);
  // its keep-alive comments are no events
  reply = () => new Response(': OPENROUTER PROCESSING\n\n: OPENROUTER PROCESSING\n\nevent: x\ndata: {"delta":{"type":"text_delta","text":"Fine."}}\n\n'
    + 'data: {"delta":{"stop_reason":"end_turn"}}\n\n');
  assert.equal(await anthropic(PROPOSER, cSheet, key, AUTO, () => {}), 'Fine.');
  // its errors name it: a status, an error body with status 200, an error on the way
  const refused = async (r: () => Response, says: RegExp, hear?: () => void) => { reply = r; await assert.rejects(anthropic(PROPOSER, cSheet, key, AUTO, hear), says); };
  const no = (message: string, status: number) => () => Response.json({ type: 'error', error: { type: 'x', message } }, { status });
  await refused(no('User not found.', 401), /^Error: OpenRouter rejected the API key\. Check it in the panel settings\.$/);
  await refused(no('This request requires more credits.', 402), /^Error: OpenRouter API error 402: This request requires more credits\.$/, () => {});
  await refused(no('Provider returned error', 200), /^Error: OpenRouter API error 200: Provider returned error$/);
  await refused(() => new Response('data: {"error":{"code":502,"message":"Provider disconnected"}}\n\n'), /^Error: OpenRouter API error: Provider disconnected$/, () => {});
}
// recent reasons: their entry goes with the facts, and the rest of the prompt stays as it is
{
  const entry = systemFor(true).match(/\n- "recent_reasons"[^]*?say so briefly\./)![0];
  assert.equal(systemFor(true).replace(entry, ''), systemFor());
}
// eval --deep gives both judges the same entry
for (const p of [JUDGE, PAIR]) assert.ok(withConceptsEntry(p).includes('"verified_concepts"'));

// a dead engine: the request it is on rejects, and so does every later one; one that died idle rejects the next request
{
  const sent: string[] = [], dead = uciEngine(l => sent.push(l));
  const on = dead.until(['go nodes 1'], l => l.startsWith('bestmove')), queued = dead.until(['isready'], l => l === 'readyok');
  await new Promise(setImmediate);
  assert.deepEqual(sent, ['go nodes 1']); // the first request is with the engine, the second waits its turn
  dead.fail(new Error('Stockfish crashed'));
  const idle = uciEngine(() => {});
  idle.fail(new Error('Stockfish crashed'));
  for (const r of await Promise.allSettled([on, queued, dead.until(['isready'], () => true), idle.until(['isready'], () => true)]))
    assert.equal((r as PromiseRejectedResult).reason?.message, 'Stockfish crashed');
  // a live one still answers
  const live = uciEngine(l => queueMicrotask(() => live.onLine(l === 'isready' ? 'readyok' : l)));
  assert.deepEqual(await live.until(['isready'], l => l === 'readyok'), ['readyok']);
}
// the writer's words for a move and a position: lichess's own marks, and one step per size of edge, from either side
assert.deepEqual([[0, -20], [0, -80], [0, -120], [0, -300], [900, 700]].map(([b, c]) => moveGrade(b, c)),
  ['playable, but not the best', 'an inaccuracy', 'a mistake', 'a blunder', 'playable, but not the best']);
assert.deepEqual([0, -29, 30, -70, 150, -200, 9995].map(cp => standing(cp)), ['about equal', 'about equal', 'you are slightly better', 'your opponent is clearly better',
  'you are much better', 'your opponent is winning', 'you are winning']);
// a writer's extra line links a move no line with evals gives, and never takes one from them
{
  const own = '1. you e4 (+0.30) 1... opp e5 (+0.30) 2. you Nf3 (+0.30)', extra = '1. you d4 1... opp e5 2. you Nf3 2... opp e4';
  assert.match(linkMoves('2.Nf3', [own, extra]), /data-line="e4 e5 Nf3"/);
  assert.match(linkMoves('2.Nf3 e4', [own, extra]), /data-line="d4 e5 Nf3 e4"/);
}
// a variation must be playable from the position, from a line on the sheet or from an earlier variation of the text
{
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', bad = (text: string) => badLines(text, start, [['e4', 'e5', 'Nf3']]).map(b => b.run);
  assert.deepEqual(bad('Play **1.e4** e5 2.Nf3 Nc6, then 3.Bb5 or 3.Bc4! Bc5. Not 1.d4 d5, and 1...c5 meets 2.Nc3. The 7th rank, move 40.'), []);
  assert.deepEqual(bad('After 1.e4 e5 2.Ke3 all falls; 1.e5 is no move, and 9.Nf3 comes from nowhere.'), ['1.e4 e5 2.Ke3', '1.e5', '9.Nf3']);
}
// what the engine says against the lines of a text: who stands better at a line's end, a mistake the text passes over, a move wrongly called one
{
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  // evals for White by the moves played, 0 for the rest; `best` is the engine's move there
  const evals: Record<string, { cp: number; best?: string }> = {};
  const set = (sans: string, cp: number, best?: string) => {
    let p = pos(start);
    for (const u of sanToUci(start, sans.split(' ').filter(Boolean))) p = play(p, u);
    evals[makeFen(p.toSetup()).split(' ')[0]] = { cp, best };
  };
  let weighed = 0;
  const weigh: Weigh = async p => { weighed++; const e = evals[makeFen(p.toSetup()).split(' ')[0]] ?? { cp: 0 }; return { cp: p.turn === 'white' ? e.cp : -e.cp, best: e.best ?? '' }; };
  const ask = (text: string, known: string[][] = []) => doubts(runsIn(text, start, known), plainText(text), start, known, weigh);
  const mend = async (text: string) => { const d = await ask(text); assert.deepEqual(d.problems, []); return resized(text, d.sizes); };
  set('e4 e5 Nf3', 110);
  assert.equal(await mend('After **1.e4 e5 2.Nf3** you are clearly better.'), 'After **1.e4 e5 2.Nf3** you are clearly better.');
  assert.equal(await mend('After **1.e4 e5 2.Nf3** you are only **slightly better**.'), 'After **1.e4 e5 2.Nf3** you are **clearly better**.');
  assert.equal(await mend('1.e4 e5 2.Nf3 leaves material level.'), '1.e4 e5 2.Nf3 leaves material level.');
  for (const wrong of ['your opponent is clearly better', 'the game is equal', 'Black is winning'])
    assert.match((await ask(`After 1.e4 e5 2.Nf3 ${wrong}.`)).problems[0], /^after "1\.e4 e5 2\.Nf3" the text says ".*", but the engine says of that position: you are clearly better$/);
  set('d4 f6', 300); set('d4', 0, 'd5');
  assert.match((await ask('Play 1.d4 f6 and go on.')).problems[0], /^in "1\.d4 f6" the move 1\.\.\.f6 is a mistake and the text does not say so: better is 1\.\.\.d5/);
  assert.deepEqual((await ask('Play 1.d4 f6? and go on.')).problems, []); // called one, and it is one
  assert.match((await ask('Do not play 1.c4.')).problems[0], /^the text calls 1\.c4 a mistake, but the engine finds it about as good/);
  weighed = 0;
  assert.deepEqual([await ask('Play 1.d4 f6 and go on.', [['d4', 'f6']]), weighed], [{ problems: [], sizes: [] }, 0]); // the engine's own line needs no weighing
  // a run may start from two places: right from either is right
  assert.deepEqual((await ask('Play 1.e4 e5 or 1.d4 e5. Then 2.Nf3 and you are clearly better.')).problems, []);
}
// the checks behind the text: held ones and the mark never reach the player, streamed or not; a failed one, or a
// variation that cannot be played, sends the text back once, and a sentence still unplayable then is cut
{
  const check = (expect: string) => `\n${CHECKS_MARK}\n${JSON.stringify([{ says: 'king', checks: [{ pos: 'start', op: 'king_square', args: { side: 'white' }, expect }] }])}`;
  const king = CHECKS.king_square.run(pos(cSheet.fen), { side: 'white' }) as string, no = pos(cSheet.fen).fullmoves;
  const run = async (...replies: (string | Error)[]) => {
    const sent: { your_first_text?: string; problems_found?: string[] }[] = [], heard: string[] = [];
    const { text } = await answer(cSheet, async (system, f, model, onText) => {
      sent.push(f);
      const reply = replies.shift()!;
      if (reply instanceof Error) throw reply;
      for (let i = 1; i <= reply.length; i++) onText?.(reply.slice(0, i));
      return reply;
    }, { onText: t => heard.push(t) });
    assert.ok(heard.every(t => !t.includes('===')));
    return { text, sent };
  };
  const good = await run(`Fine.${check(king)}`);
  assert.deepEqual([good.text, good.sent.length], ['Fine.', 1]);
  const mended = await run(`Bad.${check('a5')}`, `Good.${check(king)}`);
  assert.deepEqual([mended.text, mended.sent.length, mended.sent[1].your_first_text], ['Good.', 2, 'Bad.']);
  assert.match(mended.sent[1].problems_found![0], /^"king": king_square .* not "a5"$/);
  const wild = `Stay calm. Then ${no + 30}.Nf3 wins. Good luck.`;
  assert.equal((await run(wild, wild)).text, 'Stay calm. Good luck.');
  for (const lost of [new Error('down'), '', DECLINED]) assert.equal((await run(`Kept.${check('a5')}`, lost)).text, 'Kept.');
}
// answer(): the reasons go last in the writer's facts only, with their legend entry; without any, nothing changes
{
  for (const depth of [false, true]) {
    const calls: [string, ExplainerSheet][] = [];
    const llm: Llm = async (system, facts) => (calls.push([system, facts as ExplainerSheet]), system === PROPOSER ? JSON.stringify(claims) : 'Fine.');
    const recent: Reason[] = [{ move: '1. e4', said: 'First.', ideas: [] }];
    await answer(cSheet, llm, { depth, recent });
    await answer(cSheet, llm, { depth, recent: [] });
    const [w, plain] = depth ? [calls[1], calls[3]] : [calls[0], calls[1]];
    if (depth) assert.ok(!('recent_reasons' in calls[0][1]) && !('recent_reasons' in calls[2][1])); // the proposer's
    assert.deepEqual(Object.keys(w[1]), [...Object.keys(plain[1]), 'recent_reasons']);
    assert.deepEqual(w[1].recent_reasons, recent);
    assert.equal(w[0], systemFor(true));
    assert.equal(plain[0], systemFor());
    assert.deepEqual(plain[1].verified_concepts, depth ? (await withConcepts(cSheet, async () => JSON.stringify(claims))).concepts : null);
  }
}
// with questions there is no ideas call: the writer finds the idea, its claims that held draw the shapes, and a text the engine
// finds fault with goes back once; a size on the right side is set right without a call
{
  const q = (weigh: Weigh): Questions => ({ seen: [], weigh, run: async () => '', name: 'x', description: '', input_schema: {}, maxRounds: 1 });
  const quiet = q(async () => ({ cp: 0, best: '' })), calls: string[] = [];
  const say = (...replies: string[]): Llm => async system => (calls.push(system), replies.shift()!);
  const a = await answer(cSheet, say('Fine.'), { depth: true, questions: quiet });
  assert.deepEqual([a.text, calls, a.concepts, a.read], ['Fine.', [askSystemFor()], null, undefined]);
  calls.length = 0;
  const first = pos(pSheet.fen).turn === 'white' ? '1.' : '1...', plan = `Play ${first}${pSheet.best.move}, then hit **e5**.`;
  const claim = [{ says: 'e5', targets: [{ square: 'e5', kind: 'attack' }, { square: 'a1', kind: 'attack' }], checks: [{ pos: 'start', op: 'piece_on', args: { square: 'e5' }, expect: CHECKS.piece_on.run(pos(pSheet.fen), { square: 'e5' }) }] }];
  const p = await planAnswer(pSheet, say(`${plan}\n${CHECKS_MARK}\n${JSON.stringify(claim)}`, 'No rule.'), { questions: quiet });
  assert.deepEqual([p.text, [...calls].sort(), p.ideas], [plan, [ASK_PLAN, PLAN_PICKER].sort(), []]);
  assert.deepEqual(p.shapes.slice(1), [{ orig: 'e5', brush: 'red' }]); // a1 is in no check
  const line = `${first}${pSheet.best.move}`, tactical = { ...pSheet, plan_kind: 'tactical' as const }, mine = (cp: number) => q(async at => ({ cp: at.turn === pos(pSheet.fen).turn ? cp : -cp, best: '' }));
  calls.length = 0;
  assert.equal((await planAnswer(tactical, say(`After ${line} you are slightly better.`), { questions: mine(120) })).text, `After ${line} you are clearly better.`);
  assert.deepEqual(calls, [ASK_PLAN]);
  assert.equal((await planAnswer(tactical, say(`After ${line} your opponent is winning.`, 'Mended.'), { questions: mine(120) })).text, 'Mended.');
  assert.deepEqual(calls, [ASK_PLAN, ASK_PLAN, ASK_PLAN + REPAIR]);
  // an engine that fails, or a game that has begun, leaves the text as it is
  assert.equal((await planAnswer(tactical, say(`After ${line} your opponent is winning.`), { questions: q(async () => { throw new Error('You are playing a game'); }) })).text, `After ${line} your opponent is winning.`);
  // the rule line goes before the folded part
  const [r] = RULE_POOL, e4 = JSON.stringify([{ rule: r.id, kind: 'follows', here: 'your e4 pawn', checks: [{ pos: 'best:1', op: 'piece_on', args: { square: 'e4' }, expect: 'white pawn' }] }]);
  const folded = await planAnswer(pSheet, async system => (system === PLAN_PICKER ? e4 : 'Push.\n\nMore to check\n- 1.d4 too.'), { questions: quiet });
  assert.match(folded.text, /^Push\.\n\nRule: [^\n]+\nHere: your e4 pawn\n\nMore to check\n- 1\.d4 too\.$/);
  assert.deepEqual(closingOf(folded.text).read.includes('More to check'), false);
}
// an answer keeps the closing line the writer wrote: no call but the writer's (and the ideas call's), the stream as it
// comes, "Next time:" too, then the text once more; no text is no answer, and a decline stays a decline
{
  const text = 'd4 takes the centre.\nNext time: ask what e4 gives up.\nHere: e5 falls.', heard: string[] = [], calls: string[] = [];
  const run = (written: string, depth = false) => answer(cSheet, async (system, f, model, onText) => {
    calls.push(system);
    if (system === PROPOSER) return '[]';
    for (const n of [8, 24, written.length]) onText?.(written.slice(0, n));
    return written;
  }, { depth, onText: t => heard.push(t) });
  assert.equal((await run(text)).text, text);
  assert.deepEqual(heard, [text.slice(0, 8), text.slice(0, 24), text, text]);
  assert.equal((await run(text, true)).text, text);
  assert.deepEqual(calls, [systemFor(), PROPOSER, systemFor()]);
  assert.equal((await run(DECLINED)).text, DECLINED);
  await assert.rejects(run(''), /cut off/);
}
// the sheets of the next moves, built ahead on fake engines. A search answers a millisecond later, or at once on `stop`,
// with the first legal moves, scored by the position and by the searches the engine ran since ucinewgame (as its hash
// table would), so a command an aborted build sent after the next build's ucinewgame would change that build's sheet
{
  globalThis.fetch = async url => { const id = new URL(url as string).searchParams.get('ids'); return id ? Response.json([{ id, playing: id === 'in_a_game' }]) : new Response(''); };
  const sent: string[] = [], searches = () => sent.filter(l => l.startsWith('go ')).length;
  let score: ((fen: string, move: string) => number) | null = null; // (fen, move) => centipawns, in place of the hashed scores
  const hash = (t: string) => [...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1_000_003, 7);
  const legal = (p: Chess) => [...p.allDests()].flatMap(([from, to]) => [...to].filter(t => p.board.getRole(from) !== 'king' || Math.abs(from % 8 - t % 8) < 2)
    .map(t => makeUci({ from, to: t, promotion: p.board.getRole(from) === 'pawn' && (t < 8 || t >= 56) ? 'queen' : undefined }))).sort();
  const fake = (): Engine => {
    let n = 0, multipv = 1, fen: string, pending: (() => void) | null = null;
    const say = (...ls: string[]) => setImmediate(() => ls.forEach(l => e.onLine(l)));
    const e = uciEngine(line => {
      sent.push(line);
      if (line === 'ucinewgame') n = 0;
      else if (line === 'isready') say('readyok');
      else if (line === 'eval') say('Final evaluation +0.10 (white side)');
      else if (line.startsWith('setoption name MultiPV value ')) multipv = Number(line.split(' ').pop());
      else if (line.startsWith('position fen ')) {
        const [from, moves] = line.slice(13).split(' moves '), p = pos(from);
        for (const m of moves?.split(' ') ?? []) p.play(parseUci(m)!);
        fen = makeFen(p.toSetup());
      }
      else if (line === 'stop') pending?.();
      else if (line.startsWith('go ')) {
        const p = pos(fen), firsts = (line.split(' searchmoves ')[1]?.split(' ') ?? legal(p)).slice(0, multipv), k = n++;
        const pv = (m: string) => { const q = p.clone(), out = [m]; q.play(parseUci(m)!); while (out.length < 3 && legal(q).length) { out.push(legal(q)[0]); q.play(parseUci(out.at(-1)!)!); } return out; };
        const infos = firsts.map((m, i) => `info depth 1 multipv ${i + 1} score cp ${score ? score(fen, m) : hash(fen + m) % 300 - 150 + k} pv ${pv(m).join(' ')}`);
        const t = setTimeout(() => pending!(), 1);
        pending = () => { clearTimeout(t); pending = null; say(...infos, `bestmove ${firsts[0] ?? '(none)'}`); };
      }
    });
    return e;
  };
  const eng: Engines<Engine> = { sf: fake(), sf2: fake(), sf15: fake() }, llm: Llm = async () => '(stub)';
  const afterE5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2';
  const next: AheadSpot[] = [{ fen: afterE4, path: 'aa', next: 'e5' }, { fen: afterE5, path: 'aabb', next: 'Nf3' }];
  const ref = await factSheet(eng, afterE4, 'e5'), refStart = await factSheet(eng, start, 'd4');
  // an Explain, then the next two positions built ahead: stepping forward searches nothing and gets the same sheet
  const cache = sheetCache();
  const first = await explainMove(eng, { fen: start, move: 'e4', best: null }, llm, { sheet: cache.get });
  await cache.prepare(eng, 'fable6', next);
  let s0 = searches();
  assert.deepEqual((await explainMove(eng, { fen: afterE4, move: 'e5', best: null }, llm, { sheet: cache.get })).facts, ref);
  // lichess's best move served too when it is the sheet's alternative. Another move, or the played one, is built and
  // kept in the old sheet's place: the same request again searches nothing
  const alt = sanToUci(afterE4, [ref.alternative.move])[0];
  assert.equal(await cache.get(eng, afterE4, 'e5', alt), await cache.get(eng, afterE4, 'e5'));
  assert.equal(searches(), s0);
  for (const best of [legal(pos(afterE4)).find(m => m !== alt && m !== 'e7e5'), 'e7e5']) {
    s0 = searches();
    const built = await cache.get(eng, afterE4, 'e5', best);
    assert.ok(searches() > s0, best);
    s0 = searches();
    assert.equal(await cache.get(eng, afterE4, 'e5', best), built);
    assert.equal(searches(), s0);
  }
  // a position the game has repeated: the searches get the moves since the last capture or pawn move, up to the next one
  // in the line. It is another sheet than the bare position's, and one built ahead with it serves the request
  const home = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 4 3', history = { fen: start, sans: ['Nf3', 'Nf6', 'Ng1', 'Ng8'] };
  const bare = await cache.get(eng, home, 'Nf3');
  sent.length = 0;
  await cache.prepare(eng, 'fable6', [{ fen: home, path: 'hh', next: 'Nf3', history }]);
  const trail = `position fen ${start} moves g1f3 g8f6 f3g1 f6g8`;
  assert.ok(sent.includes(trail) && sent.includes(`${trail} g1f3`) && !sent.includes(`position fen ${home}`));
  assert.ok(!sent.some(l => /^position .* a2a3/.test(l)) && sent.some(l => /^position fen \S+\/P7\/1PPPPPPP\/RNBQKBNR b KQkq - 0 3$/.test(l)));
  s0 = searches();
  const repeated = await cache.get(eng, home, 'Nf3', null, history);
  assert.equal(searches(), s0);
  assert.notEqual(repeated, bare);
  assert.equal(await cache.get(eng, home, 'Nf3'), bare);
  // a plan's searches get them too; moves that do not lead to the position are left out
  for (const [h, line] of [[history, trail], [{ ...history, sans: ['Nf3', 'Nf6'] }, `position fen ${home}`], [{ ...history, sans: ['Nf9'] }, `position fen ${home}`]] satisfies [History, string][]) {
    sent.length = 0;
    await planFacts(eng, home, 1, h);
    assert.equal(sent.find(l => l.startsWith('position')), line);
  }
  // the same request again: its own sheet (kept)
  s0 = searches();
  assert.deepEqual(await cache.get(eng, start, 'e4'), first.facts);
  assert.equal(searches(), s0);
  // fair play first: a user in a game gets nothing built ahead
  const refused = sheetCache();
  await refused.prepare(eng, 'in_a_game', next);
  s0 = searches();
  assert.deepEqual(await refused.get(eng, afterE4, 'e5'), ref);
  assert.ok(searches() > s0);
  // another request during a build ahead: the build stops (stop sent mid-search), the engines go idle, and the
  // request's sheet is the uninterrupted one. The stopped sheet is never served: asked for, it is built afresh, the same
  const busy = sheetCache();
  sent.length = 0;
  const bg = busy.prepare(eng, 'fable6', [{ fen: start, path: 'zz', next: 'd4' }]);
  while (searches() < 3) await new Promise(r => setTimeout(r, 1));
  assert.deepEqual(await busy.get(eng, afterE4, 'e5'), ref);
  assert.ok(sent[sent.indexOf('stop') - 1]?.startsWith('go nodes'), 'stop follows a search');
  await bg;
  s0 = searches();
  assert.deepEqual(await busy.get(eng, start, 'd4'), refStart);
  assert.ok(searches() > s0);
  // a second prepare over the position whose build the first is running: the stopped build leaves, it is built again
  const twice = sheetCache();
  s0 = searches();
  const p1 = twice.prepare(eng, 'fable6', [next[1]]);
  while (searches() === s0) await new Promise(r => setTimeout(r, 1));
  await twice.prepare(eng, 'fable6', [next[1]]);
  await p1;
  s0 = searches();
  assert.deepEqual(await twice.get(eng, afterE5, 'Nf3'), await cache.get(eng, afterE5, 'Nf3'));
  assert.equal(searches(), s0);
  // a build stopped at once rejects with an AbortError, and the next sheet is the same
  const ctl = new AbortController(), early = factSheet(eng, start, 'd4', null, 1, { signal: ctl.signal });
  ctl.abort();
  await assert.rejects(early, { name: 'AbortError' });
  assert.deepEqual(await factSheet(eng, start, 'd4'), refStart);
  // no best (lichess's engine off, or a sheet built ahead): the better move is the higher-scored of the compared move
  // and the engine's best other move (a3 here), so a compared move that outscores it is the engine move, as when
  // lichess names it. A best that is named stays the better move, even where it scores lower
  const rows = async (move: string, best: string | null = null) => (await explainMove(eng, { fen: start, move, best }, llm)).result.rows.map(r => r.move);
  assert.deepEqual([await rows('e4'), await rows('Nc3'), await rows('Nc3', 'a2a3')], [['a3', 'e4'], ['Nc3', 'a3'], ['a3', 'Nc3']]);
  // such a sheet, built ahead, serves the request that names the compared move as lichess's best
  const top = sheetCache();
  await top.prepare(eng, 'fable6', [{ fen: start, path: 'zz', next: 'Nc3' }]);
  s0 = searches();
  const better = await top.get(eng, start, 'Nc3', 'b1c3');
  assert.deepEqual([better.alternative.move, better.played.move, better.latest_sf_gap > 0, searches()], ['Nc3', 'a3', true, s0]);
  // a plan sheet through the cache: a build ahead under way stops (mid-search) before the plan's searches start, the
  // sheet is the one planFacts builds alone, and it is never kept
  const planned = sheetCache();
  sent.length = 0;
  const under = planned.prepare(eng, 'fable6', [{ fen: start, path: 'zz', next: 'd4' }]);
  while (searches() < 3) await new Promise(r => setTimeout(r, 1));
  const planSheet = await planned.plan(eng, afterE4);
  assert.ok(sent[sent.indexOf('stop') - 1]?.startsWith('go nodes') && sent.indexOf('stop') < sent.lastIndexOf('ucinewgame'), 'stop comes before the plan sheet starts');
  await under;
  assert.deepEqual(planSheet, await planFacts(eng, afterE4));
  // never kept: built again. A build ahead asked for meanwhile waits its turn, so the plan sheet is the same
  s0 = searches();
  const rebuilt = planned.plan(eng, afterE4), waiting = planned.prepare(eng, 'fable6', [{ fen: start, path: 'zz', next: 'c4' }]);
  assert.deepEqual([await rebuilt, searches() > s0], [planSheet, true]);
  await waiting;

  // the panel's requests (panelRequests), on a board stub, these engines and a storage; the tab in front is found a
  // moment later, as chrome.tabs answers
  {
    const data: Stored = {}, storage: Store = { get: async k => structuredClone({ [k]: data[k] }), set: async o => void Object.assign(data, structuredClone(o)) };
    const at = (fen: string, path: string, more?: Partial<BoardPosition>): BoardPosition => ({ fen, path, best: undefined, next: undefined, user: 'fable6', game: 'g1', ahead: [], last: null, practice: true, ...more });
    const log: unknown[] = [];
    let here: BoardPosition, front = 1;
    const board: PanelBoard = { tab: 1, read: async () => (log.push('read'), here), play: async (...line) => void log.push(['play', ...line]), punish: async (...line) => void log.push(['punish', ...line]) };
    const requests = panelRequests({ storage, version: '0.71', engines: async () => eng,
      activeBoard: async () => (await new Promise(setImmediate), { ...board, tab: front }) }); // another tab may show the same game
    const asked: string[] = [], writer: Llm = async (system, facts, model) => (asked.push(model), `Answer ${asked.length}.`);
    const explain = (ask?: ExplainAsk, hear?: ExplainHooks) => requests.explain(board, writer, { move: '', depth: false, model: 'm1', ...ask }, hear);
    const done = async (p: Promise<ExplainGot | null>) => { const got = await p; await got?.ahead; return got!; }; // the request, then its build ahead
    // the board's next game move unless one is typed; neither is an error, and the next request still runs
    here = at(start, '');
    await assert.rejects(explain(), /No move to explain here/);
    here = at(start, '', { next: 'e4' });
    const heard: BoardPosition[] = [], first = await done(explain({}, { onSheet: (rows, lines, b) => heard.push(b) }));
    assert.deepEqual([first.result.rows.map(r => r.move), first.result.text, first.saved, first.again, first.b, heard],
      [['a3', 'e4'], 'Answer 1.', false, null, here, [here]]);
    assert.deepEqual((await done(explain({ move: 'Nc3' }))).result.rows.map(r => r.move), ['Nc3', 'a3']);
    // the same request again: the saved answer, which says so and offers its request again
    const saved = await done(explain());
    assert.deepEqual([saved.result.text, saved.result.note, saved.saved, saved.again],
      ['Answer 1.', 'Saved answer.', true, { b: here, move: 'e4', depth: false, model: 'm1' }]);
    // asked again from another position, with other settings and another user logged in: the first request, afresh,
    // for the user the board shows now
    here = at(afterE4, 'aa', { next: 'e5', user: 'other_user' });
    const again = await done(explain({ move: 'Nf6', depth: true, model: 'm2', again: saved.again }));
    assert.deepEqual([again.result.rows.map(r => r.move), again.result.text, again.saved, again.again, again.b, asked],
      [['a3', 'e4'], 'Answer 3.', false, null, { ...saved.b, user: 'other_user' }, ['m1', 'm1', 'm1']]);
    // where the line ends, the move that led there is explained, from the position it was played in and with that
    // position's best move: its board, its key and nothing built ahead. A typed move is still one from here, and a next
    // game move still comes first
    const before = { fen: start, path: '', best: 'd2d4', next: 'h3' }, afterH3 = 'rnbqkbnr/pppppppp/8/8/8/7P/PPPPPPP1/RNBQKBNR b KQkq - 0 1';
    here = at(afterH3, 'hh', { best: 'e7e5', last: before });
    const own = await done(explain());
    assert.deepEqual([own.result.rows.map(r => r.move), own.b.fen, own.b.path, own.b.best, own.saved], [['d4', 'h3'], start, '', 'd2d4', false]);
    here = at(start, '', { best: 'd2d4', next: 'h3' }); // back at the position, the same question: the same answer
    assert.equal((await done(explain())).saved, true);
    // no best there, as chrome.scripting passes it on (JSON: no key): never the best move of the position on the board
    here = JSON.parse(JSON.stringify(at(afterH3, 'hh', { best: 'e7e5', last: { ...before, best: undefined, next: 'h4' } })));
    assert.deepEqual((await done(explain())).result.rows.map(r => r.move), ['a3', 'h4']);
    here = at(afterH3, 'hh', { last: before });
    assert.equal((await done(explain({ move: 'e5' }))).b.fen, afterH3);
    here = at(afterE4, 'aa', { next: 'c5', last: { ...before, next: 'e4' } });
    assert.deepEqual((await done(explain())).b, here);
    // the next move's sheet is built once the request is over (a step forward then searches nothing), but only while
    // the board is on its line in the tab in front, and never once another request has started
    const from = (move: string) => at(start, '', { next: 'h4', ahead: [{ fen: afterE5, path: 'aabb', next: move }] });
    const built = async (move: string) => { here = at(afterE5, 'aabb', { next: move }); s0 = searches(); await done(explain()); return searches() === s0; };
    here = from('d4');
    await done(explain());
    assert.equal(await built('d4'), true);
    [here, front] = [from('a4'), 2];
    await done(explain());
    front = 1;
    assert.equal(await built('a4'), false, 'another tab in front');
    here = from('b4');
    let got = await explain();
    here = at(afterE4, ''); // another game, at its first position: the same path, another board
    await got!.ahead;
    assert.equal(await built('b4'), false, 'the board left the line');
    // one request at a time: a plan under way makes the next one resolve to null, before it reads the board
    here = from('c4');
    got = await explain();
    log.length = 0;
    const failing = requests.plan(board, writer, { model: 'm1' });
    assert.equal(await explain(), null);
    await assert.rejects(failing, /Could not read the plan ideas in the reply/);
    assert.equal(log.filter(l => l === 'read').length, 2); // the plan's read, the build ahead's: the request that got null read nothing
    await got!.ahead;
    assert.equal(await built('c4'), false, 'a request started meanwhile');
    // a plan stops a build ahead under way before its own searches start, and the sheet half built is never served
    here = from('g4');
    got = await explain();
    s0 = searches();
    while (searches() === s0) await new Promise(r => setTimeout(r, 1));
    const mark = sent.length;
    await assert.rejects(requests.plan(board, writer, { model: 'm1' }), /Could not read the plan ideas in the reply/);
    assert.ok(sent.slice(mark).indexOf('stop') >= 0 && sent.slice(mark).indexOf('stop') < sent.slice(mark).indexOf('ucinewgame'), 'stop comes before the plan sheet starts');
    await got!.ahead;
    assert.equal(await built('g4'), false, 'stopped by a plan');
    // Find plan for an about-equal verdict's position: the board goes there before it is read
    const idea = JSON.stringify([{ concept: 'home', claim: 'The e-pawn is still at home.', targets: [],
      checks: [{ pos: 'start', op: 'piece_on', args: { square: 'e2' }, expect: 'white pawn' }] }]);
    here = at(start, '');
    log.length = 0;
    const steps: string[] = [], planned = (await requests.plan(board, async system => (system === PLANNER ? idea : 'The plan.'),
      { model: 'm1', at: { fen: start, path: '' } }, { onStep: s => steps.push(s), onStructure: () => assert.fail('the start position has no structure') }))!;
    assert.deepEqual(log, [['play', start, '', []], 'read']);
    assert.deepEqual([planned.result.head!.label, planned.result.text, planned.b, steps], ['Plan for White', 'The plan.', here,
      ['Checking you are not in a game', 'Starting Stockfish', "Finding the engine's plan", 'Looking for plan ideas', 'Asking the model']]);
    // the plan for the player's own move: one call, by a writer that may ask the engine whatever the switch says; the sheet follows
    // that move, not the engine's. Typed, or with an empty box the one that led here, in the position it was played in
    const calls: [string, any, boolean][] = [];
    const planOwn = async (move: string) => (calls.length = 0, steps.length = 0, (await requests.plan(board, async (system, sent, _m, _t, tool) => (calls.push([system, sent, !!tool]), 'The plan.'),
      { model: 'm1', own: move }, { onStep: s => steps.push(s) }))!);
    for (const [move, at0] of [['h3', here], ['', at(afterH3, 'hh', { last: { fen: start, path: '', best: undefined, next: 'h3' } })]] as [string, BoardPosition][]) {
      here = at0;
      const got = await planOwn(move);
      assert.deepEqual([got.b.fen, got.result.head, got.result.rows[0].move, got.result.text], [start, { label: 'Plan for h3', pill: 'Good enough' }, 'h3', 'The plan.']);
      assert.deepEqual(calls.map(([system, sent, tool]) => [system === PLAN_CHOSEN, sent.chosen_move, sent.best.move, tool]), [[true, 'h3', 'h3', true]]);
      assert.deepEqual(steps, ['Checking you are not in a game', 'Starting Stockfish', 'Analysing h3', 'Asking the model']);
      // the text and the panel's second row name the same engine move
      assert.deepEqual([calls[0][1].engine_choice.move, calls[0][1].engine_choice.latest_sf_eval], [got.result.rows[1].move, got.result.rows[1].eval]);
    }
    await assert.rejects(planOwn('Ke4'), /not a legal move/);
    here = at(start, '');
    await assert.rejects(planOwn(''), /No move to plan for here/);
    assert.equal(calls.length, 0);
    await assert.rejects(planAnswer({ ...pSheet, chosen: { move: 'e4', cp: 0, best_move: 'e4', best_eval: '+0.00', best_cp: 0, next_if_opponent_passes: null } }, async () => 'x'), /needs the engine/);
  }
  // every rule of a request, through the one door (panelRequests): fair play, the saved answers and the reasons, on a
  // board stub, a storage, these engines and an LLM stub. No tab is in front, so nothing is built ahead. The engines
  // score a game move a pawn below every other move and Nc3 a pawn above, so a request explains two moves unless it
  // asks about a move outside both, which is about equal
  {
    const game = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'], ucis = sanToUci(start, game);
    const fenAfter = (n: number) => makeFen(ucis.slice(0, n).reduce((p, m) => (p.play(parseUci(m)!), p), pos(start)).toSetup());
    const spots = game.map((next, n) => ({ fen: fenAfter(n), path: 'aabbccddeeffgghh'.slice(0, 2 * n), next }));
    score = (fen, m) => (ucis.includes(m) ? -100 : m === 'b1c3' ? 100 : 0);
    const data: Stored = {}, events: string[] = [], written: ExplainerSheet[] = [];
    const storage: Store = { get: async k => (events.push('get'), structuredClone({ [k]: data[k] })), set: async o => (events.push('set'), void Object.assign(data, structuredClone(o))) };
    let down = false, here: BoardPosition, said = 0, proposer = '[]';
    const next = () => `Reason ${++said}.`;
    let reply = next;
    // lichess: the status API sets "playing" only for a clocked game under 3 hours old; a correspondence game shows only
    // in the user's games now playing (one ndjson line). Each check asks both; only the status call is counted
    globalThis.fetch = async url => {
      const u = new URL(url as string), id = u.searchParams.get('ids');
      if (down) return new Response('', { status: 500 });
      if (!id) return new Response(u.pathname === '/api/games/user/in_corr' && u.searchParams.get('finished') === 'false' ? '{"id":"abcdefgh","speed":"correspondence"}\n' : '');
      events.push('lichess');
      return Response.json(id === 'zz_no_such_user_zz' ? [] : [{ id, playing: id === 'in_a_game' }]);
    };
    const board: PanelBoard = { tab: 1, read: async () => here, play: async () => {}, punish: async (...line) => void events.push(['punish', ...line].join(' ')) };
    const llm: Llm = async (system, facts) => (system === PROPOSER ? proposer : (events.push('llm'), written.push(facts as ExplainerSheet), reply()));
    const door = (version = '0.81', store: Store = storage) => panelRequests({ storage: store, version, engines: async () => (events.push('engines'), eng), activeBoard: async () => null });
    const requests = door(), m1 = { move: '', depth: false, model: 'm1' };
    const at = (n: number, more?: Partial<BoardPosition>): BoardPosition => ({ ...spots[n], best: undefined, user: 'fable6', game: 'g1', ahead: [], last: null, practice: true, ...more });
    const count = (e: string) => events.filter(x => x === e).length;
    // one Explain request: [its text, whether it is a saved answer, times lichess was asked, searches run, answers written]
    const explain = async (b: BoardPosition, ask: ExplainAsk = {}, r = requests): Promise<[text: string, saved: boolean, lichess: number, searches: number, written: number]> => {
      here = b;
      const before = [count('lichess'), searches(), written.length];
      const got = (await r.explain(board, llm, { ...m1, ...ask }))!;
      return [got.result.text, got.saved, count('lichess') - before[0], searches() - before[1], written.length - before[2]];
    };
    const fresh = (got: (string | boolean | number)[], text: string) => assert.deepEqual([got[0], got[1], got[2], got[4]], [text, false, 1, 1]);
    const served = (got: (string | boolean | number)[], text: string) => assert.deepEqual(got, [text, true, 1, 0, 0]); // lichess alone: no engine, no LLM

    // a new request, stage by stage: lichess is asked before the storage is read, the engines are asked for only then,
    // and the answer and its reason are saved last. The same request again stops at the saved answer
    const base = at(0, { best: 'd2d4' });
    here = base;
    const first = (await requests.explain(board, llm, m1, { onStep: s => events.push(s) }))!;
    assert.deepEqual(events, ['Checking you are not in a game', 'lichess', 'get', 'get', 'Starting Stockfish', 'engines', 'Analysing e4', 'Asking the model',
      'llm', 'get', 'set', 'get', 'set']);
    assert.deepEqual([first.result.text, first.result.rows.map(r => r.move), first.saved], ['Reason 1.', ['d4', 'e4'], false]);
    assert.deepEqual(first.result.rows.map(r => [r.kind, r.punish]), [['best', undefined], ['compared', false]]); // worse, but no losing move
    events.length = 0;
    const second = (await requests.explain(board, llm, m1, { onStep: s => events.push(s) }))!;
    assert.deepEqual([events, second.result.text, second.result.note, second.saved], [['Checking you are not in a game', 'lichess', 'get'], 'Reason 1.', 'Saved answer.', true]);
    // refused: no user, an unknown one, one in a game, or a lichess that does not answer. Nothing else is touched (no
    // storage, no engine, no LLM), for a saved answer, a new one and a plan alike
    for (const [user, why] of [[undefined, /Log in to lichess/], ['zz_no_such_user_zz', /Unknown lichess user/], ['in_a_game', /You are playing a game on lichess/],
      ['in_corr', /You are playing a game on lichess/], ['fable6', /Could not verify you are not in a game \(HTTP 500\)/]] as const) {
      down = user === 'fable6';
      for (const ask of [() => explain({ ...base, user }), () => explain(at(1, { user })), () => (here = at(2, { user }), requests.plan(board, llm, { model: 'm1' })),
        () => (here = at(0, { user }), requests.punish(board, base, 'e4'))]) {
        events.length = 0;
        s0 = searches();
        await assert.rejects(ask(), why);
        assert.deepEqual([events.filter(e => e !== 'lichess'), searches()], [[], s0]);
      }
    }
    down = false;
    // punish: the player's side is checked as for a request, then the board gets the move; nothing where practice cannot run
    here = base;
    events.length = 0;
    await requests.punish(board, base, 'e4');
    here = at(0, { practice: false });
    await assert.rejects(requests.punish(board, base, 'e4'), /no practice mode here/);
    assert.deepEqual(events, ['lichess', `punish ${base.fen} ${base.path} e2e4`]);

    // the saved answers. Another best, depth, model or release asks afresh
    served(await explain(base), 'Reason 1.');
    fresh(await explain({ ...base, best: 'c2c4' }), 'Reason 2.');
    fresh(await explain(base, { depth: true }), 'Reason 3.');
    fresh(await explain(base, { model: 'm2' }), 'Reason 4.');
    fresh(await explain(base, {}, door('0.82')), 'Reason 5.');
    // after a repetition the same position is another request, both ways
    reply = () => 'Repeated.';
    const twice = { ...base, game: null, history: { fen: start, sans: ['Nf3', 'Nf6', 'Ng1', 'Ng8'] } };
    fresh(await explain(twice), 'Repeated.');
    served(await explain(twice), 'Repeated.');
    served(await explain(base), 'Reason 1.');
    reply = next;
    // the same two moves are the same request: no best finds the answer saved for a best (the latest), and a best finds
    // the one saved without, when it is that answer's engine move (a5 here); another best asks afresh
    served(await explain({ ...base, best: undefined }), 'Reason 2.');
    const unset = at(1), named = { ...unset, best: 'a7a5' };
    fresh(await explain(unset), 'Reason 6.');
    served(await explain(named), 'Reason 6.');
    fresh(await explain({ ...unset, best: 'd7d5' }), 'Reason 7.');
    served(await explain(unset), 'Reason 7.');
    // Ask again with a best: its answer, saved beside the one without a best, is the one both requests find next; asked
    // again once more, the new answer takes its place
    here = named;
    const old = (await requests.explain(board, llm, m1))!;
    assert.deepEqual([old.result.text, old.saved, old.again], ['Reason 6.', true, { b: named, move: 'e5', depth: false, model: 'm1' }]);
    for (const [text, more] of [['Reason 8.', 1], ['Reason 9.', 0]] as const) {
      const kept = data.answers!.length, anew = (await requests.explain(board, llm, { again: old.again }))!;
      assert.deepEqual([anew.result.text, anew.saved, anew.again, data.answers!.length - kept], [text, false, null, more]);
      served(await explain(named), text);
      served(await explain(unset), text);
    }
    // an about-equal verdict and a decline are never saved: asked twice, answered twice
    for (let i = 0; i < 2; i++) {
      const got = await explain(at(2), { move: 'd4' });
      assert.deepEqual([/about as good as/.test(got[0]), got[1], got[2], got[4]], [true, false, 1, 0]);
    }
    reply = () => DECLINED;
    for (let i = 0; i < 2; i++) fresh(await explain(at(3)), DECLINED);
    reply = next;
    // at most 200 answers, the oldest dropped first
    data.answers = Array.from({ length: 200 }, (_, i) => [`old ${i}`, { text: 'x' }]) as SavedAnswer[]; // partial: the cap reads no more
    fresh(await explain(at(4)), 'Reason 10.');
    assert.deepEqual([data.answers!.length, data.answers![0][0], data.answers!.at(-1)![1].text], [200, 'old 1', 'Reason 10.']);
    served(await explain(at(4)), 'Reason 10.');
    // a storage that cannot save (the answers, or the reasons) still shows the answer just paid for; so does one that
    // cannot even be read, where nothing is read before the answer: Ask again, on a board with no game
    const logged = console.error, gone = async (): Promise<never> => { throw new Error('gone'); };
    console.error = () => {};
    for (const lost of ['answers', 'reasons'] as const)
      fresh(await explain(at(5), { model: lost }, door('0.81', { get: storage.get, set: async o => (o[lost] ? gone() : storage.set(o)) })), `Reason ${said}.`);
    here = at(5, { game: null });
    const blind = (await door('0.81', { get: gone, set: gone }).explain(board, llm, { again: { b: here, move: 'a6', depth: false, model: 'm1' } }))!;
    console.error = logged;
    assert.deepEqual([blind.result.text, blind.saved, said], ['Reason 13.', false, 13]);

    // the reasons. A walk through a game: each position is paid for once, though the reasons sent with it change after
    // every answer. Forward 1 to 6, back 6 to 1, forward again, then move 7 three times: 7 paid runs of 21 requests.
    // Each paid run sends the reasons kept for the earlier moves of its line (the last 4), each under its move with its
    // number, and keeps its own
    {
      const from = written.length, r = (n: number) => `Reason ${13 + n}.`, plies = [0, 1, 2, 3, 4, 5], there = [...plies, ...plies.toReversed(), ...plies];
      const walk = async (n: number) => (await explain(at(n, { game: 'walk' }), { model: 'walk' })).slice(0, 2), texts = [];
      for (const n of there) texts.push((await walk(n))[0]);
      assert.deepEqual(texts, there.map(n => r(n + 1)));
      assert.deepEqual([await walk(6), await walk(6), await walk(6)], [[r(7), false], [r(7), true], [r(7), true]]);
      const paid = written.slice(from).map(f => f.recent_reasons ?? null);
      assert.deepEqual([paid.length, paid[0], paid[2], paid[5]!.map(x => x.said), paid[6]!.map(x => x.said)], [7, null,
        [{ move: '1. e4', said: r(1), ideas: [] }, { move: '1... e5', said: r(2), ideas: [] }], [r(2), r(3), r(4), r(5)], [r(3), r(4), r(5), r(6)]]);
    }
    // a reason is the answer's opening sentences and its verified concepts' names. A position gets those of earlier moves of
    // its line (strict path prefixes), oldest first: not its own, not a side line's, never another game's
    {
      const texts = ['\n  **Nf3** keeps the e5 pawn. It also develops!\nNext time: x.', 'After 1...e5 you win! Then', 'No full stop', 'A side line.', 'Fourth.', 'Again.'];
      const ask = (b: BoardPosition, more?: ExplainAsk) => explain(b, { model: 'said', ...more });
      reply = () => texts.shift()!;
      proposer = JSON.stringify([{ concept: 'king', claim: 'Your king is on e1.', checks: [{ pos: 'start', op: 'king_square', args: { side: 'white' }, expect: 'e1' }] }]);
      await ask(at(0, { game: 'said' }), { depth: true });
      proposer = '[]';
      for (const n of [1, 2]) await ask(at(n, { game: 'said' }));
      await ask({ ...at(4, { game: 'said' }), path: 'aabbzz' });
      const firsts = [{ move: '1. e4', said: '**Nf3** keeps the e5 pawn. It also develops!', ideas: ['king'] }, { move: '1... e5', said: 'After 1...e5 you win! Then', ideas: [] },
        { move: '2. Nf3', said: 'No full stop', ideas: [] }];
      await ask(here = at(3, { game: 'said' }));
      assert.deepEqual(written.at(-1)!.recent_reasons, firsts);
      await requests.explain(board, llm, { again: { b: here, move: 'Nc6', depth: false, model: 'said' } });
      assert.deepEqual(written.at(-1)!.recent_reasons, firsts.slice(1)); // its own reason was the game's fifth: the oldest left
      assert.deepEqual(data.reasons!.find(([g]) => g === 'said')![1].filter(e => e.path === here.path).map(e => e.said), ['Again.']); // in its old reason's place
      reply = next;
    }
    // nothing is kept for a decline, an about-equal verdict or a board with no game; a compared move that is the better
    // one (the sheet's played is then the engine's best other move) has the reason filed under it
    {
      const ask = (b: BoardPosition, more?: ExplainAsk) => explain(b, { model: 'kept', ...more });
      reply = () => DECLINED;
      await ask(at(0, { game: 'kept' }));
      reply = next;
      await ask(at(1, { game: 'kept' }), { move: 'd6' });
      await ask(at(2, { game: null }));
      fresh(await ask(at(3, { game: 'kept' })), `Reason ${said}.`);
      assert.deepEqual(['recent_reasons' in written.at(-1)!, data.reasons!.some(([g]) => g === null), data.reasons!.find(([g]) => g === 'kept')![1].map(e => e.path)],
        [false, false, [spots[3].path]]);
      here = at(0, { game: 'better' });
      assert.deepEqual((await requests.explain(board, llm, { ...m1, model: 'kept', move: 'Nc3' }))!.result.rows.map(r => r.move), ['Nc3', 'a3']);
      await ask(at(1, { game: 'better' }));
      assert.deepEqual(written.at(-1)!.recent_reasons, [{ move: '1. Nc3', said: `Reason ${said - 1}.`, ideas: [] }]);
      // the same move played on the board instead of typed: the same reason, under the position it was played in
      const { fen, path } = spots[0];
      await ask({ ...at(1, { game: 'tried' }), path: 'zz', next: undefined, last: { fen, path, best: undefined, next: 'Nc3' } });
      await ask(at(1, { game: 'tried' }));
      assert.deepEqual(written.at(-1)!.recent_reasons, [{ move: '1. Nc3', said: `Reason ${said - 1}.`, ideas: [] }]);
    }
    // at most 50 games, the oldest dropped first
    data.reasons = Array.from({ length: 50 }, (_, i) => [`n${i}`, []]);
    await explain(at(6, { game: 'new' }), { model: 'cap' });
    assert.deepEqual([data.reasons.length, data.reasons[0][0], data.reasons.at(-1)![0]], [50, 'n1', 'new']);
    score = null;
  }
}
delete (globalThis as { fetch?: unknown }).fetch; // nothing past here may call out

// even trades in a line, from either side: a pair of the same worth, one lost by each, wherever the two captures fall; what
// is left is counted after the last one
{
  const at = pos('3r2k1/5ppp/4b3/8/8/5N2/5PPP/3R2K1 w - - 0 1'), rooks = ['d1d8'];
  assert.equal(tradesIn(at, rooks, 'white'), null); // a rook taken and nothing back is no trade
  const qs = pos('3q2k1/5ppp/8/8/8/8/5PPP/3QR1K1 w - - 0 30');
  assert.equal(tradesIn(qs, ['h2h3', 'h7h6'], 'white'), null);
  const line = pos('3r2k1/3q1ppp/8/8/8/8/3Q1PPP/3R2K1 w - - 0 30');
  assert.deepEqual(tradesIn(line, ['d2d7', 'd8d7', 'd1d7'], 'white'), { text: 'queens (30.Qxd7 Rxd7), leaving you: R, opp: R (a rook ending)', plies: 2 });
  const ending = pos('3r2k1/4kppp/8/8/8/8/5PPP/3R2K1 w - - 0 30'.replace('3r2k1', '3r4'));
  assert.deepEqual(tradesIn(ending, ['d1d8', 'e7d8', 'g1f1'], 'black'), { text: 'rooks (30.Rxd8 Kxd8), leaving a pawn ending', plies: 2 });
  const minor = pos('6k1/3p1ppp/2n5/1B6/8/8/5PPP/6K1 b - - 0 30');
  assert.deepEqual(tradesIn(minor, ['g8f8', 'b5c6', 'd7c6'], 'black'), { text: "your knight for the opponent's bishop (31.Bxc6 dxc6), leaving a pawn ending", plies: 3 });
}

const RECORDED = new URL('test-engines.json', import.meta.url);
const record = process.argv.includes('--record');

/** One logged reply: the commands sent and the lines the engine answered with. */
interface Recorded { cmds: string[]; lines: string[] }
/** The engines the tests below run on: replayed, or real and recording. */
interface ReplayEngines extends Engines { quit: () => void; save?: () => void }
interface RecordingEngines extends ReplayEngines { save: () => void }

/** The real engines, with every reply logged per engine as {cmds, lines}. Search output keeps only what search() reads:
    per MultiPV line the info line pickInfos() picks, cut to multipv, score and pv, and the bestmove. The caller gets the
    same cut lines, so a recording run sees what a replay will. */
async function recordingEngines(): Promise<RecordingEngines> {
  const real = await nodeEngines(), log: Record<keyof Engines, Recorded[]> = { sf: [], sf2: [], sf15: [] };
  // depth, nodes, speed and the like vary with the build and machine: drop them so only a change in the facts fails CI.
  // SF 15 prints a blank line after "Final evaluation", which lands in the next reply or nowhere, by how stdout is
  // chunked: blank lines are dropped too (sf15Terms reads only the table rows)
  const trim = (lines: string[]) => !lines.at(-1)!.startsWith('bestmove') ? lines.filter(l => l)
    : [...pickInfos(lines).map(l => l.replace(/ (depth|seldepth|nodes|nps|time|hashfull|tbhits) \d+/g, '')), lines.at(-1)!];
  const wrap = (k: keyof Engines): UciLink => ({ until: async (cmds, done) => { const lines = trim(await real[k].until(cmds, done)); log[k].push({ cmds, lines }); return lines; } });
  // the two sides share sf15, and which one asks first depends on machine speed. Replay only keeps the order of
  // replies to the same commands, so a stable sort by command keeps the file the same on every machine
  const key = (e: Recorded) => e.cmds.join('\n'), byCmds = (a: Recorded, b: Recorded) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
  const save = () => writeFileSync(RECORDED, JSON.stringify(Object.fromEntries(Object.entries(log).map(([k, v]) => [k, v.sort(byCmds)]))) + '\n');
  return { sf: wrap('sf'), sf2: wrap('sf2'), sf15: wrap('sf15'), quit: real.quit, save };
}

/** Engines that answer from the recording: each engine replays its replies to the same commands, in the order recorded.
    Each engine has its own hash history, so the same command can get a different reply on sf and sf2: never shared. */
function recordedEngines(): ReplayEngines {
  const engine = (rec: Recorded[]): UciLink => {
    const q = new Map<string, string[][]>();
    for (const { cmds, lines } of rec) { const key = cmds.join('\n'); q.set(key, [...(q.get(key) ?? []), lines]); }
    return { until: async cmds => q.get(cmds.join('\n'))?.shift()
      ?? assert.fail(`${q.has(cmds.join('\n')) ? 'asked more times than' : 'not'} recorded (node test.ts --record): ${cmds.join(' | ')}`) };
  };
  const log: Record<keyof Engines, Recorded[]> = JSON.parse(readFileSync(RECORDED, 'utf8'));
  return { sf: engine(log.sf), sf2: engine(log.sf2), sf15: engine(log.sf15), quit: () => {} };
}

const engines = record ? await recordingEngines() : recordedEngines();
let facts!: ExplainerSheet;
const sheets: object[] = [];
// the LLM stub: logs each call (and whether it streams); the proposer gets `proposer`, the
// writer's facts are kept in `sheets`; ask() keeps the last full sheet in `facts`
let calls: string[][] = [], proposer: string | null = null;
const stub = async (system: string, f: object, model: string, onText?: OnText) => (calls.push([system, model, ...onText ? ['streams'] : []]),
  system === PROPOSER ? proposer! : (sheets.push(f), '(stub)'));
// every sheet asked for below is a full one but the about-equal case's, which only lists its keys
const ask = async (fen: string, move: string, best: string | null, { history, ...opts }: ExplainOptions & { history?: History } = {}) => {
  const got = await explainMove(engines, { fen, move, best, history }, stub, opts) as Explained & { facts: ExplainerSheet };
  if ('top' in got.facts) sheets.push(facts = got.facts);
  return got;
};
try {
  const fen = 'r3k2r/1p1bbpp1/pqn1p2p/2ppP3/3P4/2PB1N2/PP1N1PPP/R2Q1RK1 w kq - 2 11';
  let r = await ask(fen, 'dxc5', 'c3c4');
  assert.deepEqual(r.result.rows.map(m => m.move), ['c4', 'dxc5']);
  // compared move == lichess's move: lichess's move is still the one explained, against the best other move
  r = await ask(fen, 'c4', 'c3c4');
  assert.notEqual(r.result.rows[1].move, 'c4');
  assert.deepEqual(r.result.rows.map(m => [m.kind, m.label]), [['best', 'compared, and best'], ['also', 'next best']]); // nothing marked worse
  assert.equal(r.result.rows[0].move, 'c4');

  // regression positions: the facts must carry the point a good answer makes
  r = await ask('1r3rk1/p1p2ppp/bb1q4/3p4/BP1Pn3/2P1B3/P4PPP/RN1QR1K1 b - - 4 16', 'Bc4', 'c7c6');
  assert.equal(r.result.rows[1].punish, true); // Black's own losing move: the evals are the mover's, for either side
  assert.equal(facts.opponent_threat!.move, 'f3'); // White threatens f3; c6 prepares Bc7 and Qxh2#
  assert.match(facts.alternative.if_opp_plays_the_threat_at_once!, /you Bc7 \[threatens Qxh2#\]/);
  assert.ok(r.result.lines.includes(facts.alternative.if_opp_plays_the_threat_at_once!)); // a link may play the threat line too
  calls = [];
  r = await ask('r4rk1/p1p2pp1/1pnb1q1p/3p1b2/P2P4/1NP2N2/1P2BPPP/R2QR1K1 b - - 0 13', 'Rfe8', 'c6e7', { depth: true });
  assert.match(r.text, /about as good as/); // equal moves: no LLM call, plain verdict, even with depth on
  assert.equal(r.result.equal, true); // and the panel offers Find plan
  assert.deepEqual(r.result.rows.map(m => [m.kind, m.label]), [['best', 'engine move'], ['also', 'about as good']]); // neither is marked worse
  assert.deepEqual([calls, r.concepts, r.read], [[], null, undefined]);
  assert.deepEqual([r.result.rows.map(m => m.move), r.result.lines, r.result.note], [['Ne7', 'Rfe8'], [], null]);
  assert.deepEqual(Object.keys(r.facts), ['fen', 'side_to_move', 'played', 'alternative', 'latest_sf_gap']); // stops at the scores
  r = await ask('rn3rk1/p1N2pbp/1p2p1p1/2p1n1B1/2P5/5b2/PP2BPPP/3R1RK1 w - - 0 15', 'Nxa8', 'g2f3');
  assert.match(r.facts.played.line_with_evals, /opp Bxe2 \[takes bishop, attacks your rook on d1, attacks your rook on f1/); // fork
  // the result: what the panel shows, row by row, and the lines a move link may play
  assert.deepEqual(r.result.rows, [{ kind: 'best', label: 'engine move', move: 'gxf3', eval: r.facts.alternative.latest_sf_eval },
    { kind: 'compared', label: 'compared', move: 'Nxa8', eval: r.facts.played.latest_sf_eval, punish: true }]);
  assert.notEqual(r.result.rows[0].eval, r.result.rows[1].eval);
  assert.deepEqual([r.result.head, r.result.text, r.result.note, r.result.shapes], [null, '(stub)', null, null]);
  assert.deepEqual((r.result.lines.slice(0, 1) as (string | boolean)[]).concat(r.result.lines.includes(r.facts.played.line_with_evals)), [r.facts.alternative.line_with_evals, true]);
  r = await ask('r3k1nr/4pp1p/p1ppb1p1/q3b3/N1B1P3/1P6/P1P2PPP/R1BQ1RK1 w kq - 1 12', 'Bd5', 'c1d2');
  assert.match(r.facts.played.line_with_evals, /opp cxd5 \[takes bishop/);
  assert.match(facts.alternative.if_opp_plays_the_threat_at_once!, /opp Bxc4 .* you Bxa5 \[takes queen/);
  r = await ask('2bq4/r4kb1/n3pn1r/p2pB1Qp/P2P2p1/N1PB4/5PPP/R4RK1 w - - 12 25', 'Qg6+', 'f2f3');
  assert.match(r.facts.played.line_with_evals, /opp Rxg6 \[takes queen/);
  r = await ask('r2q1rk1/pp1n1ppb/2p4p/b4p1P/3P4/2PBBN2/PP3PP1/R2QR1K1 w - - 0 16', 'Qd2', 'd1b3');
  assert.match(r.facts.alternative.line_with_evals, /you Qb3 \[[^\]]*pins opp's pawn on f7 to king on g8/);
  // with depth on and every idea failing its board checks: the result's note says so
  proposer = JSON.stringify([{ concept: 'wrong', claim: 'x', checks: [{ pos: 'start', op: 'king_square', args: { side: 'white' }, expect: 'h1' }] }]);
  r = await ask('r1br2k1/1pq1nppp/p1n1p3/8/2B1P3/1NQ1B3/PP3PPP/2R2RK1 w - - 0 1', 'Rcd1', 'f2f4', { depth: true });
  assert.deepEqual([r.read, r.concepts, r.result.note], [true, null, 'No positional idea passed the board checks.']);
  assert.match(r.facts.alternative.line_with_evals, /^1\. you f4 \[pawn gains space[,\]]/);
  // the knight on f3 is defended, but gxf3 opens the king: the line must say why White does not take back
  r = await ask('r2qr1k1/ppp2ppp/2bb1pn1/8/2PP4/4BN1P/PP1QNPP1/2R2RK1 w - - 0 1', 'b4', 'd4d5');
  assert.match(r.facts.played.line_with_evals, /opp Bxf3 \[takes knight, material -3, your recapture 2\.gxf3 fails \(line below\)\]/);
  assert.match(r.facts.played.line_with_evals, /\nWhy 2\.gxf3 fails: 2\. you gxf3 \[takes bishop/);
  assert.match(linkMoves('2.gxf3', r.result.lines), /data-line="b4 Bxf3 gxf3"/);
  // after d5 the threat move cannot be played: no threat line, so the note and then best play from the position, which a
  // move link can play
  assert.match(r.facts.alternative.if_opp_plays_the_threat_at_once!, /^the threat move is no longer legal after your move\. Best play: 1\. you d5 .* 1\.\.\. opp Bd7 /);
  assert.match(linkMoves('1...Bd7', r.result.lines), /data-line="d5 Bd7"/);
  // lichess game GgSKsisE: 36...Kh7 brings the position for the third time, and in 6jeKMycc 66.Kh3 lets Black do it with
  // 66...Qg7, where the engine's line stops one move short. From the FEN alone both still win
  for (const [at, from, sans, move, line] of [
    ['4rr2/p4pk1/5p1p/8/2p2PQ1/Pq1p2PP/1P1B3K/1R6 b - - 9 36', '4rrk1/p4p2/5p1p/8/2p2P2/Pq1p1QPP/1P1B3K/1R6 w - - 0 32',
      'Qg4+ Kh7 Qf5+ Kg7 Qg4+ Kh7 Qf5+ Kg7 Qg4+', 'Kh7', '36... you Kh7 (draw by repetition)'],
    ['8/p7/kpQ4R/5p2/5B2/6P1/1q4K1/8 w - - 7 66', '8/pk4q1/1pQ4R/5p2/5B2/6PK/8/8 b - - 0 62', 'Ka6 Qa4+ Kb7 Qc6+ Ka6 Kg2 Qb2+', 'Kh3', '66... opp Qg7 (draw by repetition)'],
  ]) {
    r = await ask(at, move, null, { history: { fen: from, sans: sans.split(' ') } });
    assert.deepEqual([facts.played.latest_sf_eval, facts.played.line_with_evals.endsWith(line), r.result.rows[1].punish], ['+0.00', true, false]);
    // the game ends there: nothing after the two lines to compare
    assert.deepEqual([facts.played.explained_fen, facts.after_each_line, facts.sf15_total_gap, facts.pawn_plan_only_in_better_line], [null, null, null, null]);
  }
  // game XgDwnCWx: White is losing and saves the game with 37.Kg3, which repeats: it prepares nothing
  r = await ask('5rk1/5pp1/7p/8/Q4nP1/3b1P1P/P2q1B1K/4R3 w - - 11 37', 'Kh1', 'h2g3',
    { history: { fen: '5rk1/4Rpp1/5n1p/8/Q5P1/3b1P1P/P2q1BK1/8 b - - 0 31', sans: 'Nd5 Re1 Nf4+ Kg3 Ne2+ Kg2 Nf4+ Kg3 Ne2+ Kh2 Nf4'.split(' ') } });
  assert.deepEqual([facts.alternative.latest_sf_eval, /draw by repetition/.test(facts.alternative.line_with_evals), facts.prepares], ['+0.00', true, null]);
  // Rh7+ is only bad at once because it repeats, not because it fails: the better move does not prepare it
  r = await ask('4r2k/2R3R1/p4p2/1p6/4P3/rP2K2P/6P1/8 w - - 7 36', 'g3', null,
    { history: { fen: '4r2k/2R4R/p4p2/1p6/4P3/rP2K2P/6P1/8 b - - 0 32', sans: 'Kg8 Rhg7+ Kh8 Rh7+ Kg8 Rhg7+ Kh8'.split(' ') } });
  assert.deepEqual([facts.alternative.move, facts.prepares], ['Kf4', null]);
  // Kramnik-Leko 2001: Qa1 prepares Bxd5, which fails at once to Qb6 hitting the queen on b2.
  // With depth on: the proposer, then the explainer with the concepts entry and the verified concepts after the pawn plan
  calls = [];
  const steps: string[] = [], sheetSeen: unknown[] = [];
  proposer = `Ideas:\n${JSON.stringify([
    { concept: 'king', claim: 'Your king is on g1.', checks: [{ pos: 'start', op: 'king_square', args: { side: 'white' }, expect: 'g1' }] },
    { concept: 'wrong', claim: 'x', checks: [{ pos: 'start', op: 'king_square', args: { side: 'white' }, expect: 'h1' }] }])}`;
  r = await ask('2rq1rk1/R2n1ppp/4p3/2pb4/5B2/6P1/1Q2PPBP/3R2K1 w - - 0 21', 'e4', 'b2a1',
    { model: 'claude-fable-5-2', depth: true, onStep: t => steps.push(t), onSheet: (...a) => sheetSeen.push([calls.length, ...a]), onText: () => {} });
  // the picked model proposes and writes; only the explainer streams; the panel gets the rows and
  // lines before any LLM call
  assert.deepEqual(calls, [[PROPOSER, 'claude-fable-5-2'], [systemFor(), 'claude-fable-5-2', 'streams']]);
  assert.deepEqual(sheetSeen, [[0, r.result.rows, r.result.lines]]);
  // the writer gets the trades; a trade on offer that neither main line takes has its own line, and a move link can play it
  const { trades } = facts.top!, offer = trades!.other_trades![0];
  assert.deepEqual([trades!.in_played_line, trades!.in_better_line], ['queens (23.Qxb6 Nxb6), leaving you: R R B B, opp: R R B N', null]);
  assert.deepEqual([offer.trade, offer.standing], ['bishops (21.Bxd5 exd5), leaving you: Q R R B, opp: Q R R N', 'about equal']);
  assert.deepEqual((sheets.at(-2) as { trades?: unknown }).trades, trades);
  assert.match(linkMoves('21.Bxd5 exd5', r.result.lines), /data-line="Bxd5 exd5"/);
  assert.deepEqual(steps, ['Looking for positional ideas', 'Asking the model']);
  // a pick of two models: the first proposes, the second writes; with depth off the proposer is not called
  const split: string[][] = [], by = async (system: string, f: object, model: string) => (split.push([system, model]), system === PROPOSER ? proposer! : '(stub)');
  await answer(r.facts, by, { model: 'm1+m2', depth: true });
  await answer(r.facts, by, { model: 'm1+m2' });
  assert.deepEqual(split, [[PROPOSER, 'm1'], [systemFor(), 'm2'], [systemFor(), 'm2']]);
  assert.deepEqual([r.read, r.concepts], [true, [{ concept: 'king', claim: 'Your king is on g1.', checked: ['now, before your move: your king on g1'] }]]);
  assert.equal(r.result.note, null);
  // an idea with an attack the text names: its shape is in the result, on the position it was checked in, with its key
  const drawing = await explainMove(engines, { fen: r.facts.fen, move: 'e4', best: 'b2a1' }, async system => (system === PROPOSER
    ? JSON.stringify([{ concept: 'diagonal', claim: 'x', checks: [{ pos: 'start', op: 'attacks', args: { from: 'g2', to: 'e4' }, expect: true }] }])
    : 'Your bishop on g2 already covers e4.'), { depth: true, sheet: async () => r.facts });
  assert.deepEqual(drawing.result.shapes, [[r.facts.fen, [{ orig: 'g2', dest: 'e4', brush: 'green' }]]]);
  assert.match(drawing.result.note!, /^On the board/);
  assert.equal(r.facts, facts);
  const order = Object.keys(facts);
  assert.equal(order[order.indexOf('pawn_plan_only_in_better_line') + 1], 'verified_concepts');
  assert.equal(facts.verified_concepts, r.concepts);
  assert.equal(facts.prepares!.move, 'Bxd5');
  assert.match(facts.prepares!.line_if_played_at_once, /opp Qb6 \[attacks your queen on b2/);
  // the result's lines hold the at-once line too, so the panel links its moves: it starts at the explained position
  assert.match(linkMoves('21.Bxd5 exd5 22.Rxd5 Qb6', r.result.lines), /data-line="Bxd5 exd5 Rxd5 Qb6">Qb6</);
  // Skoberne-Suarez 2012: Rf1 prepares Nxg6; at once the engine line avoids Qxh6, which fails to Qxf2+ (Rf1 guards f2).
  // With depth on and no claim list in the proposer's reply: the plain prompt, and the panel is told the reply was unread
  calls = [];
  proposer = 'No ideas.';
  r = await ask('r4rkb/ppR5/3Np1pp/4n3/5N2/4Q3/q4PPP/3R2K1 w - - 2 24', 'Re7', 'd1f1', { depth: true });
  assert.equal(facts.settled_within_two_moves, 'material'); // Re7 loses a knight at once
  assert.deepEqual(calls, [[PROPOSER, 'claude-fable-5-2'], [systemFor(), 'claude-opus-5-6']]); // the default pick: one model for the ideas, one writes
  assert.deepEqual([r.read, r.concepts, 'verified_concepts' in facts, facts.verified_concepts], [false, null, true, null]);
  assert.equal(r.result.note, 'Could not read the positional ideas in the reply.');
  assert.ok(!r.result.lines.includes(facts.prepares!.follow_up_fails!)); // it starts mid-line: a link could not play it
  assert.equal(facts.prepares!.move, 'Nxg6');
  assert.match(facts.prepares!.follow_up_fails!, /^Why 25\.Qxh6 fails: 25\. you Qxh6 .* 25\.\.\. opp Qxf2\+ /);
  assert.equal(facts.prepares!.better_move_guards, 'f2');

  // Find plan on a quiet position: our own engine picks f4, the planner's checks run on its line, the writer gets PLAN_SYSTEM
  const quiet = 'r1br2k1/1pq1nppp/p1n1p3/8/2B1P3/1NQ1B3/PP3PPP/2R2RK1 w - - 0 1', planCalls: unknown[] = [], planSteps: string[] = [];
  // and one manoeuvre beyond the line: the b3 knight to the b6 hole, backed by its route; one with no route check and a
  // second one (to d6, which every short route reaches only over a square a black pawn covers) are dropped
  const toHole = (square: string, checks: Check[]) => ({ concept: 'knight to the hole', claim: `Later the knight heads for ${square}.`, beyond_line: true,
    targets: [{ square, kind: 'occupy' }], checks });
  const holeChecks = (sq: string, moves: Expect = 3) => [{ pos: 'start', op: 'route', args: { from: 'b3', to: sq }, expect: moves },
    { pos: 'start', op: 'pawn_can_ever_attack', args: { square: sq, side: 'black' }, expect: false }];
  const kingside = JSON.stringify([{ concept: 'kingside space', claim: 'f4 grabs space.', targets: [{ square: 'f4', kind: 'occupy' }],
    checks: [{ pos: 'start', op: 'piece_on', args: { square: 'f4' }, expect: 'empty' }, { pos: 'best:1', op: 'piece_on', args: { square: 'f4' }, expect: 'white pawn' }] },
  toHole('c5', [holeChecks('c5')[1]]), toHole('b6', holeChecks('b6')), toHole('d6', holeChecks('d6', 'more than 4'))]);
  const planStub = async (system: string, f: object, model: string) => (planCalls.push([system, model]), system === PLANNER ? kingside : (sheets.push(f), 'Push to **f4** with 1.f4.'));
  const plan = await findPlan(engines, quiet, planStub, { onStep: t => planSteps.push(t) });
  assert.deepEqual(planCalls, [[PLANNER, 'claude-fable-5-2'], [PLAN_SYSTEM, 'claude-opus-5-6'], [PLAN_PICKER, 'claude-fable-5-2']]); // the default pick
  assert.deepEqual(planSteps, ['Looking for plan ideas', 'Asking the model']);
  assert.deepEqual([plan.facts.plan_kind, plan.facts.side_to_move], ['positional', 'White']);
  assert.match(plan.facts.best.line_with_evals, /^1\. you f4 \[pawn gains space/);
  // the plan's result: a head over one row, the engine line to link, the shapes for the board
  assert.deepEqual(plan.result, { head: { label: 'Plan for White', pill: 'Positional' },
    rows: [{ kind: 'best', label: 'first move', move: 'f4', eval: plan.facts.best.latest_sf_eval }],
    text: 'Push to **f4** with 1.f4.', lines: plan.result.lines, note: null, structure: plan.result.structure,
    shapes: [[quiet, [{ orig: 'f2', dest: 'f4', brush: 'green' }, { orig: 'f4', brush: 'green' }]]] });
  // its pawn structure's box: the plans are held against the engine's lines
  assert.match(plan.result.structure!.text, /^### Open d-file\n\nThe d-pawns are gone/);
  assert.deepEqual(plan.result.structure, structureBox(position(quiet), plan.result.lines));
  // the engine's three best lines link too, each from the same position
  assert.equal(plan.result.lines[0], plan.facts.best.line_with_evals);
  assert.equal(plan.result.lines.length, 4);
  for (const l of plan.result.lines.slice(1)) sanToUci(quiet, linePlies(l)[0].map(m => m.san));
  assert.match(linkMoves(md(plan.result.text), plan.result.lines), /<strong>f4<\/strong> with <a href="#" data-line="f4">1\.f4<\/a>/);
  assert.deepEqual(plan.ideas.map(i => [i.concept, i.beyond_line, i.targets.map(t => t.square)]), [['kingside space', undefined, ['f4']], ['knight to the hole', true, ['b6']]]);
  assert.deepEqual(plan.ideas[1].checked, ['now, before your move: the piece on b3 can reach b6 in 3 moves, the other pieces standing still',
    "now, before your move: a pawn of the opponent's can still ever attack b6: no"]);
  assert.match(plan.facts.imbalances.yours!.join(), /hole b6/);
  assert.equal(plan.facts.also_good, null); // h3 is the engine's second move, but too far behind f4 to call about as good
  // Stein-Ljubojevic 1971 (Marovic p16): Nf6, the book's move, is about as good as the engine's Bf8. The planner never
  // sees it; the writer gets it with its labelled line, and the panel shows it as a second row whose line links
  const seen: [string, boolean][] = [];
  const closeStub = async (system: string, f: object) => (seen.push([system, 'also_good' in f]), system === PLANNER
    ? JSON.stringify([{ concept: 'king', claim: 'Your king is on g8.', checks: [{ pos: 'start', op: 'king_square', args: { side: 'black' }, expect: 'g8' }] }])
    : (sheets.push(f), '(stub)'));
  const p16 = await findPlan(engines, '3r2k1/1pn2qbp/pN1p2p1/P1pP1p1n/2N5/3Q4/1PPB1PPP/4R1K1 b - - 2 21', closeStub);
  assert.deepEqual(seen, [[PLANNER, false], [PLAN_SYSTEM, true], [PLAN_PICKER, true]]); // the rule picker gets the writer's sheet
  assert.deepEqual(p16.result.rows.map(m => [m.kind, m.move]), [['best', 'Bf8'], ['also', 'Nf6']]);
  assert.match(p16.facts.also_good!.line_with_evals, /^21\.\.\. you Nf6 \[attacks opp's pawn on d5/);
  assert.deepEqual(p16.result.lines.slice(0, 2), [p16.facts.best.line_with_evals, p16.facts.also_good!.line_with_evals]);
  // no idea holds: the writer goes by the engine's lines
  planSteps.length = 0;
  assert.equal((await findPlan(engines, quiet, async system => (planSteps.push(system), system === PLAN_SYSTEM ? 'Push 1.f4.' : '[]'))).text, 'Push 1.f4.');
  assert.deepEqual(planSteps, [PLANNER, PLAN_SYSTEM, PLAN_PICKER]);

  // every field the explainer and judge prompts quote is on a fact sheet built above, so a renamed field fails here
  const keys = new Set<string>();
  const walk = (v: unknown) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (!Array.isArray(v)) keys.add(k); walk(x); } };
  sheets.forEach(walk);
  const notFields = ['you', 'opp', 'check', 'yes', 'partly', 'no', 'tie', 'labelled', 'line', 'term', 'none', 'tactical', 'positional', 'must', 'forced', 'hole', 'material', 'mate']; // quoted labels and verdict values
  const [facts1, facts2] = [systemFor(), PLAN_SYSTEM].map(p => p.split('After the text, write a line')[0]); // what follows quotes the checks' format
  const quoted = new Set([...(LEGEND + JUDGE + PAIR + facts1 + facts2).matchAll(/"([a-z][a-z0-9_]*)"/g)].map(m => m[1]));
  assert.deepEqual([...quoted].filter(k => !keys.has(k) && !notFields.includes(k)), []);
  // the landing page: every position it can show is what its saved line gives, and every move link shows the move it plays
  const page = readFileSync('site/index.html', 'utf8');
  type Ply = { san: string; from: string; to: string; fen: string };
  const games: Record<string, { lines: Record<string, Ply[]> }> = JSON.parse(page.match(/<script type="application\/json" id="games">(.*?)<\/script>/)![1]);
  const played: Record<string, Ply[]> = Object.assign({}, ...['explain', 'plan', 'punish'].map(g => games[g].lines));
  for (const [{ fen }, ...plies] of Object.values(played)) {
    const pos = position(fen);
    sanToUci(fen, plies.map(p => p.san)).forEach((uci, i) => {
      pos.play(parseUci(uci)!);
      assert.equal(plies[i].fen, makeFen(pos.toSetup()));
      if (!plies[i].san.startsWith('O-O')) assert.equal(uci.slice(0, 4), plies[i].from + plies[i].to);
    });
  }
  const links = [...page.matchAll(/data-m="(\w+) (\d+)">([^<]+)</g)];
  assert.ok(links.length > 10);
  for (const [, line, i, text] of links) assert.equal(text.replace(/^\d+\.+/, ''), played[line][+i].san);
  assert.match(games.punish.lines.mate.at(-1)!.san, /#$/); // the diagram's caption promises mate in three
  engines.save?.(); // a full run only: a failed one would leave out the searches after the failure
  console.log('ok');
} finally {
  engines.quit();
}
