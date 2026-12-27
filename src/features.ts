// The features: structural facts about one side's pawns and pieces, the one table that words them as labels, and the
// imbalances and leaf diffs built from them. Pure board code: no engine, no LLM.

import { FILE_NAMES, SquareSet, attacks, makeSquare, opposite, parseSquare, pawnAttacks, squareFile, squareRank } from './chessops.ts';
import type { Board, Color, FileName, Position, Role, Square, SquareName } from './chessops.ts';

/** Whose pieces a label is about: 'your' or "opp's". */
export type Owner = 'your' | "opp's";

/** One structural fact about one side (or both), before it is worded: see KINDS. */
export type Feature =
  | { kind: 'bishopPair' }
  | { kind: 'outpost'; role: Role | undefined; square: SquareName }
  | { kind: 'outpostSquare'; square: SquareName }
  | { kind: 'hole'; square: SquareName }
  | { kind: 'rookFile'; open: 'open' | 'semi-open'; file: FileName }
  | { kind: 'passed'; file: FileName }
  | { kind: 'doubled'; file: FileName }
  | { kind: 'isolated'; file: FileName }
  | { kind: 'backward'; square: SquareName }
  | { kind: 'shieldHole'; file: FileName; pushed?: true }
  | { kind: 'kingInCentre' }
  | { kind: 'islands'; from: number; to: number }
  | { kind: 'islandCount'; count: number }
  | { kind: 'pieceImbalance'; mine: string; theirs: string }
  | { kind: 'oppositeBishops' }
  | { kind: 'badBishop'; square: SquareName; color: Color; fixed: SquareName[] }
  | { kind: 'space'; zone: Zone };
/** A part of the board for space: the a-c, c-f or f-h files. */
export type Zone = 'queenside' | 'central' | 'kingside';
export type FeatureKind = Feature['kind'];
export type FeatureOf<K extends FeatureKind> = Extract<Feature, { kind: K }>;
/** 'move' words a label on a move in a line; unset, a label on a position. */
export type LabelCtx = 'move';
/** One entry of KINDS. `sample` holds placeholder text, not real field values. */
export interface Kind<K extends FeatureKind> {
  word: (f: FeatureOf<K>, ctx?: LabelCtx, you?: Color) => string;
  sample?: Record<string, string>;
}
/** The features of a position: the side to move's, the opponent's, and those of both sides. */
export interface FeatureSets { yours: Feature[]; opponents: Feature[]; both: Feature[] }
/** The imbalances worded for the fact sheet; a side with none is null. */
export interface Imbalances { yours: string[] | null; opponents: string[] | null; both: string[] | null }
/** The sheet's after_each_line: what stands at the end of one line but not the other. */
export interface LeafDiff {
  pieces_left: { alternative: string; played: string };
  only_after_alternative: string[] | null;
  only_after_played: string[] | null;
}

/** Whose pieces a label is about, on a sheet written for `you`: 'your' or "opp's". */
export const owner = (color: Color, you: Color): Owner => (color === you ? 'your' : "opp's");

const LIGHT = SquareSet.lightSquares(), DARK = SquareSet.darkSquares();
const files = (fs: number[]) => fs.map(f => SquareSet.fromFile(f)).reduce((a, b) => a.union(b));
const CENTRE_FILES = files([2, 3, 4, 5]); // c-f
const HOLE_FILES = files([1, 2, 3, 4, 5, 6]); // b-g
const ahead = (color: Color, sq: Square): Square => (color === 'white' ? sq + 8 : sq - 8);
const sameColour = (sq: Square) => (LIGHT.has(sq) ? LIGHT : DARK);
const PIECES: ('queen' | 'rook' | 'bishop' | 'knight')[] = ['queen', 'rook', 'bishop', 'knight'];
/** A sheet field with nothing in it is null, not []. */
export const orNull = <T>(list: T[]): T[] | null => (list.length ? list : null);

// ---- features: structural facts about one side's pawns and pieces, and the one place they are worded ----

