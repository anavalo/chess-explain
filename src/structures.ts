// The named pawn structures (the isolated queen pawn, the Carlsbad, ...) and the standard plans of both sides in them, for
// the Plan tab. Pure board code: no engine, no LLM. The plans are general knowledge about the structure, not advice for
// the one position, so each is shown only while the board still allows it, and marked when the engine's line plays it.

import { SquareSet, opposite, parseSquare, squareFile, squareRank } from './chessops.ts';
import { linePlies } from './explain.ts';
import type { Color, Position, Role } from './chessops.ts';

/** The board as a structure is described: from one side's view, "my" pawns moving up the board. A square is named as
    White sees it, also when "my" side is Black (then d4 stands for d5). */
interface View {
  /** Has my (their) side a pawn on one of these squares ("c6 c7")? */
  my: (squares: string) => boolean;
  their: (squares: string) => boolean;
  /** Has my (their) side no pawn on any of these files ("ce")? */
  iLack: (files: string) => boolean;
  theyLack: (files: string) => boolean;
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
}
type Shade = 'light' | 'dark';
/** One standard plan. `text` names squares as View does, and {light} and {dark} for the colours. `push`: the pawn moves that carry it out, by the square the pawn
    lands on: the plan is shown only while a pawn can still get to one of them, and is marked when the engine's line plays
    one. `when`: what else must hold on the board. */
interface Plan { text: string; push?: string; when?: (v: View) => boolean }
/** One structure: `is` recognises it from the view of the side whose plans are `mine`. */
interface Structure { name: string; is: (v: View) => boolean; mine: Plan[]; theirs: Plan[] }

const trade = (v: View) => v.mine('knight') || v.mine('bishop'), theyTrade = (v: View) => v.theirs('knight') || v.theirs('bishop');

