// The named pawn structures (the isolated queen pawn, the Carlsbad, ...) and the standard plans in them, for the Plan tab:
// written for both sides, shown for the side to move. Pure board code, no LLM. The plans are general knowledge about the
// structure, not advice for the one position, so each is shown only while the board still allows it, and marked when one of
// the engine's lines, once there are any, carries it out.

import { SquareSet, makeFen, makeSquare, opposite, parseSan, parseSquare, squareFile, squareRank } from './chessops.ts';
import { linePlies, material } from './explain.ts';
import type { Color, Position, Role, Square } from './chessops.ts';
import type { LinePly } from './explain.ts';
import type { BoardShapes } from './lichess.ts';

/** The board as a structure is described: from one side's view, "my" pawns moving up the board. A square is named as
    White sees it, also when "my" side is Black (then d4 stands for d5). */
interface View {
  /** Has my (their) side a pawn on one of these squares ("c6 c7")? */
  my: (squares: string) => boolean;
  their: (squares: string) => boolean;
  /** Has my (their) side no pawn on any of these files ("ce")? */
  iLack: (files: string) => boolean;
  theyLack: (files: string) => boolean;
  /** Has my (their) side more pawns on these files than the other? */
  iMore: (files: string) => boolean;
  theyMore: (files: string) => boolean;
  /** Has my (their) side a piece of this role? */
  mine: (role: Role) => boolean;
  theirs: (role: Role) => boolean;
  /** Has my (their) side a piece of this role on one of these squares? */
  mineOn: (role: Role, squares: string) => boolean;
  theirsOn: (role: Role, squares: string) => boolean;
  /** Has my (their) side its bishop of this colour, the colour as White sees it ("light" is dark when my side is Black)? */
  myBishop: (colour: Shade) => boolean;
  theirBishop: (colour: Shade) => boolean;
  /** Can my (their) side attack a king on the kingside: a queen of its own, the enemy king on the e- to h-file? */
  iAttack: boolean;
  theyAttack: boolean;
  /** Is "my" side White? */
  white: boolean;
}
type Shade = 'light' | 'dark';
/** One standard plan. `text` names squares as View does, and {light} and {dark} for the colours. `push`: the pawn moves that carry it out, by the square the pawn
    lands on: the plan is shown only while a pawn can still get to one of them, and is marked when the engine's line plays
    one. `by`: other moves that carry it out, for the mark alone: a piece and its square ("Ne5") or file ("Rc"), or a
    pawn's move ("cxd5"). `at`: the squares it wants a piece on: those with a pawn on them, or covered by an enemy pawn, are
    left out of {at} in the text, and with none left there is no such plan. `when`: what else must hold on the board. */
interface Plan { text: string; push?: string; by?: string; at?: string; when?: (v: View) => boolean }
/** One structure: `is` recognises it from the view of the side whose plans are `mine`. `idea`: what it gives each side, {I} and
    {They} being their colours. No `theirs`: it is the same from both sides, and is read from the side to move's. `opening`: its name
    comes from an opening, so with "my" side Black it is that opening's with colours reversed, or has the name given here where
    players know that one by a name of its own. */
interface Structure { name: string; opening?: true | string; idea: string; is: (v: View) => boolean; mine: Plan[]; theirs?: Plan[] }

/** Is the d-file open or half-open for "my" side, with no enemy pawn across the middle on it (a gambit, or half of a trade)? */
const dOpen = (v: View) => v.iLack('d') && !v.their('d4 d3');
const trade = (v: View) => v.mine('knight') || v.mine('bishop'), theyTrade = (v: View) => v.theirs('knight') || v.theirs('bishop');