/** A feature's identity: two features with the same key are the same fact (two rooks on one open file are one). */
export const key = (f: { kind: FeatureKind; square?: SquareName; file?: FileName; zone?: Zone; pushed?: true }) => `${f.kind} ${f.square ?? f.file ?? f.zone ?? ''}${f.pushed ? ' pushed' : ''}`;
const uniq = (features: Feature[]): Feature[] => [...new Map(features.map(f => [key(f), f])).values()];

/** The label kinds: how a feature of each kind reads on the fact sheet, without its owner, and a `sample` feature with
    placeholder fields whose wording (in the 'move' form) the sheet legend quotes, so a test keeps the two in step. A kind
    with no sample is one the legend describes in other words. `ctx` is 'move' for a label on a move in a line, where a rook
    file and the bishop pair read differently from the position labels. */
export const KINDS: { [K in FeatureKind]: Kind<K> } = {
  bishopPair: { word: (f, ctx) => (ctx === 'move' ? 'bishop pair gone' : 'bishop pair'), sample: {} },
  outpost: { word: f => `${f.role} on outpost ${f.square}`, sample: { role: '<knight|bishop>', square: '<square>' } },
  outpostSquare: { word: f => `outpost square ${f.square}`, sample: { square: '<square>' } },
  hole: { word: f => `hole ${f.square}`, sample: { square: '<square>' } },
  rookFile: { word: (f, ctx) => (ctx === 'move' ? `rook on ${f.open} file` : `rook on ${f.open} ${f.file}-file`), sample: { open: 'open|semi-open' } },
  passed: { word: f => `passed ${f.file}-pawn`, sample: { file: '<file>' } },
  doubled: { word: f => `${f.file}-pawns doubled`, sample: { file: '<file>' } },
  isolated: { word: f => `${f.file}-pawn isolated`, sample: { file: '<file>' } },
  backward: { word: f => `pawn on ${f.square} backward`, sample: { square: '<square>' } },
  // `pushed`: a pawn of that side still stands on the file, further up. Worded as what the board shows: it may have
  // stood there from the start, behind the shield pawn that was taken, or have come from the next file
  shieldHole: { word: f => (f.pushed ? `${f.file}-pawn too far up to shelter the king` : `king shield lost its ${f.file}-pawn`), sample: { file: '<file>' } },
  kingInCentre: { word: () => 'king still in the centre', sample: {} },
  islands: { word: f => `pawn islands ${f.from} to ${f.to}`, sample: { from: 'N', to: 'M' } }, // the count changed on one move
  islandCount: { word: f => `pawns in ${f.count} islands`, sample: { count: 'N' } }, // the count at the end of a line, when the two lines differ
  // shared by both sides, so worded with their owner, from `you`'s view
  pieceImbalance: { word: ({ mine, theirs }) => `piece imbalance: ${mine && theirs ? `your ${mine} for opp's ${theirs}` : mine ? `your extra ${mine}` : `opp's extra ${theirs}`}` },
  oppositeBishops: { word: () => 'opposite-coloured bishops', sample: {} },
  space: { word: f => `more ${f.zone} space` }, // self-explaining: no legend entry, so it is one fact, not a plan lead
  badBishop: { word: (f, ctx, you) => `${owner(f.color, you!)} bishop on ${f.square} is bad: ${owner(f.color, you!)} pawns on ${f.fixed.join(', ')} are fixed on its colour` },
};
export const word = <K extends FeatureKind>(f: FeatureOf<K>, ctx?: LabelCtx, you?: Color): string => KINDS[f.kind].word(f, ctx, you);

export function hasBishopPair(board: Board, color: Color): boolean {
  const bishops = board.bishop.intersect(board[color]);
  return bishops.intersects(LIGHT) && bishops.intersects(DARK);
}

/** A square on `color`'s 4th-6th rank, protected by a `color` pawn, that no enemy pawn can ever attack.
    ponytail: an enemy pawn that is blocked still counts as able to attack it. */
export function isOutpost(board: Board, sq: Square, color: Color): boolean {
  const r = squareRank(sq), rel = color === 'white' ? r : 7 - r;
  if (rel < 3 || rel > 5 || !pawnAttacks(opposite(color), sq).intersects(board.pawn.intersect(board[color]))) return false;
  return !enemyPawnCanAttack(board, sq, color);
}