/** The structures, the first that fits wins: the narrower ones stand before the wider ones they are a case of. */
export const STRUCTURES: Structure[] = [
  {
    name: 'Hanging pawns',
    is: v => v.my('c4') && v.my('d4') && v.iLack('be') && v.theyLack('cd'),
    mine: [
      { text: 'Break with d4-d5, to open lines for the pieces or to get a passed d-pawn.', push: 'd5' },
      { text: 'Keep the pieces on and play against the king: a knight on e5, a bishop and the queen aimed at h7.', when: v => v.iAttack && v.mine('knight') && v.myBishop('light') },
      { text: 'Keep the two pawns side by side until a push gains something: once one has moved, the other is easy to block.' },
    ],
    theirs: [
      { text: 'Trade pieces. With fewer of them left the two pawns are targets, not an attacking centre.', when: theyTrade },
      { text: 'Hit the pair with a pawn, b6-b5 or e6-e5, to leave one of them isolated.', push: 'b5 e5' },
      { text: 'Put the rooks on the c- and d-files. When one pawn advances, block the pair with a piece.', when: v => v.theirs('rook') },
    ],
  },
  {
    name: 'Isolated queen pawn',
    is: v => v.my('d4') && v.iLack('ce') && v.theyLack('d') && !v.theyLack('ce'),
    mine: [
      { text: 'Break with d4-d5 when the other side has too little control of that square. It opens lines and gets rid of the weak pawn.', push: 'd5' },
      { text: 'Attack the king while the pieces are on: a knight on e5, the queen and a bishop aimed at h7, a rook swinging over along the third rank.', when: v => v.iAttack && v.mine('knight') && v.myBishop('light') && v.mine('rook') },
      { text: 'Avoid trades, above all of the {light}-squared bishop. The pawn gets weaker with every piece that goes.', when: v => v.myBishop('light') },
    ],
    theirs: [
      { text: 'Block the pawn: a knight on d5 stops the break and cannot be driven off by a pawn.', when: v => v.theirs('knight') },
      { text: 'Trade minor pieces. The attack fades and the pawn stays weak.', when: theyTrade },
      { text: 'Once the pawn is blocked, pile up on it along the d-file.', when: v => v.theirs('rook') },
    ],
  },
  {
    name: 'Carlsbad structure',
    is: v => v.my('d4') && v.their('d5') && v.iLack('c') && !v.iLack('e') && v.theyLack('e') && v.their('c6 c7'),
    mine: [
      { text: 'Minority attack: push the b-pawn to b5 and trade it on c6, to leave a weak pawn there.', push: 'b4 b5' },
      { text: 'Play f2-f3 and e3-e4 for a strong centre, when the pieces are placed to support it.', push: 'e4' },
      { text: 'Use the half-open c-file: double rooks there, and look for a piece on c5.', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Put a knight on e4 and turn to the kingside. The half-open e-file helps.', when: v => v.theyAttack && v.theirs('knight') && !v.my('f3') },
      { text: 'Free the position with c6-c5, often after b7-b6, and accept an isolated pawn or hanging pawns in return for active pieces.', push: 'c5' },
      { text: 'Once the enemy b-pawn is on b4, consider b7-b5 and a knight on c4. It leaves the c-pawn backward, so the knight has to get there.', push: 'b5', when: v => v.my('b4') && v.theirs('knight') },
    ],
  },
  {
    name: 'Stonewall',
    is: v => v.my('d4') && v.my('e3') && v.my('f4') && v.their('d5') && !v.their('e4'),
    mine: [
      { text: 'Attack on the kingside behind a knight on e5, but only with enough control of e4.', when: v => v.iAttack && v.mine('knight') },
      { text: 'Bring the bad bishop, shut in by its own pawns, out to the kingside by way of d2 and e1, or trade it on a3.', when: v => v.mineOn('bishop', 'c1 d2') },
      { text: 'Challenge the centre with c3-c4, often after b2-b3.', push: 'c4' },
    ],
    theirs: [
      { text: 'Settle a knight on e4. No pawn can drive it off.', when: v => v.theirs('knight')  },
      { text: 'Trade the {light}-squared bishops: the squares the wall gave up get weaker still.', when: v => v.theirBishop('light') && v.myBishop('light') },
      { text: 'Open the c-file and gain space on the queenside, away from the attack.', when: v => v.theirs('rook') },
    ],
  },
  {
    name: 'Sicilian with a pawn on d5',
    is: v => v.my('d5') && v.iLack('e') && !v.iLack('c') && v.their('d6') && v.their('e5') && v.theyLack('c'),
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
    is: v => v.my('e4') && v.iLack('d') && !v.iLack('c') && v.their('d6') && v.their('e5') && v.theyLack('c'),
    mine: [
      { text: 'Put a knight on d5, with enough pieces behind it to take back with a piece and keep the square.', when: v => v.mine('knight') },
      { text: 'Remove the defenders of d5: trade the f6-knight with Bg5, or chase it with g4-g5.', when: v => v.myBishop('dark') && v.theirsOn('knight', 'f6') },
      { text: 'Push f4-f5 to keep the enemy bishop from e6, where it would cover d5.', push: 'f5', when: v => v.theirBishop('light') && !v.theirsOn('bishop', 'e6') },
    ],
    theirs: [
      { text: 'Break with d6-d5. If it works, the hole is gone and the pieces come alive.', push: 'd5' },
      { text: 'Press on the half-open c-file, so that the c3-knight cannot leave without losing something behind it.', when: v => v.theirs('rook') && v.my('c2') && v.mineOn('knight', 'c3') },
      { text: 'Play b7-b5 to undermine the control of d5: it hits a pawn on c4, and b5-b4 drives a knight from c3.', push: 'b5 b4' },
    ],
  },
  {
    name: 'Hedgehog',
    is: v => v.my('c4') && v.my('e4') && v.iLack('d') && v.their('d6') && v.their('e6') && v.theyLack('c'),
    mine: [
      { text: 'Hold back the breaks on d5 and b5 first. The extra space only counts while they are stopped.' },
      { text: 'Open the queenside once the pieces are the more active ones: c4-c5, or a4-a5 against a pawn on b6.', push: 'c5 a5' },
      { text: 'After a few trades, press on the d6-pawn along the d-file.', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Prepare d6-d5. It is the move that frees everything, so keep it in the air every move.', push: 'd5' },
      { text: 'Break with b6-b5, above all when the enemy {light}-squared bishop has left the f1-a6 diagonal.', push: 'b5', when: v => v.myBishop('light') },
      { text: 'If neither break works, wait behind the pawns or start g7-g5 with a rook on g8.', push: 'g5', when: v => v.theyAttack && v.theirs('rook') },
    ],
  },
  {
    name: 'Maroczy bind',
    is: v => v.my('c4') && v.my('e4') && v.iLack('d') && v.their('d6 d7') && v.theyLack('c') && v.their('e7'),
    mine: [
      { text: 'Keep the pieces on. The other side is short of room, and trades would ease that.', when: trade },
      { text: 'Put a knight on d5. If it is taken, choose the pawn to take back with: the e-pawn to press on e7, the c-pawn to use the c-file.', when: v => v.mine('knight') },
      { text: 'Expand with f2-f4, then break with e4-e5 or f4-f5.', push: 'f4 e5 f5' },
    ],
    theirs: [
      { text: 'Trade minor pieces. Each trade eases the lack of space.', when: theyTrade },
      { text: 'Break with b7-b5, prepared by a7-a6 and a rook on b8.', push: 'b5' },
      { text: 'Break with f7-f5 against the e4-pawn.', push: 'f5' },
      { text: 'Play a7-a5-a4 to hold the queenside and gain c5 for a knight.', push: 'a5 a4', when: v => v.theirs('knight') },
    ],
  },
  {
    name: 'Space advantage with d5 against d6 and e7',
    is: v => v.my('d5') && v.my('e4') && v.iLack('c') && v.their('d6') && v.their('e7') && v.theyLack('c'),
    mine: [
      { text: 'Take the c-file and aim for the seventh rank.', when: v => v.mine('rook') },
      { text: 'Avoid trades, and gain more space on both wings before opening anything.', when: trade },
    ],
    theirs: [
      { text: 'Trade pieces to ease the lack of space.', when: theyTrade },
      { text: 'Contest the c-file. It is the only open one.', when: v => v.theirs('rook') },
      { text: 'Challenge the centre with e7-e6 or f7-f5, but only when the weak pawns left behind can be guarded.', push: 'e6 f5' },
    ],
  },
  {
    name: 'Benoni structure',
    is: v => v.my('d5') && v.iLack('c') && !v.iLack('e') && v.their('c5') && v.their('d6') && v.theyLack('e'),
    mine: [
      { text: 'Break with e4-e5, prepared by f2-f4, for an attack or a passed d-pawn.', push: 'e5' },
      { text: 'Put a knight on c4, where it hits d6 and supports e4-e5.', when: v => v.mine('knight') },
      { text: 'Hold up the queenside pawns with a2-a4.', push: 'a4' },
      { text: 'Keep the pieces on: the central majority is strongest in the middlegame.', when: trade },
    ],
    theirs: [
      { text: 'Advance the queenside majority: b7-b5, then c5-c4.', push: 'b5 c4' },
      { text: 'Press on e4 along the half-open e-file, to keep the centre pawns from moving.', when: v => v.theirs('rook') },
      { text: 'Trade pieces: the queenside majority gives a distant passed pawn in the endgame.', when: theyTrade },
    ],
  },
  {
    name: 'Symmetrical Benoni',
    is: v => v.my('c4') && v.my('d5') && v.iLack('e') && v.their('c5') && v.their('d6') && v.theyLack('e'),
    mine: [
      { text: 'Gain space on the kingside with f2-f4 and g2-g4. The other side has little room to answer it.', push: 'f4 g4' },
      { text: 'Fight for e4. A knight there also hits d6.', when: v => v.mine('knight') },
      { text: 'Avoid trades, which would ease the cramped side.', when: trade },
    ],
    theirs: [
      { text: 'Control e4 and put a knight on it.', when: v => v.theirs('knight') },
      { text: 'Trade minor pieces, for example with Bf5 and Ne4.', when: v => v.theirs('knight') && v.theirs('bishop') },
      { text: 'Break with b7-b5, even as a sacrifice, to get at the d5-pawn.', push: 'b5' },
      { text: 'Meet f2-f4 with f7-f5, before the kingside is taken away.', push: 'f5', when: v => v.my('f4') },
    ],
  },
  {
    name: 'Closed Spanish centre',
    is: v => v.my('d5') && v.my('e4') && v.my('c3 b4') && v.their('c4') && v.their('d6') && v.their('e5'),
    mine: [
      { text: 'Build up on the kingside: a knight to f5 by way of f1 and g3, often with g2-g4.', when: v => v.iAttack && v.mine('knight') },
      { text: 'Open the a-file with a2-a4 at the right moment, and use the greater room to take it over.', push: 'a4' },
      { text: 'Break with f2-f4.', push: 'f4' },
    ],
    theirs: [
      { text: 'Play on the queenside with a7-a5 and b5-b4. In this centre the room there is on this side.', push: 'a5 b4' },
      { text: 'Put a knight on c5, if no pawn can take it.', when: v => v.theirs('knight') && !v.my('b4') },
      { text: 'Break with f7-f5 when the enemy knights are far from f5.', push: 'f5' },
    ],
  },
  {
    name: "King's Indian centre with an open c-file",
    is: v => v.my('d5') && v.my('e4') && v.iLack('c') && v.their('d6') && v.their('e5') && v.theyLack('c'),
    mine: [
      { text: 'Take the c-file. Cover the entry squares at home first, then aim for the seventh rank.', when: v => v.mine('rook') },
      { text: 'Gain queenside space with a2-a4-a5.', push: 'a4 a5' },
    ],
    theirs: [
      { text: 'Contest the c-file. If the other side gets it alone, a kingside attack often comes too late.', when: v => v.theirs('rook') },
      { text: 'Play f7-f5 for the f-file and pressure on e4.', push: 'f5' },
      { text: 'Put a knight on c5, after a7-a5 has stopped b2-b4.', when: v => v.theirs('knight') && !v.my('b4 b5') },
    ],
  },
  {
    name: "King's Indian centre with a pawn on c5",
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
    is: v => v.my('d5') && v.my('e4') && !v.iLack('c') && v.their('d6') && v.their('e5') && v.their('c6 c7'),
    mine: [
      { text: 'Break with c4-c5 against the base of the pawn chain, then come in on the c-file.', push: 'c5' },
      { text: 'Trade the {light}-squared bishops. It takes the sting out of the kingside attack.', when: v => v.myBishop('light') && v.theirBishop('light') && v.theyAttack },
      { text: 'Slow the kingside down before going on, for example with g2-g4.', push: 'g4', when: v => v.theyAttack && !v.their('g4 f4') },
    ],
    theirs: [
      { text: 'Attack with f7-f5-f4 and then g6-g5-g4. It is a race against c4-c5.', push: 'f5 f4 g4', when: v => v.theyAttack },
      { text: 'Take on e4 after f7-f5 instead, for the f-file and pressure on the e-pawn.', when: v => v.their('f5') && v.theirs('rook') },
      { text: 'Loosen the centre with c7-c6, or hold the queenside with c7-c5.', push: 'c6 c5' },
    ],
  },
  {
    name: "King's Indian centre with e4 free for a piece",
    is: v => v.my('c4') && v.my('d5') && v.iLack('e') && v.their('d6') && v.their('e5') && !v.theyLack('c'),
    mine: [
      { text: 'Put a piece on e4, best a knight, and keep the enemy pawns from getting past it.', when: v => v.mine('knight') && !v.their('f5 e4') },
      { text: 'Stop the enemy centre pawns before they roll: cover e4, and meet e5-e4 or f5-f4 with a blockade.', when: v => v.their('f5') },
      { text: 'Open the queenside with b2-b4 or c4-c5.', push: 'b4 c5' },
    ],
    theirs: [
      { text: 'Use the e- and f-pawns: push one of them when it gains time or opens a line for the bishop.', when: v => v.their('f5') },
      { text: 'Use the half-open f-file, and trade the piece that lands on e4.', when: v => v.theyLack('f') },
      { text: 'Hold up the queenside with a7-a5 or b7-b6.', push: 'a5 b6' },
    ],
  },
  {
    name: "Open King's Indian centre",
    is: v => v.my('c4') && v.my('e4') && v.iLack('d') && v.their('d6') && v.their('c6 c7') && v.theyLack('e'),
    mine: [
      { text: 'Press on the d6-pawn along the d-file.', when: v => v.mine('rook') },
      { text: 'Expand with f2-f4, and break with e4-e5 or f4-f5 when the pieces stand behind it.', push: 'f4 e5 f5' },
      { text: 'Avoid trades. The extra space needs pieces on the board.', when: trade },
    ],
    theirs: [
      { text: 'Break with d6-d5. If it works, it solves every problem at once.', push: 'd5' },
      { text: 'Put knights on c5 and e5 and press on e4 and c4. A pawn on a5 keeps the c5-knight there.', when: v => v.theirs('knight') },
      { text: 'Trade a pair or two of minor pieces to ease the lack of space.', when: theyTrade },
    ],
  },
  {
    name: 'Fixed centre, e4 against e5, with the d-file open',
    is: v => v.my('c4') && v.my('e4') && v.iLack('d') && v.their('e5') && v.their('c6') && v.theyLack('d'),
    mine: [
      { text: 'Push c4-c5 to gain space and the d6-square for a piece.', push: 'c5' },
      { text: 'Guard d4. It is the one hole in the camp, and a knight there would be hard to remove.' },
      { text: 'Take the d-file, and gain space on the queenside.', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Bring a knight to d4. No pawn can drive it off.', when: v => v.theirs('knight') },
      { text: 'Stop c4-c5: a7-a5 and a knight on c5.', when: v => v.theirs('knight') && !v.my('c5 b4') },
      { text: 'Trade the {dark}-squared bishops, since the enemy one guards d4.', when: v => v.theirBishop('dark') && v.myBishop('dark') },
    ],
  },
  {
    name: 'French structure with a backward e-pawn',
    is: v => v.my('d4') && v.iLack('e') && v.their('d5') && v.their('e6') && v.theyLack('f'),
    mine: [
      { text: 'Hold e5 and put a knight there. While e5 is under control, the e6-pawn stays weak.', when: v => v.mine('knight') },
      { text: 'Double rooks on the e-file against e6.', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Break with e6-e5. It gets rid of the weak pawn and frees the pieces behind it.', push: 'e5' },
      { text: 'Press on d4 with c7-c5 and a knight on c6, so that the pieces guarding e5 are tied to the pawn.', when: v => v.theirs('knight') },
      { text: 'Use the half-open f-file, even with a rook sacrifice on f3 when that knight holds everything together.', when: v => v.theirs('rook') && v.mineOn('knight', 'f3') },
    ],
  },
  {
    name: 'French structure with d4 free for a piece',
    is: v => v.my('e5') && v.iLack('d') && v.their('d5') && v.their('e6') && v.theyLack('c'),
    mine: [
      { text: 'Hold d4 and put a knight there.', when: v => v.mine('knight') },
      { text: 'Push f4-f5: against e6 it opens the f-file, and f5-f6 goes for the king.', push: 'f5 f6' },
    ],
    theirs: [
      { text: 'Break with f7-f6 against e5, before the attack gets going.', push: 'f6' },
      { text: 'Push b7-b5-b4 on the queenside, with a rook on the half-open c-file.', push: 'b5 b4' },
      { text: 'Trade the bad bishop, or get it outside the pawn chain.', when: v => v.theirsOn('bishop', 'c8 d7 e8 b7') },
    ],
  },
  {
    name: 'French pawn chain',
    is: v => v.my('d4') && v.my('e5') && v.their('d5') && v.their('e6'),
    mine: [
      { text: 'Push f2-f4-f5 against the chain. It opens the f-file or drives a wedge into f6.', push: 'f4 f5' },
      { text: 'Attack the king with pieces: the e5-pawn takes f6 from its best defender. Look at a bishop on d3 and the queen on the h-file.', when: v => v.iAttack && v.myBishop('light') },
      { text: 'Keep d4 firmly covered. The attack only works while the centre stands.' },
    ],
    theirs: [
      { text: 'Hit the base of the chain with c7-c5, then press on d4 with a knight on c6 and the queen on b6.', push: 'c5' },
      { text: 'Challenge e5 with f7-f6, or stop the attack with f7-f5.', push: 'f6 f5' },
      { text: 'Trade the bad bishop, for example with b7-b6 and Ba6, or get it outside the pawn chain.', when: v => v.theirsOn('bishop', 'c8 d7 e8 b7') },
    ],
  },
  {
    name: 'Queenside space with a pawn on c5',
    is: v => v.my('c5') && v.my('d4') && v.iLack('e') && v.their('d5') && v.theyLack('c') && !v.theyLack('e'),
    mine: [
      { text: 'Advance the queenside pawns, b4-b5 and then c5-c6, to make a passed pawn.', push: 'b4 b5 c6' },
      { text: 'Use e5 for a knight.', when: v => v.mine('knight') },
    ],
    theirs: [
      { text: 'Hit the front of the chain with b7-b6.', push: 'b6' },
      { text: 'Press on d4: a knight on c6 and a bishop on f6.', when: theyTrade },
      { text: 'Break with e6-e5.', push: 'e5' },
    ],
  },
  {
    name: 'Dragon structure',
    is: v => v.my('e4') && v.iLack('d') && v.my('c2 c3') && v.their('d6') && v.their('e7') && v.their('g6') && v.theyLack('c'),
    mine: [
      { text: 'After castling long, open the h-file with h2-h4-h5 and trade the g7-bishop.', push: 'h4 h5', when: v => v.iAttack && v.theirsOn('bishop', 'g7') },
      { text: 'After castling short, play in the centre: rooks on the d- and e-files and a knight on d5.', when: v => v.mine('knight') && v.mine('rook') },
    ],
    theirs: [
      { text: 'Use the c-file: a rook there and a knight on c4.', when: v => v.theirs('rook') && v.theirs('knight') },
      { text: 'Keep the g7-bishop. It guards the king and hits the queenside.', when: v => v.theirsOn('bishop', 'g7') },
      { text: 'Look for a rook sacrifice on c3 that breaks up the pawns there.', when: v => v.theirs('rook') && v.mineOn('knight', 'c3') && v.my('b2') },
    ],
  },
  {
    name: 'Scheveningen structure',
    is: v => v.my('e4') && v.iLack('d') && v.my('c2 c3') && v.their('d6') && v.their('e6') && v.theyLack('c'),
    mine: [
      { text: 'Storm the kingside with g2-g4-g5, which also drives a knight from f6.', push: 'g4 g5', when: v => v.iAttack },
      { text: 'Push f4-f5 against e6. If the pawn moves on to e5, d5 becomes a strong square for a knight.', push: 'f5' },
      { text: 'Break with e4-e5 after f2-f4, to open lines for an attack.', push: 'e5' },
    ],
    theirs: [
      { text: 'Break with d6-d5 as soon as it works tactically. It is the best answer to a wing attack.', push: 'd5' },
      { text: 'Use the half-open c-file, with a knight on c4.', when: v => v.theirs('rook') && v.theirs('knight') },
      { text: 'Push b7-b5-b4 to drive a knight from c3 and loosen e4.', push: 'b5 b4' },
    ],
  },
  {
    name: 'Caro-Kann structure',
    is: v => v.my('d4') && v.iLack('e') && !v.iLack('c') && v.theyLack('d') && v.their('c6') && v.their('e6'),
    mine: [
      { text: 'Use the extra space: a knight on e5, and play on the kingside.', when: v => v.mine('knight') },
      { text: 'Hold back the freeing move c6-c5, or be ready to open the position when it comes.' },
      { text: 'With the pawn on c4, look at d4-d5 when the pieces are ready, or c4-c5 to clamp down on d6.', push: 'd5 c5', when: v => v.my('c4') },
    ],
    theirs: [
      { text: 'Free the position with c6-c5. It is the main aim.', push: 'c5' },
      { text: 'Break with e6-e5 instead, when enough pieces cover that square.', push: 'e5' },
      { text: 'Trade a pair or two of minor pieces to ease the lack of space.', when: theyTrade },
    ],
  },
  {
    name: 'Slav structure',
    is: v => v.my('d4') && !v.iLack('e') && v.iLack('c') && v.theyLack('d') && v.their('c6') && v.their('e6'),
    mine: [
      { text: 'Hold back c6-c5: a rook on the c-file, and b2-b4 when it fits.', push: 'b4' },
      { text: 'Gain the centre with e3-e4, and later e4-e5 for the d6-square.', push: 'e4 e5' },
      { text: 'Put knights on e5 and c5.', when: v => v.mine('knight') },
    ],
    theirs: [
      { text: 'Free the position with c6-c5 or e6-e5. Prepare whichever the other side covers less.', push: 'c5 e5' },
      { text: 'Once the enemy pawn is on e4, press on the centre: it is wide, and has to be guarded.', when: v => v.my('e4') },
    ],
  },
  {
    name: 'Grünfeld centre',
    is: v => v.my('d4') && v.my('e4') && !v.my('c4') && v.theyLack('d') && (v.theyLack('c') || v.their('c5')) && v.their('e6 e7'),
    mine: [
      { text: 'Push d4-d5 to make a passed pawn or gain space.', push: 'd5' },
      { text: 'Attack the king: e4-e5 takes f6 from its defenders, and h2-h4-h5 opens a file.', push: 'e5 h5', when: v => v.iAttack },
      { text: 'Fight for the c-file. Whoever has it decides which side of the board counts.', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Press on the d4-pawn with pieces: rook on the d-file, knight on c6, bishop on the long diagonal.', when: v => v.theirs('rook') && v.theirs('knight') && v.theirBishop('dark') },
      { text: 'Trade pieces and head for the endgame, where the queenside majority makes a distant passed pawn.', when: theyTrade },
      { text: 'Take the c-file.', when: v => v.theirs('rook') },
    ],
  },
  {
    name: 'Queenside majority against kingside majority',
    is: v => v.iLack('de') && !v.iLack('c') && !v.iLack('b') && v.theyLack('cd') && !v.theyLack('e') && !v.theyLack('b'),
    mine: [
      { text: 'Advance the queenside majority to make a passed pawn. It counts most in the endgame.', push: 'b4 c4 b5 c5' },
      { text: 'Take the d-file and aim for the seventh rank.', when: v => v.mine('rook') },
    ],
    theirs: [
      { text: 'Minority attack: a7-a5 and b7-b5-b4, to break up the majority before it moves.', push: 'b5 b4' },
      { text: 'Take the d-file first. It is the only fully open one.', when: v => v.theirs('rook') },
      { text: 'Advance the e- and f-pawns to gain space in the centre.', push: 'e5 f5' },
    ],
  },
  {
    name: 'Italian and Spanish centre',
    is: v => v.my('e4') && v.my('d3 d4') && v.my('c2 c3') && v.their('e5') && v.their('d6') && !v.theyLack('c'),
    mine: [
      { text: 'Play d3-d4 when it is well supported, usually by a pawn on c3.', push: 'd4' },
      { text: 'Bring the queenside knight round to f5, by way of d2, f1 and g3.', when: v => v.mineOn('knight', 'b1 d2') && !v.their('g6') },
      { text: 'Gain queenside space with a2-a4.', push: 'a4' },
    ],
    theirs: [
      { text: 'Break with d6-d5. If it can be played safely, the opening problems are over.', push: 'd5' },
      { text: 'Aim a knight at f4, by way of h5 or g6.', when: v => v.theirs('knight') && !v.my('g3') },
      { text: 'Gain queenside space with a7-a5 or b7-b5.', push: 'a5 b5' },
    ],
  },
  {
    name: 'Symmetrical centre with an open c-file',
    is: v => v.my('d4') && v.my('e2 e3') && v.their('d5') && v.their('e6 e7') && v.iLack('c') && v.theyLack('c'),
    mine: [
      { text: 'Take the c-file first, and aim for the seventh rank.', when: v => v.mine('rook') },
      { text: 'Put a knight on e5 or c5.', when: v => v.mine('knight') },
      { text: 'Open the centre with e3-e4 when better developed.', push: 'e4' },
    ],
    theirs: [
      { text: 'Contest the c-file. If the rooks come off there, the game is close to level.', when: v => v.theirs('rook') },
      { text: 'Put a knight on e4 or c4.', when: v => v.theirs('knight') },
      { text: 'Open the centre with e6-e5 when better developed.', push: 'e5' },
    ],
  },
  {
    name: 'Exchange French structure',
    is: v => v.my('d4') && v.their('d5') && v.iLack('e') && v.theyLack('e') && v.my('c2 c3') && v.their('c6 c7'),
    mine: [
      { text: 'Fight for the e-file, the only open one, but keep a pair of rooks to play for a win.', when: v => v.mine('rook') },
      { text: 'Use e5 for a knight.', when: v => v.mine('knight') },
      { text: 'Unbalance the game with c2-c4, at the price of an isolated pawn if it is taken.', push: 'c4' },
    ],
    theirs: [
      { text: 'Fight for the e-file, the only open one, but keep a pair of rooks to play for a win.', when: v => v.theirs('rook') },
      { text: 'Use e4 for a knight.', when: v => v.theirs('knight') },
      { text: 'Unbalance the game with c7-c5, at the price of an isolated pawn if it is taken.', push: 'c5' },
    ],
  },
];

/** `text` with its colours filled in and its squares turned round when "my" side is Black. */
const turned = (text: string, me: Color) => {
  const white = me === 'white';
  const out = text.replaceAll('{light}', white ? 'light' : 'dark').replaceAll('{dark}', white ? 'dark' : 'light');
  return white ? out : out.replace(/([a-h])([1-8])(?!\d)/g, (_, file, rank) => file + (9 - rank));
};

/** The structure on the board and both sides' plans, the side to move first, or null when no structure fits or too few
    pieces are left for its plans (fewer than two a side besides the king). */
export interface StructurePlans { name: string; sides: { side: Color; plans: { text: string; push: string[] }[] }[] }
export function structurePlans(pos: Position): StructurePlans | null {
  const b = pos.board, pieces = b.occupied.diff(b.pawn).diff(b.king);
  if (pieces.intersect(b.white).size() < 2 || pieces.intersect(b.black).size() < 2) return null;
  const pawns = (color: Color) => b.pawn.intersect(b[color]);
  const at = (color: Color, me: Color, squares: string) => turned(squares, me).split(' ').some(s => pawns(color).has(parseSquare(s)!));
  const lacks = (color: Color, names: string) => ![...pawns(color)].some(p => names.includes('abcdefgh'[squareFile(p)]));
  const on = (role: Role, color: Color, me: Color, squares: string) => turned(squares, me).split(' ').some(s => b[role].intersect(b[color]).has(parseSquare(s)!));
  const bishop = (color: Color, me: Color, shade: Shade) =>
    b.bishop.intersect(b[color]).intersects((shade === 'light') === (me === 'white') ? SquareSet.lightSquares() : SquareSet.darkSquares());
  const attacks = (color: Color) => b.queen.intersects(b[color]) && squareFile(b.kingOf(opposite(color)) ?? 0) >= 4;
  for (const { name, is, mine, theirs } of STRUCTURES) for (const me of ['white', 'black'] as const) {
    const them = opposite(me);
    const v: View = {
      my: s => at(me, me, s), their: s => at(them, me, s), iLack: f => lacks(me, f), theyLack: f => lacks(them, f),
      mine: r => b[r].intersects(b[me]), theirs: r => b[r].intersects(b[them]),
      mineOn: (r, s) => on(r, me, me, s), theirsOn: (r, s) => on(r, them, me, s),
      myBishop: c => bishop(me, me, c), theirBishop: c => bishop(them, me, c),
      iAttack: attacks(me), theyAttack: attacks(them),
    };
    if (!is(v)) continue;
    const side = (color: Color, plans: Plan[]) => ({ side: color, plans: plans.flatMap(({ text, push, when }) => {
      const squares = push ? turned(push, me).split(' ').filter(s => canPush(pos, color, s)) : [];
      const here = push && !squares.length || when && !when(v) ? null : fromHere(pos, turned(text, me));
      return here ? [{ text: here, push: squares }] : [];
    }) });
    const sides = [side(me, mine), side(them, theirs)];
    return { name, sides: pos.turn === me ? sides : sides.reverse() };
  }
  return null;
}

/** Can a pawn of `color` still get to `square` by pushes alone: one behind it on the file, with no pawn in between or on it. */
function canPush({ board }: Position, color: Color, square: string): boolean {
  const back = color === 'white' ? -8 : 8, to = parseSquare(square)!;
  if (board.pawn.has(to)) return false;
  for (let s = to + back; s >= 0 && s < 64; s += back) if (board.pawn.has(s)) return board[color].has(s);
  return false;
}

/** `text` with every pawn's way ("b2-b4-b5") starting where that pawn stands now: "b3-b4-b5", or "b5" once it is there; a
    way that goes on from a square named before ("f7-f5, then f5-f4") stays as it is until the pawn is past its start.
    A way up the board is White's pawn, down is Black's. Null when that side has no pawn on the file: no such plan. */
function fromHere({ board }: Position, text: string): string | null {
  let gone = false;
  const out = text.replace(/\b([a-h])[1-8](?:-\1[1-8])+/g, (way, file: string, at: number) => {
    const squares = way.split('-'), up = squares[0] < squares.at(-1)!, own = board.pawn.intersect(board[up ? 'white' : 'black']);
    const ranks = [...own].filter(p => 'abcdefgh'[squareFile(p)] === file).map(p => squareRank(p) + 1);
    if (!ranks.length) { gone = true; return way; }
    const rank = up ? Math.max(...ranks) : Math.min(...ranks);
    const left = squares.filter(s => (up ? Number(s[1]) > rank : Number(s[1]) < rank));
    if (left.length === squares.length && text.slice(0, at).includes(squares[0])) return way;
    return left.length ? [file + rank, ...left].join('-') : squares.at(-1)!;
  });
  return gone ? null : out;
}

/** The structure's plans as the panel shows them (markdown), or null when no structure fits. With `line`, the engine's
    line from this position (line_with_evals), a plan whose pawn move it plays says so, with that move. */
export function structureText(pos: Position, line = ''): string | null {
  const found = structurePlans(pos);
  if (!found) return null;
  const [plies] = linePlies(line);
  const played = (side: Color, push: string[]) =>
    plies.find(p => p.no.endsWith('...') === (side === 'black') && push.includes(p.san.replace(/[+#]$/, '')));
  const lists = found.sides.filter(s => s.plans.length).map(({ side, plans }) => `**${side === 'white' ? 'White' : 'Black'}**\n${plans.map(({ text, push }) => {
    const ply = played(side, push);
    return `- ${text}${ply ? ` The engine's line plays ${ply.no}${ply.san}.` : ''}`;
  }).join('\n')}`);
  return [`### ${found.name}`, 'The usual plans in this pawn structure, which may not fit this exact position:', ...lists].join('\n\n');
}