/** The structures, the first that fits wins: the narrower ones stand before the wider ones they are a case of. */
export const STRUCTURES: Structure[] = [
  {
    name: 'Hanging pawns',
    idea: "{I}'s c- and d-pawns stand side by side with no pawn next to them. They take space and central squares, but only pieces can guard them.",
    is: v => v.my('c4') && v.my('d4') && v.iLack('be') && v.theyLack('cd'),
    mine: [
      { text: 'Break with d4-d5, to open lines for the pieces or to get a passed d-pawn.', push: 'd5' },
      { text: 'Keep the pieces on and play against the king: a knight on e5, a bishop and the queen aimed at h7.', by: 'Ne5', at: 'e5', when: v => v.iAttack && v.mine('knight') && v.myBishop('light') },
      { text: 'Keep the two pawns side by side until a push gains something: once one has moved, the other is easy to block.' },
    ],
    theirs: [
      { text: 'Trade pieces. With fewer of them left the two pawns are targets, not an attacking centre.', when: theyTrade },
      { text: 'Hit the pair with a pawn, b6-b5 or e6-e5, to leave one of them isolated.', push: 'b5 e5' },
      { text: 'Put the rooks on the c- and d-files. When one pawn advances, block the pair with a piece.', by: 'Rc Rd', when: v => v.theirs('rook') },
    ],
  },
  {
    name: 'Isolated queen pawn',
    idea: "{I}'s d4-pawn has no neighbour to guard it. It gives space, open lines and the e5-square, but it is a lasting weakness once the pieces come off.",
    is: v => v.my('d4') && !v.my('d5 d6') && v.iLack('ce') && v.theyLack('d') && !v.theyLack('ce'),
    mine: [
      { text: 'Break with d4-d5 when the other side has too little control of that square. It opens lines and gets rid of the weak pawn.', push: 'd5' },
      { text: 'Attack the king while the pieces are on: a knight on e5, the queen and a bishop aimed at h7, a rook swinging over along the third rank.', by: 'Ne5', at: 'e5', when: v => v.iAttack && v.mine('knight') && v.myBishop('light') && v.mine('rook') },
      { text: 'Avoid trades, above all of the {light}-squared bishop. The pawn gets weaker with every piece that goes.', when: v => v.myBishop('light') },
    ],
    theirs: [
      { text: 'Block the pawn: a knight on d5 stops the break and cannot be driven off by a pawn.', by: 'Nd5', at: 'd5', when: v => v.theirs('knight') },
      { text: 'Trade minor pieces. The attack fades and the pawn stays weak.', when: theyTrade },
      { text: 'Once the pawn is blocked, pile up on it along the d-file.', by: 'Rd', when: v => v.theirs('rook') },
    ],
  },
  {
    name: 'Carlsbad structure',
    idea: "{I} has the half-open c-file and plays on the queenside. {They} has the half-open e-file and looks at e4 and the kingside.",
    is: v => v.my('d4') && v.their('d5') && v.iLack('c') && !v.iLack('e') && !v.my('e4 e5 e6 e7') && v.theyLack('e') && !v.their('c4') && v.their('c6 c7'),
    mine: [
      { text: 'Minority attack: push the b-pawn to b5 and trade it on c6, to leave a weak pawn there.', push: 'b4 b5' },
      { text: 'Play f2-f3 and e3-e4 for a strong centre, when the pieces are placed to support it.', push: 'e4' },
      { text: 'Use the half-open c-file: double rooks there.', by: 'Rc', when: v => v.mine('rook') },
      { text: 'Put a knight on c5, where it presses on b7.', by: 'Nc5', at: 'c5', when: v => v.mine('knight') && v.their('b7') },
    ],
    theirs: [
      { text: 'Put a knight on e4 and turn to the kingside. The half-open e-file helps.', by: 'Ne4', at: 'e4', when: v => v.theyAttack && v.theirs('knight') && !v.my('f3') },
      { text: 'Free the position with c6-c5, often after b7-b6, and accept an isolated pawn or hanging pawns in return for active pieces.', push: 'c5' },
      { text: 'Once the enemy b-pawn is on b4, consider b7-b5 and a knight on c4. It leaves the c-pawn backward, so the knight has to get there.', push: 'b5', when: v => v.my('b4') && v.theirs('knight') },
    ],
  },
  {
    name: 'Stonewall',
    idea: "{I}'s pawns hold e5 and fix the centre, which gives a free hand on the kingside. The price is a hole on e4 and a {dark}-squared bishop shut in behind them.",
    is: v => v.my('d4') && v.my('e3') && v.my('f4') && v.their('d5') && !v.their('e4'),
    mine: [
      { text: 'Attack on the kingside behind a knight on e5, but only with enough control of e4.', by: 'Ne5', at: 'e5', when: v => v.iAttack && v.mine('knight') },
      { text: 'Bring the bad bishop, shut in by its own pawns, out to the kingside by way of d2 and e1, or trade it.', when: v => v.mineOn('bishop', 'c1 d2') },
      { text: 'Challenge the centre with c3-c4, often after b2-b3.', push: 'c4' },
    ],
    theirs: [
      { text: 'Settle a knight on e4. No pawn can drive it off.', by: 'Ne4', at: 'e4', when: v => v.theirs('knight')  },
      { text: 'Trade the {light}-squared bishops: the squares the wall gave up get weaker still.', when: v => v.theirBishop('light') && v.myBishop('light') },
      { text: 'Open the c-file and gain space on the queenside, away from the attack.', by: 'Rc', when: v => v.theirs('rook') },
    ],
  },
  {
    name: 'Sicilian with a pawn on d5',
    opening: true,
    idea: "{I} has more pawns on the queenside, {They} more on the kingside. Each side pushes where it has more.",
    is: v => v.my('d5') && v.iLack('e') && !v.iLack('c') && v.their('d6') && v.their('e5') && !v.their('d4') && v.theyLack('c') && v.iMore('abc') && v.theyMore('efgh'),
    mine: [
      { text: 'Advance the queenside majority: b2-b4, then c4-c5 to make a passed pawn.', push: 'b4 c4 c5' },
      { text: 'Once the f-pawn has come to f5, look at g2-g4 to break up the pawn front and win the light squares.', push: 'g4', when: v => v.their('f5') },
    ],
    theirs: [
      { text: 'Advance the kingside majority with f7-f5 and play for an attack.', push: 'f5' },
      { text: 'Slow the queenside pawns down: fix them with a7-a5, or hit them with b7-b5.', push: 'a5 b5' },
      { text: 'Keep the {dark}-squared bishop. It looks bad behind e5 but supports the attack, and the enemy {light}-squared bishop has less to do.', when: v => v.theirBishop('dark') && v.myBishop('light') },
    ],
  },
  {
    name: 'Sicilian with a hole on d5',
    opening: true,
    idea: "{They}'s e5-pawn takes space, but no pawn can guard d5 any more and the d6-pawn is left behind. The fight is about d5.",
    is: v => v.my('e4') && dOpen(v) && !v.their('d5') && v.their('d6') && v.their('e5') && v.theyLack('c'),
    mine: [
      { text: 'Put a knight on d5, with enough pieces behind it to take back with a piece and keep the square.', by: 'Nd5', at: 'd5', when: v => v.mine('knight') },
      { text: 'Remove the defenders of d5: trade the f6-knight with Bg5, or chase it with g4-g5.', by: 'Bg5 g5', when: v => v.myBishop('dark') && v.theirsOn('knight', 'f6') },
      { text: 'Push f4-f5 to keep the enemy bishop from e6, where it would cover d5.', push: 'f5', when: v => v.theirBishop('light') && !v.theirsOn('bishop', 'e6') },
    ],
    theirs: [
      { text: 'Break with d6-d5. If it works, the hole is gone and the pieces come alive.', push: 'd5' },
      { text: 'Press on the half-open c-file, so that the c3-knight cannot leave without losing something behind it.', by: 'Rc', when: v => v.theirs('rook') && v.my('c2') && v.mineOn('knight', 'c3') },
      { text: 'Play b7-b5 to undermine the control of d5: it hits a pawn on c4, and b5-b4 drives a knight from c3.', push: 'b5 b4' },
    ],
  },
  {
    name: 'Hedgehog',
    opening: true,
    idea: "{I} has more space. {They} has a compact wall with few weaknesses, and waits for the right moment to push to d5 or b5.",
    is: v => v.my('c4') && v.my('e4') && dOpen(v) && v.their('d6') && v.their('e6') && v.theyLack('c'),
    mine: [
      { text: 'Hold back the breaks on d5 and b5 first. The extra space only counts while they are stopped.' },
      { text: 'Open the queenside once the pieces are the more active ones: c4-c5.', push: 'c5' },
      { text: 'Hit the pawn on b6 with a4-a5.', push: 'a5', when: v => v.their('b6') },
      { text: 'After a few trades, press on the d6-pawn along the d-file.', by: 'Rd', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Prepare d6-d5. It is the move that frees everything, so keep it in the air every move.', push: 'd5' },
      { text: 'Break with b6-b5, above all when the enemy {light}-squared bishop has left the f1-a6 diagonal.', push: 'b5', when: v => v.myBishop('light') },
      { text: 'If neither break works, wait behind the pawns or start g7-g5 with a rook on g8.', push: 'g5', when: v => v.theyAttack && v.theirs('rook') },
    ],
  },
  {
    name: 'Maroczy bind',
    opening: true,
    idea: "The pawns on c4 and e4 hold d5, so {They} cannot easily free the game with a push there. {I} has the space, and d4 is the square left behind.",
    is: v => v.my('c4') && v.my('e4') && dOpen(v) && !v.their('d5') && v.their('d6 d7') && v.theyLack('c') && v.their('e7 e6'),
    mine: [
      { text: 'Keep the pieces on. The other side is short of room, and trades would ease that.', when: trade },
      { text: 'Put a knight on d5. If it is taken, choose the pawn to take back with: the e-pawn to press on e7, the c-pawn to use the c-file.', by: 'Nd5', at: 'd5', when: v => v.mine('knight') && v.their('e7') },
      { text: 'Expand with f2-f4, then break with e4-e5 or f4-f5.', push: 'f4 e5 f5' },
    ],
    theirs: [
      { text: 'Trade minor pieces. Each trade eases the lack of space.', when: theyTrade },
      { text: 'Break with d7-d5. It is the move that frees everything.', push: 'd5', when: v => v.their('e6') },
      { text: 'Break with b7-b5, prepared by a7-a6 and a rook on b8.', push: 'b5' },
      { text: 'Break with f7-f5 against the e4-pawn.', push: 'f5' },
      { text: 'Play a7-a5-a4 to hold the queenside and gain c5 for a knight.', push: 'a5 a4', when: v => v.theirs('knight') },
    ],
  },
  {
    name: 'Space advantage with d5 against d6 and e7',
    idea: "The d5-pawn takes c6 and e6 from {They}'s pieces. The c-file is open, and much depends on it.",
    is: v => v.my('d5') && v.my('e4') && v.iLack('c') && v.their('d6') && v.their('e7') && v.theyLack('c'),
    mine: [
      { text: 'Take the c-file and aim for the seventh rank.', by: 'Rc', when: v => v.mine('rook') },
      { text: 'Avoid trades, and gain more space on both wings before opening anything.', when: trade },
    ],
    theirs: [
      { text: 'Trade pieces to ease the lack of space.', when: theyTrade },
      { text: 'Contest the c-file. Without it the lack of space hurts more.', by: 'Rc', when: v => v.theirs('rook') },
      { text: 'Challenge the centre with e7-e6 or f7-f5, but only when the weak pawns left behind can be guarded.', push: 'e6 f5' },
    ],
  },
  {
    name: 'Benoni structure',
    opening: true,
    idea: "{I} has the extra pawn in the centre, {They} the extra pawn on the queenside and the half-open e-file. Both majorities want to run.",
    is: v => v.my('d5') && v.iLack('c') && !v.iLack('e') && v.their('c5') && v.their('d6') && v.theyLack('e') && !v.their('d4'),
    mine: [
      { text: 'Break with e4-e5, prepared by f2-f4, for an attack or a passed d-pawn.', push: 'e5' },
      { text: 'Put a knight on c4, where it hits d6 and supports e4-e5.', by: 'Nc4', at: 'c4', when: v => v.mine('knight') },
      { text: 'Hold up the queenside pawns with a2-a4.', push: 'a4' },
      { text: 'Keep the pieces on: the central majority is strongest in the middlegame.', when: trade },
    ],
    theirs: [
      { text: 'Advance the queenside majority: b7-b5, then c5-c4.', push: 'b5 c4' },
      { text: 'Press on e4 along the half-open e-file, to keep the centre pawns from moving.', by: 'Re', when: v => v.theirs('rook') && v.my('e4') },
      { text: 'Trade pieces: the queenside majority gives a distant passed pawn in the endgame.', when: theyTrade },
    ],
  },
  {
    name: 'Symmetrical Benoni',
    opening: true,
    idea: "The centre is fixed and the e-file is open. {I} has more space, {They} is cramped but has few weaknesses.",
    is: v => v.my('c4') && v.my('d5') && v.iLack('e') && v.their('c5') && v.their('d6') && v.theyLack('e') && !v.their('d4'),
    mine: [
      { text: 'Gain space on the kingside with f2-f4 and g2-g4. The other side has little room to answer it.', push: 'f4 g4' },
      { text: 'Fight for e4. A knight there also hits d6.', by: 'Ne4', at: 'e4', when: v => v.mine('knight') },
      { text: 'Avoid trades, which would ease the cramped side.', when: trade },
    ],
    theirs: [
      { text: 'Control e4 and put a knight on it.', by: 'Ne4', at: 'e4', when: v => v.theirs('knight') },
      { text: 'Trade minor pieces, for example with Bf5 and Ne4.', by: 'Bf5 Ne4', at: 'e4', when: v => v.theirs('knight') && v.theirs('bishop') },
      { text: 'Break with b7-b5, even as a sacrifice, to get at the d5-pawn.', push: 'b5' },
      { text: 'Meet f2-f4 with f7-f5, before the kingside is taken away.', push: 'f5', when: v => v.my('f4') },
    ],
  },
  {
    name: 'Closed Spanish centre',
    opening: true,
    idea: "The centre is locked, so the play is on the wings: {I} has more room on the kingside, {They} on the queenside.",
    is: v => v.my('d5') && v.my('e4') && v.my('c3 b4') && v.their('c4') && v.their('d6') && v.their('e5'),
    mine: [
      { text: 'Build up on the kingside: a knight to f5 by way of f1 and g3, often with g2-g4.', by: 'Nf1 Ng3 Nf5', when: v => v.iAttack && v.mine('knight') },
      { text: 'Open the a-file with a2-a4 at the right moment, and use the greater room to take it over.', push: 'a4' },
      { text: 'Break with f2-f4.', push: 'f4' },
    ],
    theirs: [
      { text: 'Play on the queenside with a7-a5 and b5-b4. In this centre the room there is on this side.', push: 'a5 b4' },
      { text: 'Put a knight on c5.', by: 'Nc5', at: 'c5', when: v => v.theirs('knight') },
      { text: 'Break with f7-f5 when the enemy knights are far from f5.', push: 'f5' },
    ],
  },
  {
    name: "King's Indian centre with an open c-file",
    opening: true,
    idea: "The centre is locked and the c-file is open. For {I} it is the way in, and {They} needs it covered before an attack on the kingside can work.",
    is: v => v.my('d5') && v.my('e4') && v.iLack('c') && v.their('d6') && v.their('e5') && !v.their('d4') && v.theyLack('c'),
    mine: [
      { text: 'Take the c-file. Cover the entry squares at home first, then aim for the seventh rank.', by: 'Rc', when: v => v.mine('rook') },
      { text: 'Gain queenside space with a2-a4-a5.', push: 'a4 a5' },
    ],
    theirs: [
      { text: 'Contest the c-file. If the other side gets it alone, a kingside attack often comes too late.', by: 'Rc', when: v => v.theirs('rook') },
      { text: 'Play f7-f5 for the f-file and pressure on e4.', push: 'f5' },
      { text: 'Put a knight on c5, after a7-a5 has stopped b2-b4.', by: 'Nc5', at: 'c5', when: v => v.theirs('knight') && !v.my('b4 b5') },
    ],
  },
  {
    name: "King's Indian centre with a pawn on c5",
    opening: true,
    idea: "The centre is locked, so there is time for slow play on the wings. {I} opens lines with a push to b4 or f4, {They} with one to f5.",
    is: v => v.my('d5') && v.my('e4') && v.their('c5') && v.their('d6') && v.their('e5'),
    mine: [
      { text: 'Open the b-file with b2-b4 and come in there.', push: 'b4' },
      { text: 'Break with f2-f4 when the pieces are ready for the open lines.', push: 'f4' },
      { text: 'Trade the {light}-squared bishops. It takes the sting out of the kingside attack.', when: v => v.myBishop('light') && v.theirBishop('light') && v.theyAttack },
    ],
    theirs: [
      { text: 'Attack on the kingside with f7-f5. Then f5-f4 and g6-g5-g4 is slower and stronger, taking on e4 quicker and safer.', push: 'f5 f4' },
      { text: 'Gain room with h7-h5-h4, and trade the bad bishop by way of h6.', push: 'h5 h4', when: v => v.theirBishop('dark') },
    ],
  },
  {
    name: "King's Indian centre",
    opening: true,
    idea: "The pawn chains point the way: {I}'s towards the queenside, {They}'s towards the kingside. Each side attacks the chain of the other.",
    is: v => v.my('d5') && (v.my('e4') || v.my('c4') && v.my('e2 e3')) && !v.iLack('c') && v.their('d6') && v.their('e5') && v.their('c6 c7'),
    mine: [
      { text: 'Support the centre with e2-e4.', push: 'e4' },
      { text: 'Break with c4-c5 against the base of the pawn chain, then come in on the c-file.', push: 'c5' },
      { text: 'Trade the {light}-squared bishops. It takes the sting out of the kingside attack.', when: v => v.myBishop('light') && v.theirBishop('light') && v.theyAttack },
      { text: 'Slow the kingside down before going on, for example with g2-g4.', push: 'g4', when: v => v.theyAttack && !v.their('g4 f4') },
    ],
    theirs: [
      { text: 'Attack with f7-f5-f4 and then g6-g5-g4. It is a race against c4-c5.', push: 'f5 f4 g4', when: v => v.theyAttack },
      { text: 'Take on e4 after f7-f5 instead, for the f-file and pressure on the e-pawn.', when: v => v.their('f5') && v.my('e4') && v.theirs('rook') },
      { text: 'Loosen the centre with c7-c6.', push: 'c6' },
      { text: 'Hold the queenside with c7-c5.', push: 'c5' },
    ],
  },
  {
    name: "King's Indian centre with e4 free for a piece",
    opening: true,
    idea: "{I}'s e-pawn is gone, so e4 is free for a piece, and {They}'s kingside pawns can roll. Whoever controls e4 decides which of the two counts.",
    is: v => v.my('c4') && v.my('d5') && v.iLack('e') && v.their('d6') && v.their('e5') && !v.their('e4 d4') && !v.theyLack('c'),
    mine: [
      { text: 'Put a piece on e4, best a knight, and keep the enemy pawns from getting past it.', by: 'Ne4 Be4', at: 'e4', when: v => v.mine('knight') },
      { text: 'Stop the enemy centre pawns before they roll: cover e4, and meet e5-e4 or f5-f4 with a blockade.', when: v => v.their('f5') },
      { text: 'Open the queenside with b2-b4 or c4-c5.', push: 'b4 c5' },
    ],
    theirs: [
      { text: 'Use the e- and f-pawns: push one of them when it gains time or opens a line for the bishop.', when: v => v.their('f5') },
      { text: 'Use the open line on the f-file, and trade the piece that lands on e4.', when: v => v.theyLack('f') },
      { text: 'Hold up the queenside with a7-a5 or b7-b6.', push: 'a5 b6' },
    ],
  },
  {
    name: "King's Indian centre with tension",
    opening: "King's Indian Attack centre",
    idea: "{I}'s c4- and d4-pawns take more space, and {They} holds on to e5. The tension lasts until somebody closes the centre or trades in it, and that choice decides the plans.",
    is: v => v.my('c4') && v.my('d4') && !v.iLack('e') && v.their('d6') && v.their('e5') && v.their('c6 c7'),
    mine: [
      { text: 'Close the centre with d4-d5 to gain space, best when it gains time on a piece. The play then turns to the queenside, with c4-c5.', push: 'd5' },
      { text: 'Take the full centre with e2-e4.', push: 'e4' },
      { text: 'Keep the tension while there are useful moves left. Each side would like the other one to decide.' },
      { text: 'Take on e5 to open the d-file, when the rooks can use it.', by: 'dxe5' },
    ],
    theirs: [
      { text: 'Take on d4 and press on the e4-pawn, with a rook on e8 and a knight on c5.', by: 'exd4 Re8 Nc5', when: v => v.my('e4') && v.theirs('rook') && v.theirs('knight') },
      { text: 'Push e5-e4 to gain space in front of the king, when the pawn can be held there.', push: 'e4' },
      { text: 'Once the centre is closed, attack on the kingside with f7-f5.', push: 'f5' },
      { text: 'Cover d5 with c7-c6. It also makes room for the queen on c7.', push: 'c6' },
    ],
  },
  {
    name: "Open King's Indian centre",
    opening: true,
    idea: "{I} has more space and the half-open d-file against d6. {They} has active pieces, with c5 and e5 for them and e4 to aim at.",
    is: v => v.my('c4') && v.my('e4') && dOpen(v) && !v.their('d5') && v.their('d6') && v.their('c6 c7') && v.theyLack('e'),
    mine: [
      { text: 'Press on the d6-pawn along the d-file.', by: 'Rd', when: v => v.mine('rook') },
      { text: 'Expand with f2-f4, and break with e4-e5 or f4-f5 when the pieces stand behind it.', push: 'f4 e5 f5' },
      { text: 'Avoid trades. The extra space needs pieces on the board.', when: trade },
    ],
    theirs: [
      { text: 'Break with d6-d5. If it works, it solves every problem at once.', push: 'd5' },
      { text: 'Put a knight on c5 and press on e4. A pawn on a5 keeps it there.', by: 'Nc5', at: 'c5', when: v => v.theirs('knight') },
      { text: 'Put a knight on e5, where it hits c4.', by: 'Ne5', at: 'e5', when: v => v.theirs('knight') },
      { text: 'Trade a pair or two of minor pieces to ease the lack of space.', when: theyTrade },
    ],
  },
  {
    name: 'Fixed centre, e4 against e5, with the d-file open',
    idea: "The c6-pawn covers d5, but {I}'s pawn on c4 can no longer cover d4. That hole, and the open d-file, are what the play is about.",
    is: v => v.my('c4') && v.my('e4') && v.iLack('d') && v.their('e5') && v.their('c6') && v.theyLack('d'),
    mine: [
      { text: 'Push c4-c5 to gain space and the d6-square for a piece.', push: 'c5' },
      { text: 'Guard d4. It is the one hole in the camp, and a knight there would be hard to remove.' },
      { text: 'Take the d-file, and gain space on the queenside.', by: 'Rd', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Bring a knight to d4. No pawn can drive it off.', by: 'Nd4', at: 'd4', when: v => v.theirs('knight') },
      { text: 'Stop c4-c5: a7-a5 and a knight on c5.', when: v => v.theirs('knight') && !v.my('c5 b4') },
      { text: 'Trade the {dark}-squared bishops, since the enemy one guards d4.', when: v => v.theirBishop('dark') && v.myBishop('dark') },
    ],
  },
  {
    name: 'Open d-file, e4 against e5',
    idea: "The e-pawns hold each other and the d-file is open. Look at d4 and d5: a pawn on c3 or c6 covers the one in its own half, and without it a piece can settle there.",
    is: v => v.my('e4') && v.iLack('d') && v.their('e5') && v.theyLack('d') && !v.iLack('c') && !v.theyLack('c'),
    mine: [
      { text: 'Put a rook on the d-file first. If all the heavy pieces come off there, the game gets close to level.', by: 'Rd', when: v => v.mine('rook') },
      { text: 'Put a knight on d5 while no pawn covers it.', by: 'Nd5', at: 'd5', when: v => v.mine('knight') },
      { text: 'Bring a knight to f5, by way of e3, g3 or h4.', by: 'Nf5 Ne3 Ng3 Nh4', at: 'f5', when: v => v.mine('knight') && !v.their('g6') },
      { text: 'Gain space on the queenside with a2-a4 or b2-b4.', push: 'a4 b4' },
    ],
  },
  {
    name: 'French structure with a backward e-pawn',
    opening: true,
    idea: "{They}'s e6-pawn is backward and the e5-square in front of it is weak. In return {They} has the f-file for the rooks and more air for the pieces.",
    is: v => v.my('d4') && v.iLack('e') && v.their('d5') && v.their('e6') && !v.their('e7') && v.theyLack('f'),
    mine: [
      { text: 'Hold e5 and put a knight there. While e5 is under control, the e6-pawn stays weak.', by: 'Ne5', at: 'e5', when: v => v.mine('knight') },
      { text: 'Double rooks on the e-file against e6.', by: 'Re', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Break with e6-e5. It gets rid of the weak pawn and frees the pieces behind it.', push: 'e5' },
      { text: 'Hit d4 with c7-c5, so that the pieces guarding e5 are tied to the pawn.', push: 'c5' },
      { text: 'Press on d4 with a knight on c6.', by: 'Nc6', at: 'c6', when: v => v.theirs('knight') },
      { text: 'Use the f-file, even with a rook sacrifice on f3 when that knight holds everything together.', by: 'Rf', when: v => v.theirs('rook') && v.mineOn('knight', 'f3') },
    ],
  },
  {
    name: 'French structure with d4 free for a piece',
    opening: true,
    idea: "{I} has d4 for a piece and the space the e5-pawn gives. {They} has the c-file, and the e5-pawn to undermine.",
    is: v => v.my('e5') && dOpen(v) && v.their('d5') && v.their('e6') && v.theyLack('c'),
    mine: [
      { text: 'Hold d4 and put a knight there.', by: 'Nd4', at: 'd4', when: v => v.mine('knight') },
      { text: 'Push f4-f5: against e6 it opens the f-file, and f5-f6 goes for the king.', push: 'f5 f6' },
    ],
    theirs: [
      { text: 'Break with f7-f6 against e5, before the attack gets going.', push: 'f6' },
      { text: 'Push b7-b5-b4 on the queenside, with a rook on the c-file.', push: 'b5 b4' },
      { text: 'Trade the bad bishop, or get it outside the pawn chain.', when: v => v.theirsOn('bishop', 'c8 d7 e8 b7') },
    ],
  },
  {
    name: 'French pawn chain with a pawn on c4',
    opening: true,
    idea: "The c4-pawn gains space on the queenside but no longer hits d4. So {I}'s centre is safe and the kingside is free to play on, while {They} plays on the other side.",
    is: v => v.my('d4') && v.my('e5') && v.my('c2 c3') && v.their('c4') && v.their('d5') && v.their('e6'),
    mine: [
      { text: 'Push f2-f4-f5 against the chain. It opens the f-file or drives a wedge into f6.', push: 'f4 f5' },
      { text: 'Attack the king with pieces. The centre cannot be opened quickly, so there is time for it.', when: v => v.iAttack },
      { text: 'Hit the c4-pawn with b2-b3 before the queenside pawns roll.', push: 'b3' },
    ],
    theirs: [
      { text: 'Push b7-b5-b4 to open lines on the queenside.', push: 'b5 b4' },
      { text: 'Challenge e5 with f7-f6.', push: 'f6' },
      { text: 'Stop the attack with f7-f5.', push: 'f5' },
      { text: 'Use the hole on b3 for a knight, by way of a5.', by: 'Na5 Nb3', at: 'b3', when: v => v.theirs('knight') },
      { text: 'Trade the bad bishop, or get it outside the pawn chain.', when: v => v.theirsOn('bishop', 'c8 d7 e8 b7') },
    ],
  },
  {
    name: 'French pawn chain',
    opening: true,
    idea: "The centre is locked. The e5-pawn gives {I} space on the kingside, and {They} hits back at the chain, above all at its base on d4.",
    is: v => v.my('d4') && v.my('e5') && !v.my('c5') && v.their('d5') && v.their('e6'),
    mine: [
      { text: 'Push f2-f4-f5 against the chain. It opens the f-file or drives a wedge into f6.', push: 'f4 f5' },
      { text: 'Attack the king with pieces: the e5-pawn takes f6 from its best defender. Look at a bishop on d3 and the queen on the h-file.', at: 'd3', when: v => v.iAttack && v.myBishop('light') },
      { text: 'Keep d4 firmly covered. The attack only works while the centre stands.' },
    ],
    theirs: [
      { text: 'Hit the base of the chain with c7-c5, then press on d4 with a knight on c6 and the queen on b6.', push: 'c5' },
      { text: 'Press on d4 with a knight on c6 and the queen on b6.', by: 'Nc6 Qb6', at: 'c6', when: v => v.theirs('knight') && (v.theyLack('c') || v.their('c5')) },
      { text: 'Challenge e5 with f7-f6.', push: 'f6' },
      { text: 'Stop the attack with f7-f5.', push: 'f5' },
      { text: 'Trade the bad bishop, for example with b7-b6 and Ba6, or get it outside the pawn chain.', by: 'Ba6', when: v => v.theirsOn('bishop', 'c8 d7 e8 b7') },
    ],
  },
  {
    name: 'Queenside space with a pawn on c5',
    idea: "The c5-pawn gives {I} space and more pawns on the queenside. It no longer hits d5, so {They} gets a freer hand in the centre.",
    is: v => v.my('c5') && v.my('d4') && v.iLack('e') && v.their('d5') && v.theyLack('c') && !v.theyLack('e') && v.iMore('abc'),
    mine: [
      { text: 'Advance the queenside pawns, b4-b5 and then c5-c6, to make a passed pawn.', push: 'b4 b5 c6' },
      { text: 'Use e5 for a knight.', by: 'Ne5', at: 'e5', when: v => v.mine('knight') },
    ],
    theirs: [
      { text: 'Hit the front of the chain with b7-b6.', push: 'b6' },
      { text: 'Press on d4: a knight on c6 and a bishop on f6.', by: 'Nc6 Bf6', at: 'c6', when: theyTrade },
      { text: 'Break with e6-e5.', push: 'e5' },
    ],
  },
  {
    name: 'Closed centre with a pawn on c5',
    idea: "The c5-pawn gains space and takes d6 from {They}'s pieces. It no longer hits d5, so {They} answers in the centre or at the pawn itself.",
    is: v => v.my('c5') && v.my('d4') && v.their('d5') && v.their('c6 c7'),
    mine: [
      { text: 'Go on with b2-b4-b5, to open a file on the side with more room.', push: 'b4 b5' },
      { text: 'Put a knight on e5. It also holds back the break there.', by: 'Ne5', at: 'e5', when: v => v.mine('knight') && !v.theyLack('e') },
      { text: 'Put a knight on e5.', by: 'Ne5', at: 'e5', when: v => v.mine('knight') && v.theyLack('e') },
      { text: 'Use d6: a bishop or a knight there cuts the enemy position in two.', by: 'Bf4 Nd6 Bd6', at: 'd6', when: v => v.myBishop('dark') || v.mine('knight') },
    ],
    theirs: [
      { text: 'Break with e6-e5. It is the natural answer to a pawn that has gone past.', push: 'e5' },
      { text: 'Challenge the e5-pawn with f7-f6.', push: 'f6', when: v => v.my('e5') },
      { text: 'Hit the front of the chain with b7-b6.', push: 'b6' },
      { text: 'Hold up the queenside pawns with a7-a5.', push: 'a5' },
      { text: 'Put a knight on e4.', by: 'Ne4', at: 'e4', when: v => v.theirs('knight') && !v.my('f3') },
    ],
  },
  {
    name: 'Dragon structure',
    opening: true,
    idea: "{They} aims at the queenside, down the c-file and the long diagonal. {I} has more space, and can use the g6-pawn to open the h-file.",
    is: v => v.my('e4') && dOpen(v) && v.my('c2 c3') && v.their('d6') && v.their('e7') && v.their('g6') && v.theyLack('c'),
    mine: [
      { text: 'After castling long, open the h-file with h2-h4-h5 and trade the g7-bishop.', push: 'h4 h5', when: v => v.iAttack && v.theirsOn('bishop', 'g7') },
      { text: 'After castling short, play in the centre: rooks on the d- and e-files and a knight on d5.', by: 'Rd Re Nd5', when: v => v.mine('knight') && v.mine('rook') },
    ],
    theirs: [
      { text: 'Put a rook on the c-file.', by: 'Rc', when: v => v.theirs('rook') },
      { text: 'Bring a knight to c4, by way of e5 or a5.', by: 'Nc4 Ne5 Na5', at: 'c4', when: v => v.theirs('knight') },
      { text: 'Keep the g7-bishop. It guards the king and hits the queenside.', when: v => v.theirsOn('bishop', 'g7') },
      { text: 'Look for a rook sacrifice on c3 that breaks up the pawns there.', when: v => v.theirs('rook') && v.mineOn('knight', 'c3') && v.my('b2') },
    ],
  },
  {
    name: 'Sicilian with pawns on d7 and e6',
    opening: true,
    idea: "{They} keeps the d-pawn at home, so a push to d5 can come in one go and the king's bishop has a free diagonal. The price is the d6-square, which no pawn covers.",
    is: v => v.my('e4') && dOpen(v) && !v.my('c4') && v.their('d7') && v.their('e6') && v.theyLack('c'),
    mine: [
      { text: 'Use the hole on d6 for a knight or a bishop.', by: 'Nd6 Bd6 Nb5 Ndb5 Bf4', at: 'd6', when: trade },
      { text: 'Gain space with f2-f4.', push: 'f4' },
      { text: 'Hold back the push to d5 with c2-c4, when no piece stands in the way.', push: 'c4' },
    ],
    theirs: [
      { text: 'Break with d7-d5. When it works, the opening problems are over.', push: 'd5' },
      { text: 'Gain space with b7-b5, which also opens the long diagonal, and drive a knight from c3 with b5-b4.', push: 'b5 b4' },
      { text: 'Put a rook or the queen on the c-file.', by: 'Rc Qc', when: v => v.theirs('rook') || v.theirs('queen') },
    ],
  },
  {
    name: 'Scheveningen structure',
    opening: true,
    idea: "{They}'s small centre gives up space but keeps pieces off d5 and f5. {I} attacks, {They} hits back on the c-file and in the centre.",
    is: v => v.my('e4') && dOpen(v) && !v.my('c4 c5 c6') && v.their('d6') && v.their('e6') && v.theyLack('c'),
    mine: [
      { text: 'Storm the kingside with g2-g4-g5, which also drives a knight from f6.', push: 'g4 g5', when: v => v.iAttack },
      { text: 'Push f4-f5 against e6. If the pawn moves on to e5, d5 becomes a strong square for a knight.', push: 'f5' },
      { text: 'Break with e4-e5 after f2-f4, to open lines for an attack.', push: 'e5' },
    ],
    theirs: [
      { text: 'Break with d6-d5 as soon as it works tactically. It is the best answer to a wing attack.', push: 'd5' },
      { text: 'Put a rook on the c-file.', by: 'Rc', when: v => v.theirs('rook') },
      { text: 'Bring a knight to c4, by way of e5 or a5.', by: 'Nc4 Ne5 Na5', at: 'c4', when: v => v.theirs('knight') },
      { text: 'Push b7-b5-b4 to drive a knight from c3 and loosen e4.', push: 'b5 b4' },
    ],
  },
  {
    name: 'Caro-Kann structure',
    opening: true,
    idea: "The d4-pawn gives {I} more space. {They} is solid and has one main task: to free the game with a pawn push against it.",
    is: v => v.my('d4') && v.iLack('e') && !v.my('d5') && !v.iLack('c') && v.theyLack('d') && v.their('c6 c7') && v.their('e6 e7'),
    mine: [
      { text: 'Use the extra space: a knight on e5, and play on the kingside.', by: 'Ne5', at: 'e5', when: v => v.mine('knight') },
      { text: 'Hold back the freeing move c6-c5, or be ready to open the position when it comes.', when: v => !v.my('c5') },
      { text: 'Use d6: the c5-pawn guards it, and a knight there is hard to shift.', by: 'Nd6', at: 'd6', when: v => v.my('c5') && v.mine('knight') },
      { text: 'With the pawn on c4, look at d4-d5 when the pieces are ready, or c4-c5 to clamp down on d6.', push: 'd5 c5', when: v => v.my('c4') },
    ],
    theirs: [
      { text: 'Free the position with c6-c5. It is the main aim.', push: 'c5' },
      { text: 'Hit the c5-pawn with b7-b6.', push: 'b6', when: v => v.my('c5') },
      { text: 'Break with e6-e5, when enough pieces cover that square.', push: 'e5' },
      { text: 'Trade a pair or two of minor pieces to ease the lack of space.', when: theyTrade },
    ],
  },
  {
    name: "Queen's Gambit with the pawn still on c4",
    opening: true,
    idea: "{They} has taken on c4 and {I} has the better centre for it. Most often the pawn is won back soon. The question is what {They} gains in the meantime, or whether b5 can hold it.",
    is: v => v.my('d4') && !v.my('d5') && !v.iLack('e') && v.iLack('c') && v.theyLack('d') && v.their('c4') && v.their('e6 e7'),
    mine: [
      { text: 'Win the c4-pawn back.', by: 'Bxc4 Nxc4 Qxc4 Rxc4' },
      { text: 'Hit a pawn on b5 with a2-a4, or stop it from getting there.', push: 'a4' },
      { text: 'Take the centre with e2-e4.', push: 'e4' },
    ],
    theirs: [
      { text: 'Hold the pawn with b7-b5, if the b-pawn can be guarded in its turn.', push: 'b5' },
      { text: 'Let the pawn go and hit the centre with c7-c5.', push: 'c5' },
      { text: 'Hit the centre with e7-e5.', push: 'e5' },
      { text: 'Use the time it takes to win the pawn back to develop, above all the {light}-squared bishop.', when: v => v.theirsOn('bishop', 'c8') },
    ],
  },
  {
    name: "Slav and Queen's Gambit Accepted centre",
    opening: true,
    idea: "{I} has more pawns in the centre and more room, {They} has no real weakness. Much depends on whether {They} gets c5 or e5 in.",
    is: v => v.my('d4') && !v.my('d5') && !v.iLack('e') && v.iLack('c') && v.theyLack('d') && v.their('c6 c7') && v.their('e6 e7') && !v.their('c4'),
    mine: [
      { text: 'Hold back c6-c5: a rook on the c-file, and b2-b4 when it fits.', push: 'b4' },
      { text: 'Gain the centre with e3-e4, and later e4-e5 for the d6-square.', push: 'e4 e5' },
      { text: 'Put a knight on {at}.', by: 'Ne5 Nc5', at: 'e5 c5', when: v => v.mine('knight') },
    ],
    theirs: [
      { text: 'Free the position with c6-c5. It is the main aim.', push: 'c5' },
      { text: 'Break with e6-e5 instead, when that square is the one covered less.', push: 'e5' },
      { text: 'Once the enemy pawn is on e4, press on the centre: it is wide, and has to be guarded.', when: v => v.my('e4') },
    ],
  },
  {
    name: 'Grünfeld centre',
    opening: true,
    idea: "{I} has the big pawn centre. {They} lets it stand in order to attack it with pieces, above all the d4-pawn.",
    is: v => v.my('d4') && v.my('e4') && !v.my('c4') && !v.their('c4') && v.theyLack('d') && !v.their('c6') && v.their('e6 e7'),
    mine: [
      { text: 'Push d4-d5 to make a passed pawn or gain space.', push: 'd5' },
      { text: 'Attack the king: e4-e5 takes f6 from its defenders, and h2-h4-h5 opens a file.', push: 'e5 h5', when: v => v.iAttack },
      { text: 'Fight for the c-file. Whoever has it decides which side of the board counts.', by: 'Rc', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Press on the d4-pawn with pieces: rook on the d-file, knight on c6, bishop on the long diagonal.', by: 'Rd Nc6', at: 'c6', when: v => v.theirs('rook') && v.theirs('knight') && v.theirBishop('dark') },
      { text: 'Trade pieces and head for the endgame, where the queenside majority makes a distant passed pawn.', when: v => theyTrade(v) && v.theyMore('abc') },
      { text: 'Take the c-file.', by: 'Rc', when: v => v.theirs('rook') },
    ],
  },
  {
    name: 'Kingside majority with an advanced e-pawn',
    idea: "The e5-pawn gains space and takes f6 from {They}'s pieces, and the f-pawn can follow it. {They} has e4 and the half-open e-file, and tries to block the pawns.",
    is: v => v.my('d4') && v.my('e5') && !v.my('c5') && v.their('d5') && v.theyLack('e') && !v.their('e4 d4') && v.iMore('efgh'),
    mine: [
      { text: 'Push f2-f4-f5 to get the kingside pawns moving.', push: 'f4 f5' },
      { text: 'Attack the king with pieces. The e5-pawn takes f6 from its best defender.', when: v => v.iAttack },
      { text: 'Trade or drive off a piece that lands on e4, for example with f2-f3.', push: 'f3' },
    ],
    theirs: [
      { text: 'Put a knight on e4.', by: 'Ne4', at: 'e4', when: v => v.theirs('knight') },
      { text: 'Hit the centre with c7-c5.', push: 'c5' },
      { text: 'Challenge the e5-pawn with f7-f6.', push: 'f6' },
      { text: 'Block the pawns with a piece on e6 or f5.', by: 'Ne6 Be6 Bf5 Nf5', when: theyTrade },
    ],
  },
  {
    name: 'Queenside majority against kingside majority',
    idea: "{I} has more pawns on the queenside, {They} more in the centre and on the kingside. The queenside ones can make a passed pawn far from the kings.",
    is: v => v.iLack('de') && !v.iLack('c') && !v.iLack('b') && v.theyLack('cd') && !v.theyLack('e') && !v.theyLack('b') && v.iMore('abc') && v.theyMore('efgh'),
    mine: [
      { text: 'Advance the queenside majority to make a passed pawn. It counts most in the endgame.', push: 'b4 c4 b5 c5' },
      { text: 'Take the d-file and aim for the seventh rank.', by: 'Rd', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Minority attack: a7-a5 and b7-b5-b4, to break up the majority before it moves.', push: 'b5 b4' },
      { text: 'Take the d-file first.', by: 'Rd', when: v => v.theirs('rook') },
      { text: 'Advance the e- and f-pawns to gain space in the centre.', push: 'e5 f5' },
    ],
  },
  {
    name: 'Spanish and Philidor centre',
    opening: true,
    idea: "{I} has both centre pawns up and {They} holds on to e5. The tension lasts until somebody closes the centre or trades in it, and that choice decides the plans.",
    is: v => v.my('e4') && v.my('d4') && v.my('c2 c3') && v.their('e5') && v.their('d6') && !v.theyLack('c'),
    mine: [
      { text: 'Close the centre with d4-d5 to gain space, best when it gains time on a piece.', push: 'd5' },
      { text: 'Keep the tension while there are useful moves left. Each side would like the other one to decide.' },
      { text: 'Bring the queenside knight round to f5, by way of d2, f1 and g3.', by: 'Nd2 Nf1 Ng3 Nf5', at: 'f5', when: v => v.mineOn('knight', 'b1 d2') && !v.their('g6') },
      { text: 'Take on e5 to open the d-file, when the rooks can use it.', by: 'dxe5' },
      { text: 'Gain queenside space with a2-a4.', push: 'a4' },
    ],
    theirs: [
      { text: 'Hold e5 and finish developing. The pawn there is what keeps the centre from rolling.' },
      { text: 'Take on d4 and press on the e4-pawn, with a rook on e8.', by: 'exd4 Re8', when: v => v.theirs('rook') },
      { text: 'Hit d4 with c7-c5.', push: 'c5' },
      { text: 'Break with d6-d5 when enough pieces cover that square.', push: 'd5' },
      { text: 'Gain queenside space with b7-b5.', push: 'b5' },
    ],
  },
  {
    name: 'Italian and Spanish centre',
    opening: true,
    idea: "The e-pawns hold each other and no file is open yet. The side that gets in its d-pawn's push, d4 or d5, under good conditions takes over the centre.",
    is: v => v.my('e4') && v.my('d3') && v.my('c2 c3') && v.their('e5') && v.their('d6') && v.their('c6 c7') && !v.their('c5') && !v.my('c4'), // with a pawn on c5 it is a Closed Sicilian, or an English
    mine: [
      { text: 'Play d3-d4 when it is well supported, usually by a pawn on c3.', push: 'd4' },
      { text: 'Bring the queenside knight round to f5, by way of d2, f1 and g3.', by: 'Nd2 Nf1 Ng3 Nf5', at: 'f5', when: v => v.mineOn('knight', 'b1 d2') && !v.their('g6') },
      { text: 'Gain queenside space with a2-a4.', push: 'a4' },
    ],
    theirs: [
      { text: 'Break with d6-d5. If it can be played safely, the opening problems are over.', push: 'd5' },
      { text: 'Aim a knight at f4, by way of h5 or g6.', by: 'Nh5 Ng6 Nf4', at: 'f4', when: v => v.theirs('knight') && !v.my('g3') },
      { text: 'Gain queenside space with a7-a5 or b7-b5.', push: 'a5 b5' },
    ],
  },
  {
    name: 'Symmetrical centre with an open c-file',
    idea: "The centre pawns block each other and the c-file is open. Small things count: who takes the file first, and whose knight gets into the other half.",
    is: v => v.my('d4') && v.my('e2 e3') && v.their('d5') && v.their('e6 e7') && v.iLack('c') && v.theyLack('c'),
    mine: [
      { text: 'Take the c-file first, and aim for the seventh rank.', by: 'Rc', when: v => v.mine('rook') },
      { text: 'Put a knight on {at}.', by: 'Ne5 Nc5', at: 'e5 c5', when: v => v.mine('knight') },
      { text: 'Open the centre with e3-e4 when better developed.', push: 'e4' },
    ],
    theirs: [
      { text: 'Contest the c-file. If the rooks come off there, the game is close to level.', by: 'Rc', when: v => v.theirs('rook') },
      { text: 'Put a knight on {at}.', by: 'Ne4 Nc4', at: 'e4 c4', when: v => v.theirs('knight') },
      { text: 'Open the centre with e6-e5 when better developed.', push: 'e5' },
    ],
  },
  {
    name: 'Exchange French structure',
    opening: true,
    idea: "The centre pawns block each other and the e-file is open. There is no weakness yet, so active pieces decide.",
    is: v => v.my('d4') && v.their('d5') && v.iLack('e') && v.theyLack('e') && v.my('c2 c3') && v.their('c6 c7'),
    mine: [
      { text: 'Fight for the open e-file, but keep a pair of rooks to play for a win.', by: 'Re', when: v => v.mine('rook') },
      { text: 'Use e5 for a knight.', by: 'Ne5', at: 'e5', when: v => v.mine('knight') },
      { text: 'Unbalance the game with c2-c4, at the price of an isolated pawn if it is taken.', push: 'c4' },
    ],
    theirs: [
      { text: 'Fight for the open e-file, but keep a pair of rooks to play for a win.', by: 'Re', when: v => v.theirs('rook') },
      { text: 'Use e4 for a knight.', by: 'Ne4', at: 'e4', when: v => v.theirs('knight') },
      { text: 'Unbalance the game with c7-c5, at the price of an isolated pawn if it is taken.', push: 'c5' },
    ],
  },
  {
    name: "Queen's Gambit centre",
    opening: 'London and Colle centre',
    idea: "The c4-pawn hits d5, and either side can trade there. Who trades, and when, decides the structure: watch which files open and which pawns are left.",
    is: v => v.my('c4') && v.my('d4') && v.their('d5') && v.their('c6 c7') && !v.iLack('e') && !v.theyLack('e') &&
      (v.white || !v.their('e5')), // with White's pawn on e4 it is a French
    mine: [
      { text: 'Keep the tension while there are useful moves left. Trade on d5 when it gains something, such as pressure on the c-file.', by: 'cxd5' },
      { text: 'Open the centre with e3-e4 when the pieces stand behind it.', push: 'e4' },
      { text: 'Put a rook on the c-file. It opens as soon as a pawn is traded.', by: 'Rc', when: v => v.mine('rook') },
      { text: 'Gain space with c4-c5 when no pawn can hit it soon.', push: 'c5' },
    ],
    theirs: [
      { text: 'Trade on c4 once the {light}-squared bishop has moved, so that it needs a second move to take back.', by: 'dxc4', when: v => v.myBishop('light') },
      { text: 'Hit the centre with c6-c5.', push: 'c5' },
      { text: 'Break with e6-e5 when enough pieces cover that square.', push: 'e5' },
      { text: 'Find work for the {light}-squared bishop: outside the pawns, or on b7 after b7-b6.', by: 'Bf5 Bg4 Bb7 Ba6 b6', when: v => v.theirsOn('bishop', 'c8') },
      { text: 'Put a knight on e4.', by: 'Ne4', at: 'e4', when: v => v.theirs('knight') && !v.my('f3') },
    ],
  },
  {
    name: 'Closed centre, d4 against d5',
    idea: "The d-pawns block each other and nothing has been traded beside them. The main decision is which pawn opens the game, the c-pawn or the e-pawn, and when.",
    is: v => v.my('d4') && v.their('d5') && v.my('c2 c3') && v.my('e2 e3') && v.their('c6 c7') && v.their('e6 e7'),
    mine: [
      { text: 'Hit the d5-pawn from the side with c3-c4.', push: 'c4' },
      { text: 'Open the centre with e3-e4 when better developed.', push: 'e4' },
      { text: 'Put a knight on e5. A pawn on f4 can support it.', by: 'Ne5', at: 'e5', when: v => v.mine('knight') },
      { text: 'Get the {dark}-squared bishop outside the pawns, or give it a diagonal of its own.', by: 'Bf4 Bg5 Bb2 Ba3 b3', when: v => v.mineOn('bishop', 'c1') },
    ],
  },
  {
    name: 'Closed Sicilian centre',
    opening: "King's Indian centre against the English",
    idea: "{I} keeps the centre closed and has more room on the kingside. {They}'s c5-pawn gains space on the queenside and eyes d4.",
    is: v => v.my('e4') && v.my('d3') && !v.my('d4 d5') && v.their('c5') && !v.their('d4 d5') && (v.their('d6 d7') || v.white && v.their('e5')),
    mine: [
      { text: 'Push f2-f4, and later f4-f5, to attack on the kingside.', push: 'f4 f5' },
      { text: 'Prepare d3-d4 with c2-c3, to take over the centre.', push: 'd4', by: 'c3', when: v => !v.my('c4') },
      { text: 'Trade the bishop on g7, with Be3, Qd2 and Bh6. It guards the king and hits the queenside.', by: 'Be3 Bg5 Bh6 Qd2', when: v => v.myBishop('dark') && v.theirsOn('bishop', 'g7') },
      { text: 'Put a knight on d5. With the pawns on c5 and e5, no pawn can drive it off.', by: 'Nd5', at: 'd5', when: v => v.mine('knight') && v.their('c5') && v.their('e5') && !v.their('c6 c7 e6 e7') },
    ],
    theirs: [
      { text: 'Gain space on the queenside with b7-b5-b4. A rook on b8 helps.', push: 'b5 b4', by: 'Rb' },
      { text: 'Put a knight on d4 while no pawn covers it.', by: 'Nd4', at: 'd4', when: v => v.theirs('knight') },
      { text: 'Break with d6-d5 to open the centre against a slow attack.', push: 'd5' },
      { text: 'Meet a pawn on f4 with f7-f5, to stop the attack there.', push: 'f5', when: v => v.my('f4') },
    ],
  },
  {
    name: 'Broad centre, d4 and e4 against d6',
    idea: "{I} has the full pawn centre and more space. {They} lets it stand, and waits for the moment to hit it with a pawn.",
    is: v => v.my('d4') && v.my('e4') && v.their('d6') && !v.their('e5'),
    mine: [
      { text: 'Keep the two pawns side by side and finish developing. They are strongest while the other side has to guess which one moves.' },
      { text: 'Push e4-e5 when it gains time on a knight or opens lines at the king.', push: 'e5' },
      { text: 'Push d4-d5 to gain space, above all when a piece has to move away.', push: 'd5' },
      { text: 'Add f2-f4 for more space, once the centre is well guarded.', push: 'f4' },
    ],
    theirs: [
      { text: 'Hit the centre with c7-c5.', push: 'c5' },
      { text: 'Challenge it with e7-e5.', push: 'e5' },
      { text: 'Break with d6-d5, above all when the e4-pawn is short of defenders.', push: 'd5' },
      { text: 'Press on e4 along the half-open e-file.', by: 'Re', when: v => v.theirs('rook') && v.theyLack('e') },
    ],
  },
  {
    name: 'Half-open centre, e4 against d6',
    idea: "The e4-pawn gives {I} more space and the half-open d-file. {They} has the half-open e-file to press on that pawn, and waits for a push to d5.",
    is: v => v.my('e4') && dOpen(v) && !v.their('d5') && v.their('d6') && v.theyLack('e'),
    mine: [
      { text: 'Guard e4 well before starting anything else. It holds the extra space.' },
      { text: 'Put a knight on d5 while no pawn covers it.', by: 'Nd5', at: 'd5', when: v => v.mine('knight') },
      { text: 'Expand with f2-f4, and go on with e4-e5 or f4-f5 when the pieces stand behind it.', push: 'f4 e5 f5' },
    ],
    theirs: [
      { text: 'Break with d6-d5. It trades off the pawn that takes the space.', push: 'd5' },
      { text: 'Press on e4 along the half-open e-file.', by: 'Re', when: v => v.theirs('rook') },
      { text: 'Put a knight on {at}.', by: 'Nc5 Ne5', at: 'c5 e5', when: v => v.theirs('knight') },
      { text: 'Trade a pair or two of minor pieces to ease the lack of space.', when: theyTrade },
    ],
  },
  {
    name: 'Open e-file, d4 against d6',
    idea: "The e-pawns are gone and the e-file is open. {I} has more space, {They} a solid pawn on d6.",
    is: v => v.my('d4') && !v.my('d5') && v.iLack('e') && v.their('d6') && v.theyLack('e') && !v.theyLack('c'),
    mine: [
      { text: 'Put a rook on the open e-file.', by: 'Re', when: v => v.mine('rook') },
      { text: 'Push d4-d5 to gain more space, when it takes c6 or e6 from a piece.', push: 'd5' },
      { text: 'Avoid trades. The extra space needs pieces on the board.', when: trade },
    ],
    theirs: [
      { text: 'Contest the e-file.', by: 'Re', when: v => v.theirs('rook') },
      { text: 'Push d6-d5, to stop the enemy pawns and get e4 for a knight.', push: 'd5' },
      { text: 'Hit the d4-pawn with c7-c5.', push: 'c5' },
      { text: 'Trade a pair or two of minor pieces to ease the lack of space.', when: theyTrade },
    ],
  },
  {
    name: 'Open e-file, d5 against d6',
    idea: "The d5-pawn gives {I} more space and takes c6 and e6 from {They}'s pieces. The e-file is open, and the d5-pawn needs guarding.",
    is: v => v.my('d5') && v.iLack('e') && v.their('d6') && v.theyLack('e') && !v.their('d4') && v.their('c6 c7'),
    mine: [
      { text: 'Put a rook on the open e-file.', by: 'Re', when: v => v.mine('rook') },
      { text: 'Put a knight on d4. It looks at c6 and e6, the squares the d5-pawn covers.', by: 'Nd4', at: 'd4', when: v => v.mine('knight') },
      { text: 'Gain space on the queenside with c4-c5 or b2-b4.', push: 'c5 b4' },
    ],
    theirs: [
      { text: 'Contest the e-file.', by: 'Re', when: v => v.theirs('rook') },
      { text: 'Put a knight on {at}.', by: 'Ne5 Nc5', at: 'e5 c5', when: v => v.theirs('knight') },
      { text: 'Hit the d5-pawn with c7-c6, or close the queenside with c7-c5.', push: 'c6 c5' },
      { text: 'Trade a pair or two of minor pieces to ease the lack of space.', when: theyTrade },
    ],
  },
  {
    name: 'Two isolated queen pawns',
    idea: "Both d-pawns are isolated and block each other. The c- and e-files are open, and the squares beside the pawns matter most: e5 and c5 for {I}, e4 and c4 for {They}.",
    is: v => v.my('d4') && v.their('d5') && v.iLack('ce') && v.theyLack('ce'),
    mine: [
      { text: 'Put a knight on {at}, where the d4-pawn guards it.', by: 'Ne5 Nc5', at: 'e5 c5', when: v => v.mine('knight') },
      { text: 'Take an open file, the c- or the e-file.', by: 'Rc Re', when: v => v.mine('rook') },
      { text: 'Attack the d5-pawn with pieces. Both pawns are weak, so the side that attacks first ties the other one down.', by: 'Nc3 Bf3 Bb3 Bg2 Qb3 Nf4 Ne3', when: trade },
    ],
  },
  {
    name: 'Open d-file',
    idea: "The d-pawns are gone, so the rooks meet on the d-file. The side that holds it can come in on the seventh rank.",
    is: v => v.iLack('d') && v.theyLack('d') && !v.iLack('e') && !v.theyLack('e'),
    mine: [
      { text: 'Put a rook on the d-file first.', by: 'Rd', when: v => v.mine('rook') },
      { text: 'Bring a piece to d4. With the d-pawns gone it is a fine central square, and it looks at both wings.', by: 'Nd4 Bd4', at: 'd4', when: trade },
      { text: 'Gain space with e3-e4-e5. It takes squares from the enemy pieces.', push: 'e4 e5' },
    ],
  },
  {
    name: 'Open centre',
    idea: "No pawns are left on the d- and e-files, so the pieces cross the board quickly. Active pieces and a safe king count for more than pawn moves.",
    is: v => v.iLack('de') && v.theyLack('de'),
    mine: [
      { text: 'Bring the rooks to the open d- and e-files.', by: 'Rd Re', when: v => v.mine('rook') },
      { text: 'Attack the king with pieces. The open lines let them join in at once.', when: v => v.iAttack },
      { text: 'Use the bishop against the knight: play on both wings, where the bishop is quicker.', when: v => v.mine('bishop') && !v.mine('knight') && v.theirs('knight') && !v.theirs('bishop') },
      { text: 'Be slow to push the pawns in front of your own king. Nothing in the centre stops the answer.', when: v => v.theyAttack },
    ],
  },
];

/** `text` with its sides and colours named and its squares turned round when "my" side is Black. */
const turned = (text: string, me: Color) => {
  const white = me === 'white', [i, they] = white ? ['White', 'Black'] : ['Black', 'White'];
  const out = text.replaceAll('{light}', white ? 'light' : 'dark').replaceAll('{dark}', white ? 'dark' : 'light').replaceAll('{I}', i).replaceAll('{They}', they);
  return white ? out : out.replace(/([a-h])([1-8])(?!\d)/g, (_, file, rank) => file + (9 - rank));
};

/** The structure on the board, or null when none fits or too few pieces are left for its plans (fewer than two a side
    besides the king). `pawns`: the squares of the pawns that make it. `plans`: those of `side` that the board allows, each
    with the moves that carry it out (see Plan) and, for a pawn break, that pawn's way. */
export interface StructurePlans { name: string; idea: string; pawns: Square[]; plans: { text: string; moves: string[]; way?: [from: Square, to: Square] }[] }
export function structurePlans(pos: Position, side: Color = pos.turn): StructurePlans | null {
  const b = pos.board, pieces = b.occupied.diff(b.pawn).diff(b.king);
  if (pieces.intersect(b.white).size() < 2 || pieces.intersect(b.black).size() < 2) return null;
  const pawns = (color: Color) => b.pawn.intersect(b[color]);
  let seen: Square[] = []; // the pawns `is` found where it looked
  const at = (color: Color, me: Color, squares: string) => {
    const here = turned(squares, me).split(' ').map(s => parseSquare(s)!).filter(s => pawns(color).has(s));
    seen.push(...here);
    return here.length > 0;
  };
  const lacks = (color: Color, names: string) => ![...pawns(color)].some(p => names.includes('abcdefgh'[squareFile(p)]));
  const count = (color: Color, names: string) => [...pawns(color)].filter(p => names.includes('abcdefgh'[squareFile(p)])).length;
  const covered = (s: Square) => [...pawns(opposite(side))].some(p => squareRank(s) - squareRank(p) === (side === 'white' ? -1 : 1) && Math.abs(squareFile(s) - squareFile(p)) === 1);
  const on = (role: Role, color: Color, me: Color, squares: string) => turned(squares, me).split(' ').some(s => b[role].intersect(b[color]).has(parseSquare(s)!));
  const bishop = (color: Color, me: Color, shade: Shade) =>
    b.bishop.intersect(b[color]).intersects((shade === 'light') === (me === 'white') ? SquareSet.lightSquares() : SquareSet.darkSquares());
  const attacks = (color: Color) => b.queen.intersects(b[color]) && squareFile(b.kingOf(opposite(color)) ?? 0) >= 4;
  for (const { name, opening, idea, is, mine, theirs } of STRUCTURES) for (const me of theirs ? ['white', 'black'] as const : [side]) {
    const them = opposite(me);
    const v: View = {
      my: s => at(me, me, s), their: s => at(them, me, s), iLack: f => lacks(me, f), theyLack: f => lacks(them, f),
      iMore: f => count(me, f) > count(them, f), theyMore: f => count(them, f) > count(me, f),
      mine: r => b[r].intersects(b[me]), theirs: r => b[r].intersects(b[them]),
      mineOn: (r, s) => on(r, me, me, s), theirsOn: (r, s) => on(r, them, me, s),
      myBishop: c => bishop(me, me, c), theirBishop: c => bishop(them, me, c),
      iAttack: attacks(me), theyAttack: attacks(them), white: me === 'white',
    };
    seen = [];
    if (!is(v)) continue;
    const made = [...new Set(seen)];
    const plans = (side === me || !theirs ? mine : theirs).flatMap(({ text, push, by, at, when }) => {
      const squares = push ? turned(push, me).split(' ').filter(s => pusher(pos, side, s) !== null) : [];
      const free = at ? turned(at, me).split(' ').filter(s => !b.pawn.has(parseSquare(s)!) && !covered(parseSquare(s)!)) : [];
      const here = push && !squares.length || at && !free.length || when && !when(v) ? null : fromHere(pos, turned(text, me).replace('{at}', free.join(' or ')));
      if (!here) return [];
      const to = squares.at(-1), from = to && pusher(pos, side, to);
      return [{ text: here, moves: [...squares, ...by ? turned(by, me).split(' ') : []], ...to && from != null && { way: [from, parseSquare(to)!] as [Square, Square] } }];
    });
    const called = theirs ? turned(name, me) : name; // the squares in it are those on the board
    return { name: opening && me === 'black' ? (opening === true ? `${called}, colours reversed` : opening) : called, idea: turned(idea, me), pawns: made, plans };
  }
  return null;
}

/** The pawn of `color` that can still get to `square` by pushes alone: the one behind it on the file, with no pawn in
    between or on it. Null when there is none. */
function pusher({ board }: Position, color: Color, square: string): Square | null {
  const back = color === 'white' ? -8 : 8, to = parseSquare(square)!;
  if (board.pawn.has(to)) return null;
  for (let s = to + back; s >= 0 && s < 64; s += back) if (board.pawn.has(s)) return board[color].has(s) ? s : null;
  return null;
}

/** `text` with every pawn's way ("b2-b4-b5") starting where that pawn stands now: "b3-b4-b5", or "b5" once it is there; a
    way that goes on from a square named before ("f7-f5, then f5-f4") stays as it is until the pawn is past its start. A
    pawn that is not yet where the way starts, and cannot jump there, gets that square too: "c2-c4-c5" for "c4-c5".
    A way up the board is White's pawn, down is Black's. Null when that side has no pawn on the file: no such plan. */
function fromHere({ board }: Position, text: string): string | null {
  let gone = false;
  const out = text.replace(/\b([a-h])[1-8](?:-\1[1-8])+/g, (way, file: string, at: number) => {
    const squares = way.split('-'), up = squares[0] < squares.at(-1)!, own = board.pawn.intersect(board[up ? 'white' : 'black']);
    const ranks = [...own].filter(p => 'abcdefgh'[squareFile(p)] === file).map(p => squareRank(p) + 1);
    if (!ranks.length) { gone = true; return way; }
    const rank = up ? Math.max(...ranks) : Math.min(...ranks);
    const left = squares.slice(1).filter(s => (up ? Number(s[1]) > rank : Number(s[1]) < rank)); // the first square is only where it usually starts
    if (left.length === squares.length - 1 && text.slice(0, at).includes(squares[0])) return way;
    const far = left.length ? Math.abs(Number(left[0][1]) - rank) : 0, jumps = far === 1 || far === 2 && rank === (up ? 2 : 7);
    return left.length ? [file + rank, ...jumps ? [] : [squares[0]], ...left].join('-') : squares.at(-1)!;
  });
  return gone ? null : out;
}

/** Does `san` carry out `move` (see Plan's `by`)? */
const carriesOut = (san: string, move: string) => {
  const bare = san.replace(/[+#]$/, '');
  return bare === move || /^[NBRQ]/.test(move) && bare[0] === move[0] && (move.length === 2 ? bare.at(-2) === move[1] : bare.endsWith(move.slice(1)));
};

/** What the panel shows for the structure: its text (markdown) and its shapes for the lichess board: the pawns that make
    it circled, with an arrow for each pawn break the side to move still has. `there`: the same for the structure the
    engine's line leads to, on that position. */
export interface StructureBox { text: string; shapes: BoardShapes; there: BoardShapes }
const FAR = 12, SOON = 8, NEAR = 6; // plies of the engine's best line looked at; how soon the structure it leads to must stand; of its other lines, and for one only given up

/** The pawn structure's box for the side to move, or null when there is none to name. `lines` are the engine's, each a line
    from this position (line_with_evals), the best first: a plan says which move of theirs carries it out, and the best
    line may lead to another structure, which is then named too, or in place of the one on the board when that is only half an exchange. */
export function structureBox(pos: Position, lines: string[] = []): StructureBox | null {
  const side = pos.turn, [main = [], ...others] = lines.map(l => linePlies(l)[0]);
  const now = structurePlans(pos), steps = [{ pos, found: now }];
  for (const { san } of main.slice(0, FAR)) {
    const last = steps.at(-1)!.pos, move = parseSan(last, san);
    if (!move) break;
    const next = last.clone();
    next.play(move);
    steps.push({ pos: next, found: structurePlans(next, side) });
  }
  // the structure at the end of the line counts from where it stays; one there for a single ply may be half an exchange
  const end = steps.at(-1)!.found, name = end?.name ?? null;
  let at = steps.length - 1;
  while (at > 0 && (steps[at - 1].found?.name ?? null) === name) at--;
  const moved = at > 0 && name !== (now?.name ?? null) && (name ? steps.length - at > 1 && at <= SOON : at <= NEAR), by = moved ? `${main[at - 1].no}${main[at - 1].san}` : '';
  const there = moved && end ? steps[at] : null;
  const halfway = material(pos, side) < 0 && main[0]?.san.includes('x'); // the line begins by taking back
  const first = there && (!now || halfway) ? there : { pos, found: now };
  if (!first.found) return null;

  const from = first === there ? at : 0, white = side === 'white';
  const plan = ({ text, moves }: StructurePlans['plans'][number]) => {
    // a piece taken on arrival was a trade, not the plan
    const hit = (plies: LinePly[]) => plies.find((p, i) => p.no.endsWith('...') !== white && moves.some(m => carriesOut(p.san, m))
      && !(/^[NBRQ]/.test(p.san) && plies[i + 1]?.san.includes(`x${p.san.match(/[a-h][1-8]/g)!.at(-1)}`)));
    const best = hit(main.slice(from, FAR)), other = best || from ? undefined : others.filter(l => l[0].san !== main[0].san).map(l => [l[0], hit(l.slice(0, NEAR + 1))] as const).find(([, p]) => p);
    // a square of the plan that its piece holds already; more than two moves are a route, not squares to hold
    const held = moves.length > 2 ? undefined : moves.find(m => /^[NB]..$/.test(m) && pos.board[side].intersect(pos.board[m[0] === 'N' ? 'knight' : 'bishop']).has(parseSquare(m.slice(1))!));
    const note = best ? ` **Stockfish's line plays ${best.no}${best.san}.**` : held && !from ? (text.includes(`knight on ${held.slice(1)}`) && held[0] === 'N' ? ' It is there already.' : ` There is a ${held[0] === 'N' ? 'knight' : 'bishop'} on ${held.slice(1)} already.`)
      : !other ? ''
      : other[0] === other[1] ? ` Stockfish likes ${other[1]!.no}${other[1]!.san} about as much as its first choice.`
      : ` Stockfish's other line, ${other[0].no}${other[0].san}, plays ${other[1]!.no}${other[1]!.san}.`;
    return { text: `- ${text}${note}`, rank: best ? 0 : other && !held ? 1 : 2 };
  };
  const { found } = first, plans = found.plans.map(plan).sort((a, b) => a.rank - b.rank).map(p => p.text);
  const text = [`### ${found.name}`,
    ...first === there ? [`Stockfish's line leads to this pawn structure with ${by}.`] : [],
    found.idea,
    ...plans.length ? [`${white ? 'White' : 'Black'}'s usual plans here, which may not all fit this exact position:`, plans.join('\n')] : [],
    ...!moved || first === there ? [] : there ? [`**What comes next:** with ${by} Stockfish's line turns this into another structure: ${there.found!.name}. ${there.found!.idea}`]
      : plans.some(p => p.includes(` ${by}.`)) ? [] : [`**What comes next:** Stockfish's line breaks this structure up with ${by}.`]];
  const drawn = (p: Position, s: StructurePlans): BoardShapes => [[makeFen(p.toSetup()), [...s.pawns.map(sq => ({ orig: makeSquare(sq), brush: 'blue' })),
    ...s.plans.flatMap(({ way }) => (way ? [{ orig: makeSquare(way[0]), dest: makeSquare(way[1]), brush: 'blue' }] : []))]]];
  return { text: text.join('\n\n'), shapes: now ? drawn(pos, now) : [], there: there ? drawn(there.pos, there.found!) : [] };
}