/** Can an enemy pawn of `color`'s opponent ever attack `sq`: one on a neighbouring file that has not gone past it.
    ponytail: an enemy pawn that is blocked still counts as able to attack it. */
export function enemyPawnCanAttack(board: Board, sq: Square, color: Color): boolean {
  const r = squareRank(sq);
  for (const p of board.pawn.intersect(board[opposite(color)]))
    if (Math.abs(squareFile(p) - squareFile(sq)) === 1 && (color === 'white' ? squareRank(p) > r : squareRank(p) < r)) return true;
  return false;
}

/** The fewest moves the piece on `from` needs to reach `to`, every other piece standing still: it cannot pass through
    pieces or land on its own, it may land on (take) an enemy piece but not go on from there, and it does not stop on
    a square an enemy pawn attacks on the way (the pawn would take it). Undefined past `max` moves. Pieces only: a
    pawn's route is not worked out. */
export function route(board: Board, from: Square, to: Square, max = 4): number | undefined {
  const piece = board.get(from);
  if (!piece || piece.role === 'pawn') return undefined;
  const occupied = board.occupied.without(from), own = board[piece.color].without(from), enemy = board[opposite(piece.color)];
  const pawns = board.pawn.intersect(enemy);
  const hit = (sq: Square) => pawnAttacks(piece.color, sq).intersects(pawns); // an enemy pawn attacks sq
  let frontier = [from], seen = SquareSet.empty().with(from);
  for (let n = 1; n <= max && frontier.length; n++) {
    const next = [];
    for (const sq of frontier)
      for (const t of attacks(piece, sq, occupied).diff(own)) {
        if (t === to) return n;
        if (seen.has(t)) continue;
        seen = seen.with(t);
        if (!enemy.has(t) && !hit(t)) next.push(t);
      }
    frontier = next;
  }
  return undefined;
}

/** How soon a piece of `color` can settle on the empty square `sq`: the fewest moves a knight (up to 3) or a bishop (up to
    2) needs, or undefined when none gets there or the enemy's pieces cover it more often than `color`'s do (the KID's d3
    under Ne1, Be2 and Qd1: a knight that goes there is taken, not settled).
    ponytail: a static count; pieces that move or that attack through others are not seen */
function settle(board: Board, sq: Square, color: Color): number | undefined {
  const cover = (c: Color) => [...board[c]].filter(p => attacks(board.get(p)!, p, board.occupied).has(sq)).length;
  if (cover(opposite(color)) > cover(color)) return undefined;
  const moves = [...board.knight.intersect(board[color])].map(k => (k === sq ? 0 : route(board, k, sq, 3)))
    .concat([...board.bishop.intersect(board[color])].map(b => (b === sq ? 0 : route(board, b, sq, 2)))).filter(n => n !== undefined);
  return moves.length ? Math.min(...moves) : undefined;
}

/** Holes for `color` in the enemy camp (its 5th-6th rank, b-g files): squares no enemy pawn can ever attack, next to an
    enemy pawn that has gone past them, with no pawn and no enemy piece on them (a piece there holds the square) and none of
    `color`'s pawns defending them (that is an outpost). Silman's holes, where a piece can settle for good: only the two
    a piece of `color` can settle on soonest (see settle): a far hole nobody can use is noise. */
export function holes(board: Board, color: Color): FeatureOf<'hole'>[] {
  const found: { sq: Square; near: number }[] = [], theirs = board.pawn.intersect(board[opposite(color)]);
  const camp = SquareSet.fromRank(color === 'white' ? 4 : 3).union(SquareSet.fromRank(color === 'white' ? 5 : 2));
  for (const sq of HOLE_FILES.intersect(camp).diff(board.pawn).diff(board[opposite(color)])) {
    const f = squareFile(sq), sides = SquareSet.fromFile(f - 1).union(SquareSet.fromFile(f + 1));
    if (!theirs.intersects(sides) || enemyPawnCanAttack(board, sq, color)) continue;
    if (pawnAttacks(opposite(color), sq).intersects(board.pawn.intersect(board[color]))) continue; // an outpost
    const near = settle(board, sq, color);
    if (near !== undefined) found.push({ sq, near });
  }
  // ponytail: two holes at most, nearest first (ties by square); raise if answers miss a third that matters
  return found.sort((a, b) => a.near - b.near || a.sq - b.sq).slice(0, 2).sort((a, b) => a.sq - b.sq)
    .map(({ sq }) => ({ kind: 'hole', square: makeSquare(sq) }));
}

/** Empty outposts for `color`: holes in the enemy pawns that a `color` knight or bishop could take. Only next to an
    enemy pawn that has gone past it; with no enemy pawn near, every pawn-protected square would count. No reach or
    cover filter, unlike holes: authors call a contested or not yet reachable outpost square weak (book audit 2026-11-16:
    such filters removed 20 squares the author backs for 6 the author rejects).
    ponytail: c-f files only, where a piece there matters most; add the wings if answers miss a g5/b5 hole. */
export function outpostSquares(board: Board, color: Color): Feature[] {
  const out: Feature[] = [], theirs = board.pawn.intersect(board[opposite(color)]);
  for (const sq of CENTRE_FILES.diff(board.occupied)) {
    const f = squareFile(sq), sides = SquareSet.fromFile(f - 1).union(SquareSet.fromFile(f + 1));
    if (theirs.intersects(sides) && isOutpost(board, sq, color)) out.push({ kind: 'outpostSquare', square: makeSquare(sq) });
  }
  return out;
}

/** `color`'s isolated, doubled and backward pawns, as SF 15 defines them (src/pawns.cpp), except that a passed pawn is
    not called isolated: it is an asset to push, not a target (book audit 2026-11-16: 6 author contradictions, 0 support). */
export function pawnWeaknesses(board: Board, color: Color): Feature[] {
  const own = board.pawn.intersect(board[color]), theirs = board.pawn.diff(own), out: Feature[] = [];
  for (const p of own) {
    const f = squareFile(p), file = SquareSet.fromFile(f), name = FILE_NAMES[f];
    const neighbours = own.intersect(SquareSet.fromFile(Math.max(f - 1, 0)).union(SquareSet.fromFile(Math.min(f + 1, 7)))).diff(file);
    if (own.intersect(file).size() > 1) out.push({ kind: 'doubled', file: name });
    if (neighbours.isEmpty()) {
      const passed = ![...theirs].some(t => Math.abs(squareFile(t) - f) <= 1 && (color === 'white' ? squareRank(t) > squareRank(p) : squareRank(t) < squareRank(p)));
      if (!passed) out.push({ kind: 'isolated', file: name });
      continue;
    }
    // behind all its neighbours, and the square in front is blocked or attacked by an enemy pawn
    const behind = [...neighbours].every(n => (color === 'white' ? squareRank(n) > squareRank(p) : squareRank(n) < squareRank(p)));
    const up = ahead(color, p);
    if (behind && (theirs.has(up) || pawnAttacks(color, up).intersects(theirs))) out.push({ kind: 'backward', square: makeSquare(p) });
  }
  return uniq(out);
}

/** The change in `color`'s pawn islands (groups of pawns on adjacent files) from board `x` to board `y`, or null when the
    counts are equal or `color` has a different number of pawns on each: fewer islands from losing a pawn is no better structure. */
export function islandChange(x: Board, y: Board, color: Color): FeatureOf<'islands'> | null {
  const pawns = (board: Board) => board.pawn.intersect(board[color]);
  const count = (board: Board) => { const f = new Set([...pawns(board)].map(squareFile)); return [...f].filter(i => !f.has(i - 1)).length; };
  const n = count(x), m = count(y);
  return n !== m && pawns(x).size() === pawns(y).size() ? { kind: 'islands', from: n, to: m } : null;
}

/** `color`'s passed pawns: no enemy pawn ahead of it on its own or a neighbouring file. */
export function passedPawns(board: Board, color: Color): Feature[] {
  const own = board.pawn.intersect(board[color]), theirs = board.pawn.diff(own), out: Feature[] = [];
  for (const p of own) {
    const f = squareFile(p), r = squareRank(p);
    if (![...theirs].some(t => Math.abs(squareFile(t) - f) <= 1 && (color === 'white' ? squareRank(t) > r : squareRank(t) < r)))
      out.push({ kind: 'passed', file: FILE_NAMES[f] });
  }
  return uniq(out);
}

/** Holes in the pawn shield of `color`'s castled king (on its back rank, or within its first `ranks` ranks, not on the
    d/e-file): files next to the king with no own pawn on the 2nd or 3rd rank, `pushed` when one stands further up the
    file. Files as in SF 15's shelter (king file kept within b-g). */
export function shieldHoles(board: Board, color: Color, ranks = 1): Feature[] {
  const out: Feature[] = [], k = board.kingOf(color), back = color === 'white' ? 0 : 7;
  if (k === undefined || Math.abs(squareRank(k) - back) >= ranks || squareFile(k) === 3 || squareFile(k) === 4) return out;
  const own = [...board.pawn.intersect(board[color])], c = Math.min(Math.max(squareFile(k), 1), 6);
  for (let f = c - 1; f <= c + 1; f++) {
    const pawns = own.filter(p => squareFile(p) === f);
    if (!pawns.some(p => Math.abs(squareRank(p) - back) <= 2)) out.push({ kind: 'shieldHole', file: FILE_NAMES[f], ...pawns.length && { pushed: true } });
  }
  return out;
}

/** `color`'s king is still on the d-f files while the enemy has its queen and two more pieces, and the enemy king has
    left the centre, or `color` can no longer castle and the d- or e-file has at most one pawn (the centre is open). */
function kingInCentre(pos: Position, color: Color): boolean {
  const b = pos.board, them = b[opposite(color)], central = (sq: Square | undefined) => sq !== undefined && squareFile(sq) >= 3 && squareFile(sq) <= 5;
  if (!central(b.kingOf(color)) || !them.intersects(b.queen) || them.diff(b.pawn).diff(b.king).size() < 3) return false;
  if (!central(b.kingOf(opposite(color)))) return true;
  const canCastle = pos.castles.castlingRights.intersects(SquareSet.fromRank(color === 'white' ? 0 : 7));
  return !canCastle && [3, 4].some(f => b.pawn.intersect(SquareSet.fromFile(f)).size() <= 1);
}

/** A rook on `sq` on an open or semi-open (no `color` pawn) file, else null. */
export function rookFile(board: Board, sq: Square, color: Color): FeatureOf<'rookFile'> | null {
  const pawns = board.pawn.intersect(SquareSet.fromFile(squareFile(sq)));
  const open = pawns.isEmpty() ? 'open' : pawns.intersects(board[color]) ? null : 'semi-open';
  return open && { kind: 'rookFile', open, file: FILE_NAMES[squareFile(sq)] };
}

const WHITE_HALF = [0, 1, 2, 3].map(r => SquareSet.fromRank(r)).reduce((a, b) => a.union(b)), BLACK_HALF = WHITE_HALF.complement();
const ZONES: [Zone, SquareSet][] = [['queenside', files([0, 1, 2])], ['central', CENTRE_FILES], ['kingside', files([5, 6, 7])]];
/** SF 15's SpaceThreshold (non-pawn material of both sides, in its middlegame piece values): below it space is not counted. */
const SPACE_NPM = 11551, NPM = { queen: 2538, rook: 1276, bishop: 825, knight: 781 };

/** Where `color` has more space: the zones (queenside a-c, centre c-f, kingside f-h) in which its pawns attack at least
    two more squares of the enemy half than the enemy's pawns attack of its half. Squares a pawn attacks across the middle
    are the territory it gains (the "pawn gains space" label marks the push); as in SF 15, only while enough pieces are
    left to use the room.
    ponytail: pawn attacks only; pieces that hold squares and blocked pawns are not counted. */
export function space(board: Board, color: Color): FeatureOf<'space'>[] {
  if (PIECES.reduce((n, r) => n + board[r].size() * NPM[r], 0) < SPACE_NPM) return [];
  const gained = (c: Color) => {
    let hit = SquareSet.empty();
    for (const p of board.pawn.intersect(board[c])) hit = hit.union(pawnAttacks(c, p));
    return hit.intersect(c === 'white' ? BLACK_HALF : WHITE_HALF);
  };
  const mine = gained(color), theirs = gained(opposite(color));
  return ZONES.filter(([, z]) => mine.intersect(z).size() >= theirs.intersect(z).size() + 2).map(([zone]) => ({ kind: 'space', zone }));
}

/** The pawn and square features of one side, `(board, color) -> [feature]`, for a position and for the change a move makes. */
const STRUCTURE = [passedPawns, pawnWeaknesses, shieldHoles, outpostSquares, holes, space];

/** Silman's imbalances as features: what stands on the board, for the side to move ("yours"), the opponent, and both
    (the piece imbalance and the end notes). Each list may be empty. A feature both sides have is listed for each (see
    imbalances, which lists it once as shared), except the bishop pair, listed only for a side the other lacks it.
    ponytail: structure and space only; development and initiative are left to the SF 15 terms. */
export function features(pos: Position, you: Color = pos.turn): FeatureSets {
  const b = pos.board, them = opposite(you);
  const side = (color: Color) => {
    const out: Feature[] = [];
    if (hasBishopPair(b, color) && !hasBishopPair(b, opposite(color))) out.push({ kind: 'bishopPair' });
    for (const sq of b[color].intersect(b.knight.union(b.bishop)))
      if (isOutpost(b, sq, color)) out.push({ kind: 'outpost', role: b.getRole(sq), square: makeSquare(sq) });
    for (const sq of b[color].intersect(b.rook)) {
      const file = rookFile(b, sq, color);
      if (file) out.push(file);
    }
    for (const detect of STRUCTURE) out.push(...detect(b, color));
    if (kingInCentre(pos, color)) out.push({ kind: 'kingInCentre' });
    return uniq(out);
  };
  // pieces one side has more of than the other: "your bishop for opp's knight", "opp's extra rook"
  const extra = (c: Color, d: Color) => PIECES.flatMap(r =>
    Array(Math.max(0, b[r].intersect(b[c]).size() - b[r].intersect(b[d]).size())).fill(r)).join(' and ');
  const mine = extra(you, them), theirs = extra(them, you);
  const both: Feature[] = [...mine || theirs ? [{ kind: 'pieceImbalance', mine, theirs } satisfies Feature] : [], ...endNoteFeatures(pos)];
  return { yours: side(you), opponents: side(them), both };
}

/** The imbalances worded for the fact sheet: what already differs on the board before any move per side, and under
    "both" the shared features, so a feature both sides have (a rook on the open d-file each, an isolated a-pawn each)
    reads "both sides: rook on open d-file" there, not as one side's asset. A list with none is null. */
export function imbalances(pos: Position, you: Color = pos.turn): Imbalances {
  const f = features(pos, you), theirs = new Set(f.opponents.map(key)), mine = new Set(f.yours.map(key));
  const differ = (list: Feature[], other: Set<string>) => orNull(list.filter(x => !other.has(key(x))).map(x => word(x)));
  const shared = f.yours.filter(x => theirs.has(key(x))).map(x => `both sides: ${word(x)}`);
  return { yours: differ(f.yours, theirs), opponents: differ(f.opponents, mine), both: orNull([...f.both.map(x => word(x, undefined, you)), ...shared]) };
}

/** The pieces `you` and the opponent still have, as 'you: Q R R B N, opp: Q R B B N'. */
function piecesLeft(board: Board, you: Color): string {
  const letters = { queen: 'Q', rook: 'R', bishop: 'B', knight: 'N' };
  const of = (color: Color) => PIECES.flatMap(r => Array(board[r].intersect(board[color]).size()).fill(letters[r])).join(' ') || 'no pieces';
  return `you: ${of(you)}, opp: ${of(opposite(you))}`;
}

/** What stands at the end of one line but not the other: the imbalance labels at each leaf (from `you`'s view),
    the pieces left, and the labels only one leaf has. A trade, an outpost taken or a pawn made weak inside a
    line shows up here, where the root "imbalances" cannot see it. `root` is the position both lines start from: a king
    that had left the centre there is not "still in the centre" at a leaf. */
export function leafDiff(leafA: Position | null, leafP: Position | null, you: Color, root?: Position): LeafDiff | null {
  if (!leafA || !leafP) return null;
  const colorOf = (whose: Owner) => (whose === 'your' ? you : opposite(you));
  const central = (pos: Position, whose: Owner) => { const k = pos.board.kingOf(colorOf(whose)); return k !== undefined && squareFile(k) >= 3 && squareFile(k) <= 5; };
  // [whose, feature] pairs; `whose` is null for a feature both sides share, which is worded with its owner inside
  const flat = (pos: Position): [Owner | null, Feature][] => {
    const f = features(pos, you);
    return [...f.yours.map((x): [Owner, Feature] => ['your', x]), ...f.opponents.map((x): [Owner, Feature] => ["opp's", x]), ...f.both.map((x): [null, Feature] => [null, x])]
      .filter(([whose, x]) => !(x.kind === 'kingInCentre' && whose && root && !central(root, whose)));
  };
  const a = flat(leafA), p = flat(leafP);
  for (const color of [you, opposite(you)]) {
    const islands = islandChange(leafA.board, leafP.board, color);
    if (islands) {
      a.push([owner(color, you), { kind: 'islandCount', count: islands.from }]);
      p.push([owner(color, you), { kind: 'islandCount', count: islands.to }]);
    }
  }
  // the same fact at both leaves is the same owner and every field equal; a wording change cannot alter that. A bad
  // bishop is the same fact while that side's bishop of that colour is bad, wherever it stands and whichever pawns fix it
  const same = ([w, f]: [Owner | null, Feature], [v, g]: [Owner | null, Feature]) => w === v && (JSON.stringify(f) === JSON.stringify(g)
    || (f.kind === 'badBishop' && g.kind === 'badBishop' && f.color === g.color && LIGHT.has(parseSquare(f.square)) === LIGHT.has(parseSquare(g.square))));
  // a shield pawn gone after both lines is no difference where the other line's king only stepped off its back rank
  // (Kh2, Kf2): measured from its first two ranks, the other leaf has the same hole
  const stepped = (e: [Owner | null, Feature], other: Position) => e[1].kind === 'shieldHole' && !!e[0]
    && shieldHoles(other.board, colorOf(e[0]), 2).some(h => key(h) === key(e[1]));
  const only = (x: [Owner | null, Feature][], y: [Owner | null, Feature][], other: Position) => orNull(x.filter(e => !y.some(o => same(e, o)) && !stepped(e, other))
    .map(([whose, f]) => (whose ? `${whose} ${word(f)}` : word(f, undefined, you))));
  return {
    pieces_left: { alternative: piecesLeft(leafA.board, you), played: piecesLeft(leafP.board, you) },
    only_after_alternative: only(a, p, leafP),
    only_after_played: only(p, a, leafA),
  };
}

/** Features of the position at the end of a line, shared by both sides: opposite-coloured bishops and bad bishops
    (at least two own centre pawns on the bishop's colour, each blocked by an enemy pawn). */
function endNoteFeatures(pos: Position): Feature[] {
  const b = pos.board, out: Feature[] = [];
  const w = b.bishop.intersect(b.white), k = b.bishop.intersect(b.black);
  if (w.size() === 1 && k.size() === 1 && w.intersects(LIGHT) !== k.intersects(LIGHT)) out.push({ kind: 'oppositeBishops' });
  for (const sq of b.bishop) {
    const color = b.getColor(sq)!;
    const fixed = [...b.pawn.intersect(b[color]).intersect(sameColour(sq)).intersect(CENTRE_FILES)]
      .filter(p => b.pawn.intersect(b[opposite(color)]).has(ahead(color, p)));
    if (fixed.length >= 2) out.push({ kind: 'badBishop', square: makeSquare(sq), color, fixed: fixed.map(makeSquare) });
  }
  return out;
}

/** The end-of-line features worded for the fact sheet, from `you`'s view; null when there are none. */
export function endNotes(pos: Position, you: Color): string[] | null {
  return orNull(endNoteFeatures(pos).map(f => word(f, undefined, you)));
}
