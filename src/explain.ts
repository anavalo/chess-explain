// Explain why one chess move is better than another.
//
// Stockfish 19 decides WHICH move is better (eval + main line).
// Stockfish 15's hand-crafted eval explains WHY (term-by-term diff a few moves into each line).
// An LLM turns those numbers into plain language.
//
// Runs in the side panel (engines in Web Workers) and in node (engines as child processes).
// The command line and the child processes are in cli.ts: this file ships in the panel, so it uses nothing of node's.

import {
  Chess, SquareSet, attacks, castlingSide, normalizeMove, kingCastlesTo, makeFen, makeSan, makeSquare, makeUci, opposite, parseFen,
  parseSan, parseUci, ray, squareFile, squareRank,
} from './chessops.ts';
import {
  endNotes, hasBishopPair, hasOpposition, imbalances, isOutpost, islandChange, key, leafDiff, orNull, outpostSquares, owner, passedPawns,
  pawnWeaknesses, rookBehind, rookFile, shieldHoles, word,
} from './features.ts';
import { askWithTool } from './agent.ts';
import type { Color, NormalMove, Position, Role, Square, SquareName } from './chessops.ts';
import type { Imbalances, LeafDiff, Owner } from './features.ts';

// ---- types ----

/** Sends UCI commands `cmds` and resolves with every output line up to and including the one `done` accepts. */
export type Until = (cmds: string[], done: (line: string) => boolean, signal?: AbortSignal) => Promise<string[]>;
/** All the fact builders need of an engine: uciEngine's, or a test's recorded or wrapped one. */
export interface UciLink { until: Until }
/** What uciEngine() returns. */
export interface Engine extends UciLink {
  /** Feed every line the engine writes here. */
  onLine: (line: string) => void;
  /** The engine is dead: its request under way and every later one reject with `error`. */
  fail: (error: Error) => void;
}
/** Two copies of the latest Stockfish (one per candidate line) and SF 15 for its terms, as startEngines() starts them. */
export interface Engines<E extends UciLink = UciLink> { sf: E; sf2: E; sf15: E }

/** An engine score from one side's view: centipawns, or mate in that many moves (negative: gets mated). */
export type Score = { cp: number } | { mate: number };
/** One MultiPV line of a search: its score from the side to move, and its moves in UCI. */
export interface PvLine { score: Score; pv: string[] }
export interface SearchOptions { moves?: string[]; multipv?: number }
/** How the game got to a position, for the draws by repetition a FEN cannot show: the FEN after the last capture or pawn
    move, and the moves since (SAN). Given only when a position has stood on the board twice since then. */
export interface History { fen: string; sans: string[] }

/** One two-sided SF 15 term split by whose pieces score it (see sf15Terms). */
export interface SideSplit { yours: number; theirs: number }
/** sf15Terms(): term -> pawns, and the two-sided terms by side. */
export interface Sf15Terms { terms: Record<string, number>; sides: Record<string, SideSplit> }

/** A pin against one side: the pinner, the pinned piece and what stands behind it (squares). */
export interface Pin { pinner: Square; pinned: Square; behind: Square }
/** A quiet pawn move later in a line (see pawnPushes). */
export interface PawnPush { move: string; text: string; point: boolean }
/** One ply linePlies() reads back: '12.' or '12...', the SAN, and its index in the text. */
export interface LinePly { no: string; san: string; at: number }

export type Side = 'White' | 'Black';
/** The callback ask() streams to: the reply's text so far. */
export type OnText = (text: string) => void;
/** One LLM call: `system`, then `facts` as the user message (JSON). Returns the reply's text. */
export type Llm = (system: string, facts: object, model: string, onText?: OnText, tool?: LlmTool) => Promise<string>;
/** A tool the model may call before it replies: `run` answers one call. After `maxRounds` replies with calls the model has to write. */
export interface LlmTool {
  name: string;
  description: string;
  input_schema: object;
  maxRounds: number;
  run: (input: unknown) => Promise<string>;
  /** Set once a call was refused for good (the fair-play check): it ends the whole request. */
  refused?: Error;
}

/** The threat the opponent would play if the side to move passed. */
export interface ThreatFacts { move: string; eval_if_you_could_pass_and_opp_played_it: string }
/** What is already on the board before the move (see positionBefore). */
export interface PositionBefore {
  you_are_in_check_from: string[] | null;
  your_pieces_in_danger: string[] | null;
  opponent_pieces_you_can_win: string[] | null;
  your_pinned_pieces: string[] | null;
  opponent_pinned_pieces: string[] | null;
}
/** One move with its score, as the about-equal sheet holds it. */
export interface ScoredMove { move: string; latest_sf_eval: string; cp: number }
/** One move's line on the full sheet. */
export interface SheetLine extends ScoredMove {
  line_with_evals: string;
  explained_at_position_after: string;
  explained_fen: string | null;
  notes_at_that_position: string[] | null;
  sf15_terms: Record<string, number>;
  if_opp_plays_the_threat_at_once?: string;
}
/** The capture or check the better move sets up (see prepares). */
export interface Prepares {
  move: string;
  eval_if_played_at_once: string;
  line_if_played_at_once: string;
  follow_up_fails: string | null;
  better_move_guards: SquareName | null;
}
/** One engine line in plain move notation, with its eval from the player's side and what that means in words (see standing). */
export interface TopLine { line: string; eval: string; standing: string }
/** The engine's best lines, for the writer (see topLines): the position's, and the opponent's replies to the compared move. */
export interface TopLines { best_lines: TopLine[]; compared_move?: string; replies_to_compared_move?: TopLine[]; trades?: TradeFacts | null }
/** Which pieces come off in the lines (see tradeFacts). */
export interface TradeFacts { in_played_line: string | null; in_better_line: string | null; other_trades: (TopLine & { trade: string })[] | null }
/** The sheet when the two moves are about equal: only their scores. */
export interface AboutEqualSheet {
  /** type only: keeps a full sheet from passing for a short one, so aboutEqual() can narrow */
  eval_before_any_move?: never;
  fen: string;
  side_to_move: Side;
  played: ScoredMove;
  alternative: ScoredMove;
  latest_sf_gap: number;
}
/** The full fact sheet for a played move against its better alternative. */
export interface FullFactSheet {
  fen: string;
  side_to_move: Side;
  eval_before_any_move: string;
  position_before_move: PositionBefore;
  imbalances: Imbalances;
  opponent_threat: ThreatFacts | null;
  material_before_any_move: number;
  values_are_from: string;
  settled_within_two_moves: 'mate' | 'material' | null;
  played_move_does: string[] | null;
  played: SheetLine;
  alternative: SheetLine;
  latest_sf_gap: number;
  prepares: Prepares | null;
  pawn_plan_only_in_better_line: string[] | null;
  after_each_line: LeafDiff | null;
  sf15_term_diff_alternative_minus_played: Record<string, number>;
  sf15_term_diff_by_side: Record<string, SideSplit> | null;
  sf15_total_gap: number | null;
  /** For the writer only; a sheet saved before 1.1 has none. */
  top?: TopLines;
}
/** What factSheet() returns. */
export type FactSheet = FullFactSheet | AboutEqualSheet;

export type PlanKind = 'tactical' | 'positional';
/** The engine's best move and its line on the plan sheet. */
export interface PlanLine {
  move: string;
  latest_sf_eval: string;
  line_with_evals: string;
  explained_at_position_after: string;
  explained_fen: string | null;
  notes_at_that_position: string[] | null;
  sf15_terms: Record<string, number>;
}
/** The engine's second move when it is about as good as the best. */
export interface AlsoGood { move: string; latest_sf_eval: string; line_with_evals: string }
/** The player's own move on a plan sheet: its score and the best move's (centipawns), and what the player would do next if the
    opponent passed, the move's own idea; null when it gives check or ends the game. */
export interface ChosenMove { move: string; cp: number; best_move: string; best_eval: string; best_cp: number; next_if_opponent_passes: string | null }
/** What planFacts() returns. With `chosen`, `best` is that move and its line, not the engine's first choice: that one is
    `also_good`, or null when it is the same move. */
export interface PlanFacts {
  fen: string;
  side_to_move: Side;
  plan_kind: PlanKind;
  chosen?: ChosenMove;
  position_before_move: PositionBefore;
  imbalances: Imbalances;
  opponent_threat: ThreatFacts | null;
  material_before_any_move: number;
  values_are_from: string;
  best: PlanLine;
  also_good: AlsoGood | null;
  pawn_pushes_in_line: string[] | null;
  /** For the writer only; a sheet saved before 1.1 has none. */
  top?: TopLines;
}

export const NODES = 2_000_000;
const THREADS = 1; // one search thread: a node-limited search then gives the same lines every run
export const EQUAL_GAP = 0.3; // pawns; below this both moves are called equal and the LLM is skipped
const ALSO_GAP = 0.1; // pawns; a plan names the engine's second move as "about as good" below this
export const DECLINED = '(the model declined to answer)';
const LEAF_PLIES = 6; // SF 15 terms are measured within this many plies of each line
// centipawns the opponent must gain with a free move before the position's threat is reported. A free move is worth
// a tempo (up to ~0.5) anyway; above that it is a plan, such as a g4-g5 pawn storm.
const QUIET_THREAT = 50;
export const TOP_NODES = 1_000_000, TOP_LINES = 3;
const TOP_PLIES = 8; // the writer's extra lines (see topLines)

// SF 15 game phase (src/material.cpp): non-pawn material between these limits maps to 0..128
const MIDGAME_LIMIT = 15258, ENDGAME_LIMIT = 3915;
const NPM: Partial<Record<Role, number>> = { knight: 781, bishop: 825, rook: 1276, queen: 2538 };
// The bundled build is SF 15; 15.1 changed the pawn normalisation, so 15's terms are 361/208 times larger.
const SF15_SCALE = 361 / 208;
const VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 100 };

// ---- engines ----

/** Talks UCI to one Stockfish. `send(line)` writes a command; feed every output line to the returned `onLine`.
    Commands run one at a time, in call order. A dead engine never answers again: tell it with `fail(error)`, and the
    request it is on and every later one reject with that error instead of waiting for ever. When `signal` aborts
    while its commands are with the engine (or before), `stop` follows them, so a search ends at once with its bestmove. */
export function uciEngine(send: (line: string) => void): Engine {
  let waiting: ((l: string) => void) | null = null, reject: ((error: Error) => void) | null = null, dead: Error | null = null,
    queue: Promise<void | string[]> = Promise.resolve();
  const until: Until = (cmds, done, signal) => (queue = queue.then<string[]>(() => new Promise((resolve, no) => {
    if (dead) return no(dead);
    const lines: string[] = [], stop = () => send('stop');
    waiting = l => {
      lines.push(l);
      if (done(l)) { waiting = reject = null; signal?.removeEventListener('abort', stop); resolve(lines); }
    };
    reject = no;
    cmds.forEach(send);
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
  })));
  const fail = (error: Error) => {
    dead = error;
    waiting = null;
    reject?.(error);
    queue.catch(() => {}); // requests still in the queue reject after this one; nobody may be waiting for the last
  };
  return { onLine: l => waiting?.(l), until, fail };
}

/** Starts the engines with `start(path)` (path relative to `extension/`), which returns a uciEngine: two copies of the
    latest Stockfish (one per candidate line, so the two lines are searched at the same time) and SF 15 for its terms.
    The WASM builds drop input that arrives before they have loaded, so nothing else is sent until uciok. */
export async function startEngines(start: (path: string) => Engine): Promise<Engines<Engine>> {
  const setup = async (e: Engine, options: [string, string | number | boolean][]) => {
    await e.until(['uci'], l => l === 'uciok');
    await e.until([...options.map(([k, v]) => `setoption name ${k} value ${v}`), 'isready'], l => l === 'readyok');
    return e;
  };
  const latest = () => setup(start('vendor/stockfish/stockfish-19-lite.js'), [['Threads', THREADS], ['Hash', 256]]);
  const [sf, sf2, sf15] = await Promise.all([latest(), latest(), setup(start('vendor/stockfish/sf15/stockfish.js'), [['Use NNUE', false]])]);
  return { sf, sf2, sf15 };
}

/** Searches `pos` for `nodes`; returns [{score, pv}] per MultiPV line. `score` is {cp} or {mate}, from the
    side to move; `pv` is a list of UCI moves. A position with a trail is sent with its moves: from a FEN alone the
    engine cannot see that a move repeats the game's positions, and calls a drawn move winning. */
export async function search(sf: UciLink, pos: Position, nodes: number, { moves, multipv = 1 }: SearchOptions = {}): Promise<PvLine[]> {
  const t = trails.get(pos);
  const lines = await sf.until([
    `setoption name MultiPV value ${multipv}`,
    `position fen ${t?.moves.length ? `${t.fen} moves ${t.moves.join(' ')}` : fenOf(pos)}`,
    `go nodes ${nodes}${moves ? ' searchmoves ' + moves.join(' ') : ''}`,
  ], l => l.startsWith('bestmove'));
  const infos = pickInfos(lines).map(l => {
    const m = l.match(INFO)!; // pickInfos kept only lines that match
    const score: Score = m[1] === 'cp' ? { cp: Number(m[2]) } : { mate: Number(m[2]) };
    const pv = m[4].trim().split(' ');
    return { score, pv: t && level(score) ? toRepetition(pos, pv) : pv };
  });
  return infos.length ? infos : [{ score: { cp: 0 }, pv: [] }]; // no legal moves
}

const INFO = /^info .* score (cp|mate) (-?\d+)( lowerbound| upperbound)?.*? pv (.*)$/;

/** The info lines search() reads, one per MultiPV line: the last exact one, else the last bound. A bound comes from
    an unfinished iteration (score not exact, pv cut short), so an exact line always wins over it.
    Those lines can name one move twice: when the search stops inside an iteration in which two moves have just swapped
    places, line 1 is exact at the new depth and line 2 falls back to the depth before, where it held line 1's move.
    Then every line comes from the last iteration that finished instead: the last lines printed together (multipv 1
    starts them), all exact and at one depth. */
export function pickInfos(lines: string[]): string[] {
  const keep: string[] = [], printed: string[][] = [];
  for (const l of lines) {
    const m = l.match(INFO);
    if (!m) continue;
    const k = Number(l.match(/ multipv (\d+)/)?.[1] ?? 1) - 1;
    if (!m[3] || !keep[k] || keep[k].match(INFO)![3]) keep[k] = l;
    if (k === 0) printed.push([]);
    printed.at(-1)?.push(l);
  }
  const moves = keep.map(l => l.match(INFO)![4].trim().split(' ')[0]);
  if (new Set(moves).size === moves.length) return keep;
  const depth = (l: string) => l.match(/ depth (\d+)/)?.[1];
  return printed.findLast(p => p.length === keep.length && p.every(l => !l.match(INFO)![3] && depth(l) === depth(p[0]))) ?? keep;
}

// ---- board helpers ----

/** The board for `fen`. Throws on a board chessops rejects, and on one Stockfish 19 refuses (it then never answers
    again): more than 32 pieces, or a side with more pawns and promoted pieces than its 8 pawns could have made. */
export const position = (fen: string): Chess => {
  const pos = Chess.fromSetup(parseFen(fen).unwrap()).unwrap(), b = pos.board;
  const made = (c: Color) => b.pawn.intersect(b[c]).size() + Math.max(0, b.queen.intersect(b[c]).size() - 1)
    + (['rook', 'bishop', 'knight'] as const).reduce((n, r) => n + Math.max(0, b[r].intersect(b[c]).size() - 2), 0);
  if (b.occupied.size() > 32 || made('white') > 8 || made('black') > 8) throw new Error('too many pieces for the engine');
  return pos;
};
const fenOf = (pos: Position) => makeFen(pos.toSetup());
/** For a position reached from a History: its FEN, the moves since (UCI, as engines write them) and each position on
    the way, itself last, as a repetition compares them (no move counters). */
const trails = new WeakMap<Position, { fen: string; moves: string[]; stood: string[] }>();
const placement = (pos: Position) => fenOf(pos).split(' ').slice(0, 4).join(' ');
/** `pos` after `uci`. Its trail goes on with it, up to a capture or a pawn move: nothing before one can come back. */
export const play = (pos: Position, uci: string): Position => {
  const p = pos.clone(), t = trails.get(pos);
  p.play(parseUci(uci)!);
  if (t && p.halfmoves) trails.set(p, { fen: t.fen, moves: [...t.moves, uci], stood: [...t.stood, placement(p)] });
  return p;
};
/** `pos` stands on the board for the third time or more, in the game and the line together: a draw. */
const thirdTime = (pos: Position) => { const s = trails.get(pos)?.stood ?? []; return s.filter(x => x === s.at(-1)).length >= 3; };
/** Stockfish ends a drawn line one move early when the next move can bring a position for the third time: that move,
    the reason for the draw, is added to `pv`. */
function toRepetition(pos: Position, pv: string[]): string[] {
  const end = pv.reduce(play, pos);
  const last = !thirdTime(end) && [...end.allDests()].flatMap(([from, tos]) => [...tos].map(to => makeUci({ from, to }))).find(m => thirdTime(play(end, m)));
  return last ? [...pv, last] : pv;
}
/** The board for `fen` (see position), with the trail of `history` when that leads there; one that does not is left out. */
export function positionAfter(fen: string, history?: History | null): Position {
  const pos = position(fen);
  if (!history) return pos;
  try {
    const start = position(history.fen);
    trails.set(start, { fen: history.fen, moves: [], stood: [placement(start)] });
    const end = sanToUci(history.fen, history.sans).reduce(play, start as Position);
    return fenOf(end) === fenOf(pos) ? end : pos;
  } catch {
    return pos;
  }
}
export const san = (pos: Position, uci: string) => makeSan(pos, parseUci(uci)!);
/** A UCI move an engine wrote, or one from its line: standard chess, so always a board move, never a drop. */
const normalMove = (uci: string) => parseUci(uci) as NormalMove;
export const moveNo = (pos: Position) => `${pos.fullmoves}${pos.turn === 'white' ? '.' : '...'}`; // '12.' for White, '12...' for Black

/** SAN or UCI -> UCI as engines write it: castling is the king's two-square move (chessops plays it as king takes rook). */
function parseMove(pos: Position, text: string): string {
  const mv = parseSan(pos, text) ?? parseUci(text);
  if (!mv || !pos.isLegal(mv)) throw new Error(`${text} is not a legal move here`);
  const side = castlingSide(pos, mv);
  return makeUci(side && 'from' in mv ? { from: mv.from, to: kingCastlesTo(pos.turn, side) } : mv);
}

/** SAN moves played one after another from `fen` -> the same moves in UCI, as engines write them. */
export function sanToUci(fen: string, sans: string[]): string[] {
  let pos = position(fen);
  return sans.map(s => {
    const uci = parseMove(pos, s);
    pos = play(pos, uci);
    return uci;
  });
}

const isEnPassant = (pos: Position, mv: NormalMove) => pos.board.getRole(mv.from) === 'pawn' && mv.to === pos.epSquare;
const forcing = (sanText: string) => /[x+#]/.test(sanText); // a capture or a check, from the SAN
const isCapture = (pos: Position, mv: NormalMove) => pos.board.getColor(mv.to) === opposite(pos.turn) || isEnPassant(pos, mv);
const attackers = (pos: Position, color: Color, sq: Square) => pos.kingAttackers(sq, color, pos.board.occupied);
const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const round2 = (x: number) => Math.round(x * 100) / 100;

function scoreStr(s: Score): string {
  if ('mate' in s) return s.mate > 0 ? `mates in ${s.mate}` : `gets mated in ${-s.mate}`;
  return `${s.cp >= 0 ? '+' : ''}${(s.cp / 100).toFixed(2)}`;
}
const flip = (s: Score): Score => ('mate' in s ? { mate: -s.mate } : { cp: -s.cp });
const pov = (s: Score, pos: Position, color: Color) => (pos.turn === color ? s : flip(s)); // `s` is from pos's side to move
const level = (s: Score) => 'cp' in s && Math.abs(s.cp) <= 2; // a drawn line: Stockfish scores a draw 0, give or take a point
const cpOf = (s: Score): number => ('mate' in s ? (s.mate > 0 ? 10000 - s.mate : -10000 - s.mate) : s.cp);

/** Play the first LEAF_PLIES of the engine line and stop at the last quiet position (no check, last move not
    a capture, and no recapture due: neither of the next two moves takes a piece that captured earlier in the line,
    as 17...dxc5 takes back on c5 after 16.Bxc5 Ba6 17.d4), so the static eval is not taken in the middle of an
    exchange. Kept short: the first moves of a line are the most reliable, and they are the ones the answer quotes.
    A line that draws by repetition within them has no such position: the game ends there, with nothing to compare.
    `settled` false skips the recapture test: the leaf the material-won test reads (see winsMaterial). */
export function lineToLeaf(pos: Position, pv: string[], settled = true): { leaf: Position | null; leafSans: string[] } {
  let b = pos, quiet: [Position, string[]] | null = null, calm: [Position, string[]] | null = null;
  const sans: string[] = [], took = new Set<Square>(); // where a piece that captured in the line still stands
  const due = (from: number) => {
    const t = new Set(took);
    for (const uci of pv.slice(from, from + 2)) {
      const mv = normalMove(uci);
      if (t.has(mv.to)) return true;
      t.delete(mv.from);
    }
    return false;
  };
  for (const [i, uci] of pv.slice(0, LEAF_PLIES).entries()) {
    const mv = normalMove(uci);
    const noisy = isCapture(b, mv) || mv.promotion;
    sans.push(`${b.turn === 'white' || !sans.length ? moveNo(b) : ''}${san(b, uci)}`); // 25...Ng8 26.Qxg7+ Ke8
    took.delete(mv.from);
    if (isCapture(b, mv)) took.add(mv.to);
    b = play(b, uci);
    if (thirdTime(b)) return { leaf: null, leafSans: [] };
    if (!b.isCheck()) {
      calm = [b, [...sans]]; // fallback when the whole line is noisy
      if (!noisy && !(settled && due(i + 1))) quiet = calm;
    }
  }
  const [leaf, leafSans] = quiet ?? calm ?? [null, []];
  return { leaf, leafSans };
}

const npmOf = (pos: Position) => { let npm = 0; for (const [, p] of pos.board) npm += NPM[p.role] ?? 0; return npm; };

function phase(pos: Position): number {
  const npm = Math.max(ENDGAME_LIMIT, Math.min(npmOf(pos), MIDGAME_LIMIT));
  return Math.floor((npm - ENDGAME_LIMIT) * 128 / (MIDGAME_LIMIT - ENDGAME_LIMIT));
}

// SF 15's lazy evaluation (src/evaluate.cpp): once Material + Imbalance + Pawns pass LAZY1 + npm/32, it skips every term
// below; once those and the piece terms pass LAZY2 + npm/32, Threats and Space. Its table shows a skipped term as 0.
const LAZY1 = 3631, LAZY2 = 2084, PAWN_EG = 208; // internal units; the table prints them divided by PAWN_EG
const PIECE_TERMS = ['Knights', 'Bishops', 'Rooks', 'Queens', 'Mobility', 'King safety', 'Passed'], LATE_TERMS = ['Threats', 'Space'];

/** Run SF 15 `eval` and return {terms: {term: value in pawns}, sides: {term: {yours, theirs}}} from `color`'s side, MG/EG
    blended by phase. sides holds the two-sided terms split by whose pieces score them: yours + theirs = the term, and
    theirs > 0 means their side scores less (their king is less safe), not that yours scores more. A term SF 15 did not
    compute is left out, not read as 0: all of them in its specialized endgames (KQK, KPK, KBNK..., where an endgame
    function gives the score and the whole table is 0), and those its lazy evaluation skipped. */
export async function sf15Terms(sf15: UciLink, pos: Position, color: Color): Promise<Sf15Terms> {
  const lines = await sf15.until([`position fen ${fenOf(pos)}`, 'eval'], l => l.startsWith('Final evaluation'));
  const ph = phase(pos), sign = color === 'white' ? 1 : -1, terms: Sf15Terms['terms'] = {}, sides: Sf15Terms['sides'] = {};
  const blend = (mg: string, eg: string) => (Number(mg) * ph + Number(eg) * (128 - ph)) / 128 / SF15_SCALE;
  const rows: Record<string, number[]> = {}; // term -> its numbers as printed: [White MG, EG, Black MG, EG,] Total MG, EG
  for (const l of lines) {
    const m = l.match(/^\|\s*([A-Za-z ]+?)\s*\|\s*(\S+)\s+(\S+)\s*\|\s*(\S+)\s+(\S+)\s*\|\s*(-?\d+\.\d+)\s+(-?\d+\.\d+)\s*\|$/);
    if (!m) continue;
    rows[m[1]] = m.slice(2, 8).filter(x => x !== '----').map(Number);
    terms[m[1]] = round2(sign * blend(m[6], m[7]));
    if (m[2] === '----') continue; // one-sided: Material, Imbalance, Winnable, Total
    const [w, b] = [blend(m[2], m[3]), blend(m[4], m[5])];
    sides[m[1]] = color === 'white' ? { yours: round2(w), theirs: round2(-b) } : { yours: round2(b), theirs: round2(-w) };
  }
  const zero = (names: string[]) => names.every(n => rows[n]?.every(x => x === 0));
  if (zero(Object.keys(rows))) return { terms: {}, sides: {} };
  const sum = (names: string[]) => names.reduce((s, n) => s + (rows[n]?.at(-2) ?? 0) + (rows[n]?.at(-1) ?? 0), 0) * PAWN_EG;
  const s1 = Math.abs(sum(['Material', 'Imbalance', 'Pawns'])), s2 = Math.abs(sum(['Material', 'Imbalance', 'Pawns', ...PIECE_TERMS]));
  const slack = npmOf(pos) / 32;
  const skipped = s1 > LAZY1 + slack && zero([...PIECE_TERMS, ...LATE_TERMS]) ? [...PIECE_TERMS, ...LATE_TERMS]
    : s2 > LAZY2 + slack && zero(LATE_TERMS) ? LATE_TERMS : [];
  for (const n of skipped) { delete terms[n]; delete sides[n]; }
  return { terms, sides };
}

/** Material balance in pawns (1/3/3/5/9) from `color`'s side. */
export function material(pos: Position, color: Color): number {
  let total = 0;
  for (const [, p] of pos.board) if (p.role !== 'king') total += VALUE[p.role] * (p.color === color ? 1 : -1);
  return total;
}

/** What settles the comparison within the first two moves of each line, or null: "mate" when one of them ends in mate
    there, "material" when the better move is at least 1.5 pawns better and its line at least 2 pawns of material ahead
    there, one or two plies later (a piece taken straight back does not count) and after five moves. Material given up on
    the way to a mate within those five moves is "mate". The answer then starts with that, not with the position.
    ponytail: fixed plies, so an exchange that is under way at ply 4 or 10 can hide a lost piece. */
export function settledAtOnce(pos: Position, played: PvLine, better: PvLine): 'mate' | 'material' | null {
  const at = (l: PvLine, plies: number) => l.pv.slice(0, plies).reduce(play, pos);
  if ([played, better].some(l => at(l, 4).isCheckmate())) return 'mate';
  const ahead = (plies: number) => material(at(better, plies), pos.turn) - material(at(played, plies), pos.turn);
  if (cpOf(better.score) - cpOf(played.score) < 150 || ahead(4) < 2 || Math.max(ahead(5), ahead(6)) < 2 || ahead(10) < 2) return null;
  return [played, better].some(l => 'mate' in l.score && Math.abs(l.score.mate) <= 5) ? 'mate' : 'material';
}

/** Enemy pieces newly attacked by the piece that just moved to `sq`, if worth more than it
    or attacked more times than defended. `whose` ("your"/"opp's") names whose pieces they are.
    ponytail: direct attacks only; discovered attacks are not labelled. */
function threats(pos: Position, sq: Square, attackedBefore: SquareSet | Set<Square>, whose: Owner): string[] {
  const mover = pos.board.get(sq)!, out: string[] = [];
  for (const t of attacks(mover, sq, pos.board.occupied).intersect(pos.board[opposite(mover.color)])) {
    const victim = pos.board.get(t)!;
    if (victim.role === 'king' || attackedBefore.has(t)) continue;
    const a = attackers(pos, mover.color, t).size(), d = attackers(pos, victim.color, t).size();
    if (VALUE[victim.role] > VALUE[mover.role] || a > d) {
      const note = a > 1 ? `, attacked ${a}x defended ${d}x` : '';
      out.push(`attacks ${whose} ${victim.role} on ${makeSquare(t)}${note}`);
    }
  }
  return out;
}

/** Pins against `color`: an enemy bishop, rook or queen attacks a `color` piece, and behind it stands the king,
    or a more valuable piece the pinner could win (worth more than the pinner, or undefended, and the pinner may take
    it: a pinner pinned to its own king off that line wins nothing).
    Returns [{pinner, pinned, behind}] (squares).
    ponytail: skewers (the more valuable piece in front) are not reported. */
export function pins(pos: Position, color: Color): Pin[] {
  const out: Pin[] = [], b = pos.board, occ = b.occupied;
  for (const pinner of b[opposite(color)].intersect(b.bishop.union(b.rook).union(b.queen))) {
    const slider = b.get(pinner)!, seen = attacks(slider, pinner, occ);
    for (const pinned of seen.intersect(b[color]).diff(b.king)) {
      if (attacks(b.get(pinned)!, pinned, occ).has(pinner)) continue; // it can just take the pinner
      // removing the pinned piece only extends the line through it: whatever is newly attacked stands behind it
      const behind = attacks(slider, pinner, occ.without(pinned)).diff(seen).intersect(b[color]).first();
      if (behind === undefined) continue;
      const v = VALUE[b.getRole(behind)!];
      if (v > VALUE[b.getRole(pinned)!] && (v > VALUE[slider.role] || attackers(pos, color, behind).isEmpty())
        && (b.getRole(behind) === 'king' || takers(pos, opposite(color), behind, occ.without(pinned)).includes(pinner)))
        out.push({ pinner, pinned, behind });
    }
  }
  return out;
}

const pinText = (pos: Position, { pinned, behind }: Pin) =>
  `${pos.board.getRole(pinned)} on ${makeSquare(pinned)} to ${pos.board.getRole(behind)} on ${makeSquare(behind)}`;

/** Your quiet pawn moves later in the line (after its first move): [{ move: 'f3', text: '4.f3 (to the square 1.Nd2 left)',
    point }]. `point` marks a push within the first `maxPlies` that does something: it goes to the square the first move
    left, attacks a piece (as the line labels count it) or frees or shuts in a bishop. Flank pushes that only gain space do not. */
export function pawnPushes(pos: Position, pv: string[], you: Color, maxPlies = 10): PawnPush[] {
  const first = pv[0] ? normalMove(pv[0]) : undefined, firstSan = pv[0] && `${moveNo(pos)}${san(pos, pv[0])}`, out: PawnPush[] = [];
  let b = pos;
  for (const [i, uci] of pv.entries()) {
    const mv = normalMove(uci), next = play(b, uci);
    if (i > 0 && b.turn === you && b.board.getRole(mv.from) === 'pawn' && !isCapture(b, mv) && !mv.promotion) {
      const step = b.turn === 'white' ? 8 : -8;
      const room = first!.from !== mv.from && [mv.from + step, mv.to].includes(first!.from) && b.board.getRole(first!.from) === undefined;
      const point = i < maxPlies && (room || threats(next, mv.to, new Set(), "opp's").length > 0
        || bishopReach(b, next, uci).length > 0);
      out.push({ move: san(b, uci), text: `${moveNo(b)}${san(b, uci)}${room ? ` (to the square ${firstSan} left)` : ''}`, point });
    }
    b = next;
  }
  return out;
}

/** The pushes with a point in line `a` that line `b` never plays, as text, or null. `bFirst` is line `b`'s first move
    (SAN), which pawnPushes leaves out: a push it makes is one line `b` plays too. */
function onlyIn(a: PawnPush[], b: PawnPush[], bFirst: string): string[] | null {
  return orNull(a.filter(p => p.point && p.move !== bFirst && !b.some(q => q.move === p.move)).map(p => p.text));
}

/** Bishops (other than the mover) whose reach changes by 3+ squares when move `uci` from `b` to `next` moves or takes a
    pawn and so opens or closes diagonals: [{square, color, change}]. */
function bishopReach(b: Position, next: Position, uci: string): { square: Square; color: Color; change: number }[] {
  const mv = normalMove(uci), out: { square: Square; color: Color; change: number }[] = [];
  if (b.board.getRole(mv.from) !== 'pawn' && b.board.getRole(mv.to) !== 'pawn' && !isEnPassant(b, mv)) return out;
  const reach = (pos: Position, sq: Square) => attacks(pos.board.get(sq)!, sq, pos.board.occupied).diff(pos.board[pos.board.getColor(sq)!]).size();
  for (const sq of b.board.bishop.intersect(next.board.bishop).without(mv.from)) {
    if (b.board.getColor(sq) !== next.board.getColor(sq)) continue;
    const change = reach(next, sq) - reach(b, sq);
    if (Math.abs(change) >= 3) out.push({ square: sq, color: b.board.getColor(sq)!, change });
  }
  return out;
}

/** Positional labels for move `uci` from `b` to `next`; `you` is the side the explanation is for. */
export function moveLabels(b: Position, next: Position, uci: string, you: Color): string[] {
  const mv = normalMove(uci), role = b.board.getRole(mv.from), victim = b.board.getRole(mv.to);
  const labels: string[] = [];
  // SF 15's Space term only counts squares behind your own pawns, so it hardly sees a pawn pushed forward
  const rank = squareRank(mv.to) + 1;
  if (role === 'pawn' && !isCapture(b, mv) && (b.turn === 'white' ? rank >= 4 : rank <= 5)) labels.push('pawn gains space');
  if ((role === 'knight' || role === 'bishop') && isOutpost(next.board, mv.to, b.turn))
    labels.push(word({ kind: 'outpost', role, square: makeSquare(mv.to) }));
  const them = opposite(b.turn);
  if (role === 'rook' && squareFile(mv.from) !== squareFile(mv.to)) {
    const file = rookFile(next.board, mv.to, b.turn);
    if (file) labels.push(word(file, 'move'));
  }
  // the 7th only counts with enemy pawns the rook attacks there (no piece in between) or the enemy king held on its back rank
  const seventh = b.turn === 'white' ? 6 : 1;
  if (role === 'rook' && squareRank(mv.to) === seventh && squareRank(mv.from) !== seventh
    && (attacks(next.board.get(mv.to)!, mv.to, next.board.occupied).intersect(SquareSet.fromRank(seventh))
      .intersects(next.board.pawn.intersect(next.board[them]))
      || squareRank(next.board.kingOf(them)!) === (b.turn === 'white' ? 7 : 0)))
    labels.push('rook on 7th rank');
  if (role === 'rook') {
    const before = new Set(rookBehind(b.board, mv.from, b.turn).map(key));
    labels.push(...rookBehind(next.board, mv.to, b.turn).filter(f => !before.has(key(f))).map(f => word(f)));
  }
  // the mover has the opposition only once the other side is to move, so it is always new
  if (hasOpposition(next, b.turn)) labels.push(`${owner(b.turn, you)} ${word({ kind: 'opposition' })}`);
  if (hasBishopPair(b.board, them) && !hasBishopPair(next.board, them)) labels.push(`${owner(them, you)} ${word({ kind: 'bishopPair' }, 'move')}`);
  if (role === 'pawn' || victim === 'pawn' || isEnPassant(b, mv)) {
    for (const { square, color, change } of bishopReach(b, next, uci))
      labels.push(change > 0 ? `frees ${owner(color, you)} bishop on ${makeSquare(square)} (+${change} squares)`
        : `shuts in ${owner(color, you)} bishop on ${makeSquare(square)} (${change} squares)`);
    for (const color of [b.turn, them]) {
      // STRUCTURE's detectors, weaknesses first: the order the labels have always had on a move
      for (const features of [pawnWeaknesses, passedPawns, shieldHoles, outpostSquares]) {
        const before = new Set(features(b.board, color).map(key));
        // a pawn that promotes left its king's shield long before, and one that lands on a file without a shield pawn opens nothing
        const old = (f: ReturnType<typeof features>[number]) => before.has(key(f)) || (f.kind === 'shieldHole' && (!!mv.promotion || before.has(key({ kind: f.kind, file: f.file }))));
        for (const f of features(next.board, color)) if (!old(f)) labels.push(`${owner(color, you)} ${word(f)}`);
      }
      const islands = islandChange(b.board, next.board, color);
      if (islands) labels.push(`${owner(color, you)} ${word(islands)}`);
    }
  }
  return labels;
}

/** Reads a line lineWithEvals wrote back into moves: per row (the main line, then each "Why X fails:" line), the
    plies as {no: '12.' or '12...', san, at: index in `text`}. The one reader of that format: keep it next to the writer. */
export const linePlies = (text: string): LinePly[][] => {
  let start = 0;
  return text.split('\n').map(row => {
    const at = start;
    start += row.length + 1;
    return [...row.matchAll(/(\d+\.(?:\.\.)?) (?:you|opp) (\S+)/g)].map(m => ({ no: m[1], san: m[2], at: at + m.index }));
  });
};

/** '12. you Bc3 (-7.52) 12... opp Bb4 (-7.50) 13. you Bd2 (-7.68) 13... opp Qxa1 [takes rook, material -5] (-7.38) ...':
    Stockfish 19's eval after every move, from `you`'s view, for `maxPlies` plies and then on until an exchange is over.
    A skipped recapture that loses is played out on its own line below. `nested` is set for those lines, so they do not branch again. */
async function lineWithEvals(sf: UciLink, pos: Position, pv: string[], nodes: number, maxPlies = 20, you: Color = pos.turn, nested = false): Promise<string> {
  let b = pos, captured = false;
  const out: string[] = [], why: string[] = [], seenTrapped = new Set<Square>();
  for (const [i, uci] of pv.entries()) {
    if (i >= maxPlies && !captured) break; // past the limit, play on only to finish an exchange
    const mv = normalMove(uci);
    const who = b.turn === you ? 'you' : 'opp';
    let text = `${moveNo(b)} ${who} ${san(b, uci)}`;
    const labels: string[] = [];
    captured = isCapture(b, mv);
    if (captured) labels.push(`takes ${isEnPassant(b, mv) ? 'pawn' : b.board.getRole(mv.to)}`);
    const before = attacks(b.board.get(mv.from)!, mv.from, b.board.occupied);
    const pinsBefore = new Set(pins(b, opposite(b.turn)).map(p => `${p.pinner} ${p.pinned}`));
    const prev = b;
    b = play(b, uci);
    if (b.isCheck()) labels.push('check');
    const theirs = owner(b.turn, you); // the side to move now: whose pieces the move hits
    labels.push(...threats(b, mv.to, before, theirs));
    // new pins, by the moved piece or by a line it opened
    for (const p of pins(b, b.turn)) if (!pinsBefore.has(`${p.pinner} ${p.pinned}`)) labels.push(`pins ${theirs} ${pinText(b, p)}`);
    if (captured) labels.push(`material ${signed(material(b, you))}`);
    labels.push(...moveLabels(prev, b, uci, you));
    for (const sq of trapped(b)) {
      if (seenTrapped.has(sq)) continue;
      labels.push(`${theirs} ${b.board.getRole(sq)} on ${makeSquare(sq)} is trapped`);
      seenTrapped.add(sq);
    }
    let ev: string;
    if (b.isCheckmate()) ev = 'checkmate';
    else if (b.isEnd()) ev = 'draw';
    else if (thirdTime(b)) ev = 'draw by repetition';
    else {
      const { score } = (await search(sf, b, nodes))[0];
      ev = scoreStr(pov(score, b, you));
      // what the mover would play next if the other side passed: catches batteries, discovered attacks, mate threats
      const [, threat] = await opponentThreat(sf, b, nodes, score);
      if (threat && forcing(threat.move)) labels.push(`threatens ${threat.move}`); // quiet threats are mostly noise mid-line
      const next = pv[i + 1] && normalMove(pv[i + 1]);
      const failed = captured && !nested && next && next.to !== mv.to && await failedRecapture(sf, b, mv.to, score, nodes);
      if (failed) {
        const rec = `${moveNo(b)}${san(b, failed[0])}`;
        labels.push(`${owner(b.turn, you)} recapture ${rec} fails (line below)`);
        why.push(`Why ${rec} fails: ${await lineWithEvals(sf, b, failed, nodes, 7, you, true)}`);
      }
    }
    if (labels.length) text += ` [${labels.join(', ')}]`;
    out.push(`${text} (${ev})`);
    if (thirdTime(b)) break; // the game is over there
  }
  if (out.length && captured) out.push('[line ends mid-exchange: a recapture may follow, so the last material count is not final]');
  return [out.join(' '), ...why].join('\n');
}

/** The line didn't take back on `sq`: if every recapture loses at least a pawn more than the line's `score` (side to
    move's view), returns the cheapest (ties by square) with the engine's best reply line (UCI), so a defended piece is
    not called undefended. They are searched cheapest first, and the first that holds ends it. */
async function failedRecapture(sf: UciLink, b: Position, sq: Square, score: Score, nodes: number): Promise<string[] | null> {
  const value = (s: Square) => VALUE[b.board.getRole(s)!];
  let first: string[] | null = null;
  for (const from of [...b.board[b.turn]].filter(s => b.dests(s).has(sq)).sort((x, y) => value(x) - value(y))) {
    const promotes = b.board.getRole(from) === 'pawn' && (squareRank(sq) === 0 || squareRank(sq) === 7);
    const rec = makeUci({ from, to: sq, promotion: promotes ? 'queen' : undefined });
    const after = play(b, rec);
    if (after.isEnd()) return null;
    const r = (await search(sf, after, nodes))[0];
    if (cpOf(flip(r.score)) > cpOf(score) - 100) return null; // about as good: the line just preferred another move first
    first ??= [rec, ...r.pv];
  }
  return first;
}

/** `color`'s pieces that attack `sq` and may take there: one pinned to its king takes only along the pin line.
    `occ` is the occupied squares, smaller in the middle of an exchange (see exchange).
    ponytail: a king in check is not considered (its pieces may still be counted). */
function takers(pos: Position, color: Color, sq: Square, occ = pos.board.occupied): Square[] {
  const b = pos.board, king = b.kingOf(color);
  const atk = [...pos.kingAttackers(sq, color, occ).intersect(occ)];
  if (king === undefined) return atk;
  const checkers = pos.kingAttackers(king, opposite(color), occ).intersect(occ);
  return atk.filter(a => a === king
    || [...pos.kingAttackers(king, opposite(color), occ.without(a)).intersect(occ).diff(checkers)].every(pinner => ray(king, pinner).has(sq)));
}

/** What the side that does not own the piece on `sq` nets, in pawns, by taking it: the captures on `sq` are played out
    with each side taking with whichever piece nets it most, and either side stops once going on would lose (a static
    exchange evaluation that tries every taker, so a cheap recapture that opens a line is not forced where the king
    takes back safely). A king takes only a piece nothing attacks any more, a pinned piece included: the king may not
    step into its line.
    ponytail: a capture that promotes counts as a pawn, and other tactics (a check, a piece that must guard elsewhere)
    are not seen. */
function exchange(pos: Position, sq: Square): number {
  const seen = new Map<string, number | undefined>();
  // the most `side` nets by taking on `sq`, where `occ` is still on the board and the piece there is worth `onSquare`;
  // undefined when it cannot take
  const best = (side: Color, occ: SquareSet, onSquare: number): number | undefined => {
    const key = `${side} ${occ.lo} ${occ.hi} ${onSquare}`;
    if (seen.has(key)) return seen.get(key);
    let out: number | undefined;
    for (const a of takers(pos, side, sq, occ)) {
      const rest = occ.without(a);
      if (pos.board.getRole(a) === 'king' && pos.kingAttackers(sq, opposite(side), rest).intersects(rest)) continue;
      const v = onSquare - Math.max(0, best(opposite(side), rest, VALUE[pos.board.getRole(a)!]) ?? 0);
      out = out === undefined ? v : Math.max(out, v);
    }
    seen.set(key, out);
    return out;
  };
  return best(opposite(pos.board.getColor(sq)!), pos.board.occupied, VALUE[pos.board.getRole(sq)!]) ?? 0;
}

/** Taking the piece on `sq` wins material (see exchange): pinned pieces take only where they may. */
function inDanger(pos: Position, sq: Square): boolean {
  return exchange(pos, sq) > 0;
}

/** `owner`'s pieces that are in danger, with their cheapest attacker. */
function loosePieces(pos: Position, owner: Color): string[] {
  const out: string[] = [];
  for (const sq of pos.board[owner].reversed()) {
    const p = pos.board.get(sq)!;
    if (p.role === 'king' || !inDanger(pos, sq)) continue;
    const cheapest = takers(pos, opposite(owner), sq)
      .reduce((x, y) => (VALUE[pos.board.getRole(y)!] < VALUE[pos.board.getRole(x)!] ? y : x));
    out.push(`${p.role} on ${makeSquare(sq)} attacked by ${pos.board.getRole(cheapest)} on ${makeSquare(cheapest)}`);
  }
  return out;
}

/** Side-to-move pieces that are in danger and have no safe square to go to. A check does not trap a piece: its squares
    are counted as if the king were not in check (pins still hold), and once the game is over nothing is trapped.
    ponytail: only counts escapes; blocking or adding a defender is not considered. */
export function trapped(pos: Position): Square[] {
  const out: Square[] = [];
  if (pos.isEnd()) return out;
  const pieces = pos.board[pos.turn].diff(pos.board.pawn).diff(pos.board.king);
  const unchecked = { ...pos.ctx(), checkers: SquareSet.empty() };
  for (const sq of pieces) {
    if (!inDanger(pos, sq)) continue;
    const value = VALUE[pos.board.getRole(sq)!];
    let escapes = false;
    for (const to of pos.dests(sq, unchecked)) {
      const victim = pos.board.getRole(to);
      if (victim && VALUE[victim] >= value) { escapes = true; break; } // can trade itself off
      if (!inDanger(play(pos, makeUci({ from: sq, to })), to)) { escapes = true; break; }
    }
    if (!escapes) out.push(sq);
  }
  return out;
}

/** What move `uci` does for its own side at once, in words, or null: the likely reason a player picks it, which a line's
    labels leave out when it only guards, saves or stops something. Board facts only. `threat` is the opponent's threat (UCI).
    ponytail: a guard counts by itself, not whether the piece is safe now; what the move prepares is not worked out. */
export function moveDoes(pos: Position, uci: string, threat: string | null = null): string[] | null {
  const mv = normalMove(uci), us = pos.turn, them = opposite(us), next = play(pos, uci), out: string[] = [];
  if (castlingSide(pos, mv)) return ['castles'];
  const name = (p: Position, sq: Square) => `${p.board.getRole(sq)} on ${makeSquare(sq)}`;
  const hit = (sq: Square) => takers(pos, them, sq).length > 0;
  const enPassant = next.epSquare !== undefined && [...next.board.pieces(them, 'pawn')].some(from => next.isLegal({ from, to: next.epSquare! }));
  if (pos.board.getRole(mv.from) !== 'king' && !mv.promotion && !enPassant && hit(mv.from) && !inDanger(next, mv.to)
    && (inDanger(pos, mv.from) || !takers(next, them, mv.to).length))
    out.push(`${inDanger(pos, mv.from) ? 'saves' : 'moves away'} your ${name(pos, mv.from)}, which was attacked`);
  for (const sq of next.board[us].without(mv.to)) {
    const hits = takers(next, them, sq).length;
    if (next.board.getRole(sq) === 'king' || !hit(sq) || !hits) continue;
    // a new guard is the moved piece or one whose line it opened; a king retakes only once the others have met every other taker
    const before = takers(pos, us, sq), after = takers(next, us, sq), saved = inDanger(pos, sq) && !inDanger(next, sq);
    const added = after.some(a => !before.includes(a === mv.to ? mv.from : a) && (next.board.getRole(a) !== 'king' || after.length >= hits));
    if (!added || !saved && after.length <= before.length) continue;
    out.push(`${saved ? 'protects' : 'adds a guard to'} your ${name(next, sq)}, which is attacked`);
  }
  const t = threat ? normalMove(threat) : null;
  // a threat to the piece that moved is told above, and a check only puts the threat off
  if (t && t.from !== mv.to && t.to !== mv.from) {
    const move = san(passed(pos)!, threat!);
    if (!playableButForCheck(next, threat!)) out.push(`makes the threat ${move} impossible`);
    else if (!next.isCheck() && next.board.getColor(t.to) !== us && !attackers(pos, us, t.to).has(mv.from) && play(next, threat!).isLegal({ from: mv.to, to: t.to }))
      out.push(`guards ${makeSquare(t.to)}, where the opponent threatens ${move}`);
  }
  for (const sq of attacks(next.board.get(mv.to)!, mv.to, next.board.occupied).intersect(next.board[them]).diff(attacks(pos.board.get(mv.from)!, mv.from, pos.board.occupied))) {
    const d = attackers(next, them, sq).size();
    if (next.board.getRole(sq) === 'king' || !takers(next, us, sq).includes(mv.to) || d && next.board.getRole(mv.to) === 'king') continue;
    out.push(`attacks opp's ${name(next, sq)}, attacked ${attackers(next, us, sq).size()}x defended ${d}x`);
  }
  return orNull(out);
}

/** What is already on the board before you move: check, loose pieces, pins. */
export function positionBefore(pos: Position): PositionBefore {
  const checkers = [...pos.ctx().checkers].map(s => `${pos.board.getRole(s)} on ${makeSquare(s)}`);
  const pinned = (color: Color) => orNull(pins(pos, color).map(p => `${pinText(pos, p)}, by ${pos.board.getRole(p.pinner)} on ${makeSquare(p.pinner)}`));
  return {
    you_are_in_check_from: orNull(checkers),
    your_pieces_in_danger: orNull(loosePieces(pos, pos.turn)),
    opponent_pieces_you_can_win: orNull(loosePieces(pos, opposite(pos.turn))),
    your_pinned_pieces: pinned(pos.turn),
    opponent_pinned_pieces: pinned(opposite(pos.turn)),
  };
}

/** `pos` after the side to move passes (a null move); null when that is not a legal position. */
function passed(pos: Position): Chess | null {
  const setup = pos.toSetup();
  setup.turn = opposite(setup.turn);
  setup.epSquare = undefined;
  const p = Chess.fromSetup(setup);
  return p.isErr ? null : p.value;
}

/** The line `pv` from `pos` wins at least a pawn's worth of material by its quiet end. That end does not wait for a
    recapture due (see lineToLeaf): a forcing run that wins a piece past the first plies (Qe4+ Re3 Rxc5 Rxe4 Rxc1+ Kd2,
    then Rxf2+ and Bxe4) has no settled position there, and it still wins. */
const winsMaterial = (pos: Position, pv: string[]) => {
  const { leaf } = lineToLeaf(pos, pv, false);
  return !!leaf && material(leaf, pos.turn) - material(pos, pos.turn) >= 1;
};

/** The opponent's best move if you could pass (null move), when it would gain at least `min` centipawns.
    `scoreNow` is the current eval from the side to move, and `best` its best line (UCI) when known. The gain is
    measured from `scoreNow`, which holds your own tactic too, so a pass that only gives it up would make the opponent's
    defence look like a threat. Hence: with a forced mate you face no threat (the mate meets them all), and when your
    best move is a tactic (a capture or a check, or a quiet move whose line wins material: a trap, a pin that wins a
    piece, a promotion), only a capture, a check or a move that forces mate counts as a threat.
    Returns [threat UCI, facts, centipawns it gains] or [null, null].
    ponytail: a quiet threat is missed while your best move is a tactic; measuring the gain from your best quiet move's
    eval would catch it, at one more search. A capture that only rescues the piece your tactic aims at (a desperado,
    the forking piece traded off) still counts as a threat. */
export async function opponentThreat(sf: UciLink, pos: Position, nodes: number, scoreNow: Score, min = 100, best?: string[]): Promise<[string, ThreatFacts, number] | [null, null]> {
  const p = !pos.isCheck() && passed(pos);
  if (!p) return [null, null];
  // a draw by repetition is lost with any pass, whatever the opponent plays: the gain is measured as if nothing had repeated
  if (trails.has(pos) && level(scoreNow)) {
    const bare = (await search(sf, pos.clone(), nodes))[0];
    scoreNow = bare.score;
    best &&= bare.pv;
  }
  // searched even when the answer is known, so the engine's hash history and with it the later lines stay the same
  const { score, pv } = (await search(sf, p, nodes))[0];
  const threatScore = flip(score); // back to your side
  if (!pv.length || cpOf(scoreNow) - cpOf(threatScore) < min || ('mate' in scoreNow && scoreNow.mate > 0)) return [null, null];
  const mates = 'mate' in threatScore && threatScore.mate < 0;
  const tactic = !!best?.length && (forcing(san(pos, best[0])) || winsMaterial(pos, best));
  if (tactic && !forcing(san(p, pv[0])) && !mates) return [null, null];
  return [pv[0], { move: san(p, pv[0]), eval_if_you_could_pass_and_opp_played_it: scoreStr(threatScore) }, cpOf(scoreNow) - cpOf(threatScore)];
}

/** The side to move in `b` could play `uci` if it were not in check there. */
function playableButForCheck(b: Position, uci: string): boolean {
  const { from, to } = normalizeMove(b, parseUci(uci)!) as NormalMove;
  return b.dests(from, { ...b.ctx(), checkers: SquareSet.empty() }).has(to);
}

/** Your `move` stops the `threat` only by giving check: without the check the opponent could play the same move, and some
    answer to the check leaves it playable, still taking, checking or mating as it did. */
export function onlyPutOff(pos: Position, move: string, threat: string): boolean {
  const b = play(pos, move), mv = parseUci(threat)!, was = san(passed(pos)!, threat);
  if (!b.isCheck() || b.isLegal(mv) || !playableButForCheck(b, threat)) return false;
  // the piece an answer promotes to does not matter: the threat is another piece's move
  return [...b.allDests()].some(([from, tos]) => [...tos].some(to => {
    const p = passed(play(b, makeUci({ from, to, promotion: b.board.getRole(from) === 'pawn' && squareRank(to) % 7 === 0 ? 'queen' : undefined })));
    const now = p?.isLegal(mv) ? san(p, threat) : '';
    return now && [/x/, /[+#]/, /#/].every(re => !re.test(was) || re.test(now));
  }));
}

/** Your move, then the opponent plays the threat at once, then the engine's best play: does your move stop it? The
    threat is the same move only while it still takes, checks or mates as it did: one that now lands on an emptied
    square is a different move, so the note says the threat is gone instead of playing it, and the engine's best play
    after your move follows it (an illegal threat move gets the same), so the line still shows how your move meets it. */
async function answerToThreat(sf: UciLink, pos: Position, move: string, threat: string, nodes: number): Promise<string> {
  const b = play(pos, move);
  const was = san(passed(pos)!, threat), now = b.isLegal(parseUci(threat)!) && san(b, threat);
  const lost = now && ([[/x/, 'take anything'], [/[+#]/, 'give check'], [/#/, 'mate']] as const).find(([re]) => re.test(was) && !re.test(now));
  if (now && !lost) {
    const { pv } = (await search(sf, play(b, threat), nodes))[0];
    return lineWithEvals(sf, pos, [move, threat, ...pv], nodes, 6);
  }
  const note = lost ? `the threat is gone after your move: ${now} would no longer ${lost[1]}` : onlyPutOff(pos, move, threat) ? 'your check only puts the threat off: it can still come once the check is answered' : 'the threat move is no longer legal after your move';
  const { pv } = (await search(sf, b, nodes))[0];
  return `${note}. Best play: ${await lineWithEvals(sf, pos, [move, ...pv], nodes, 6)}`;
}

/** The capture or check that your move `mv` sets up (what you would play next if the opponent passed), when playing
    it right away instead is at least a pawn worse than `mv`'s eval `cp`. Returns it with that line, or null.
    That line is the engine's best play, so it may avoid the move the idea is for (Nxg6 Nxg6 h3, not Qxh6) and hide
    the problem: when your next capture or check after `mv` loses a pawn more played at once, its refutation is added. */
async function prepares(sf: UciLink, pos: Position, mv: string, played: string, cp: number, nodes: number): Promise<Prepares | null> {
  const b = play(pos, mv);
  const [tactic, facts] = await opponentThreat(sf, b, nodes, { cp: -cp });
  if (!tactic || tactic === played || !forcing(facts.move) || !pos.isLegal(parseUci(tactic)!)) return null;
  if (thirdTime(play(pos, tactic))) return null; // at once it only repeats: nothing refutes it, so `mv` does not set it up
  const { score, pv } = (await search(sf, pos, nodes, { moves: [tactic] }))[0];
  if (cpOf(score) > cp - 100) return null;
  const out: Prepares = {
    move: san(pos, tactic), eval_if_played_at_once: scoreStr(score),
    line_if_played_at_once: await lineWithEvals(sf, pos, pv, nodes, 7, pos.turn, true),
    follow_up_fails: null, better_move_guards: null,
  };
  // the problem move, the position it is played in at once, and the same with `mv` played first
  let problem = pv[1], atOnce: Position = play(pos, tactic), withMv: Position = play(passed(b)!, tactic);
  const now = pv[1] && play(atOnce, pv[1]); // the at-once line after the opponent's reply
  const ready = withMv;
  if (now && !now.isEnd() && ready.isLegal(parseUci(pv[1])!)) {
    const next = (await search(sf, play(ready, pv[1]), nodes))[0].pv[0];
    if (next && next !== pv[2] && now.isLegal(parseUci(next)!) && forcing(san(now, next))) {
      const r = (await search(sf, play(now, next), nodes))[0];
      if (r.pv.length && cpOf(flip(r.score)) <= cpOf(score) - 100) {
        out.follow_up_fails = `Why ${moveNo(now)}${san(now, next)} fails: `
          + await lineWithEvals(sf, now, [next, ...r.pv], nodes, 5, pos.turn, true);
        [problem, atOnce, withMv] = [r.pv[0], play(now, next), play(play(ready, pv[1]), next)];
      }
    }
  }
  // the piece `mv` moved covers the square the problem move lands on (Rf1 guards f2 against Qxf2+), where with `mv`
  // played first the problem move is still there to make: legal, and still taking something when it took at once (not
  // the square the piece left, nor a line it only blocks)
  const to = normalMove(mv).to, pm = problem && normalMove(problem), piece = b.board.get(to)!;
  const guard = withMv.board.get(to);
  if (pm && withMv.isLegal(pm) && (!isCapture(atOnce, pm) || isCapture(withMv, pm))
    && guard?.role === piece.role && guard.color === piece.color && attacks(piece, to, withMv.board.occupied).has(pm.to))
    out.better_move_guards = makeSquare(pm.to);
  return out;
}

/** The engine's best move other than `not` (UCI); undefined if there is none. */
async function otherBest(sf: UciLink, pos: Position, not: string | undefined, nodes: number): Promise<string | undefined> {
  const infos = await search(sf, pos, nodes, { multipv: 2 });
  return infos.map(i => i.pv[0]).find(m => m !== not);
}

/** Who stands better, in words, from the player's eval in centipawns. The writer takes the size of an edge from here:
    left to itself it misjudged it in 19 of its 30 wrong claims (GMBench, 2026-12-29). */
export function standing(cp: number): string {
  const n = Math.abs(cp), side = cp > 0 ? 'you are' : 'your opponent is';
  return n < 30 ? 'about equal' : `${side} ${n < 70 ? 'slightly better' : n < 150 ? 'clearly better' : n < 200 ? 'much better' : 'winning'}`;
}

/** The engine's best three lines in `pos` and, for a compared move (UCI), its best three replies: one search each, on
    `sf` and `sf2` at the same time, with the engines' memory cleared first, so they do not depend on what ran before. */
async function topLines({ sf, sf2 }: Pick<Engines, 'sf' | 'sf2'>, pos: Position, compared: string | null, nodes: number): Promise<TopLines> {
  const lines = async (e: UciLink, from: Position) => (await bestLines(e, from, pos.turn, nodes)).map(({ sans: _, ...line }): TopLine => line);
  const next = compared ? play(pos, compared) : null;
  const [best_lines, replies] = await Promise.all([lines(sf, pos), next && !next.isEnd() ? lines(sf2, next) : null]);
  return { best_lines, ...compared && { compared_move: san(pos, compared) }, ...replies && { replies_to_compared_move: replies } };
}

/** The engine's best `count` lines in `from`, evals from `you`'s side, each with its moves (SAN) apart too. The engine's memory is
    cleared first. */
export async function bestLines(e: UciLink, from: Position, you: Color, nodes: number, count = TOP_LINES): Promise<(TopLine & { sans: string[] })[]> {
  await e.until(['ucinewgame', 'isready'], l => l === 'readyok');
  return (await search(e, from, nodes, { multipv: count })).map(({ score, pv }) => {
    let b = from;
    const sans: string[] = [];
    const out = pv.slice(0, TOP_PLIES).map((m, i) => {
      const s = san(b, m), text = `${i === 0 || b.turn === 'white' ? moveNo(b) : ''}${s}`;
      sans.push(s);
      b = play(b, m);
      return text;
    });
    const mine = pov(score, from, you);
    return { line: out.join(' '), eval: scoreStr(mine), standing: standing(cpOf(mine)), sans };
  });
}

/** One position's eval from the side to move, in centipawns, and its best move (SAN), or 0 and '' with no legal move. */
export async function weighOn(e: UciLink, pos: Position, nodes: number): Promise<{ cp: number; best: string }> {
  const [{ score, pv }] = await search(e, pos, nodes);
  return { cp: cpOf(score), best: pv.length ? san(pos, pv[0]) : '' };
}

const TRADE_PLIES = 12, TRADE_NODES = 500_000, CLOSE = 100; // how far into the two main lines a trade counts; the search per position for one on offer; centipawns
const SHORT: Partial<Record<Role, string>> = { queen: 'Q', rook: 'R', bishop: 'B', knight: 'N' };

/** The even trades of pieces in a line, as text, from `you`'s side: "queens (31.Qxc4 Rxc4), leaving you: R R B, opp: R R B".
    Two pieces of the same worth lost one by each side are a trade, wherever they fall. `plies` counts to the last one. Null when none. */
export function tradesIn(pos: Position, pv: string[], you: Color): { text: string; plies: number } | null {
  const lost: Record<Color, { role: Role; at: string; ply: number }[]> = { white: [], black: [] }, out: string[] = [];
  let b = pos, end = pos, plies = 0;
  for (const [i, uci] of pv.entries()) {
    const mv = normalMove(uci), taken = b.board.get(mv.to), at = `${moveNo(b)}${san(b, uci)}`, by = b.turn;
    b = play(b, uci);
    if (!taken || taken.color === by || taken.role === 'pawn') continue;
    const j = lost[by].findIndex(l => VALUE[l.role] === VALUE[taken.role]);
    if (j < 0) { lost[taken.color].push({ role: taken.role, at, ply: i }); continue; }
    const [first] = lost[by].splice(j, 1);
    const [mine, theirs] = by === you ? [first.role, taken.role] : [taken.role, first.role];
    out.push(`${mine === theirs ? `${mine}s` : `your ${mine} for the opponent's ${theirs}`} (${first.at} ${first.ply === i - 1 && by === 'black' ? at.replace(/^\d+\.+/, '') : at})`);
    [end, plies] = [b, i + 1];
  }
  return out.length ? { text: `${out.join(', ')}, leaving ${piecesLeft(end, you)}`, plies } : null;
}

/** The pieces on the board, and the name of the ending they make when it has one. */
function piecesLeft(pos: Position, you: Color): string {
  const of = (c: Color) => (['queen', 'rook', 'bishop', 'knight'] as const).flatMap(r => Array(pos.board[c].intersect(pos.board[r]).size()).fill(SHORT[r]!)).join(' ');
  const [mine, theirs] = [of(you), of(opposite(you))], all = new Set(`${mine} ${theirs}`.trim().split(' '));
  if (!mine && !theirs) return 'a pawn ending';
  const kind = all.size === 1 && mine && theirs ? ({ Q: ' (a queen ending)', R: ' (a rook ending)', B: '', N: ' (a knight ending)' })[[...all][0]] ?? '' : '';
  return `you: ${mine || 'no pieces'}, opp: ${theirs || 'no pieces'}${kind}`;
}

/** Which pieces come off in the two main lines, and the trades they pass by: those in the writer's other lines, and those a
    side could start at once (now, or in reply to either move), each with who stands better after it. Null when there is no trade anywhere. */
export async function tradeFacts(sf: UciLink, pos: Position, played: string[], better: string[], top: TopLines, nodes: number): Promise<TradeFacts | null> {
  const you = pos.turn, main = [played, better].map(pv => tradesIn(pos, pv.slice(0, TRADE_PLIES), you));
  const other: (TopLine & { trade: string })[] = [], seen = new Set<string>();
  const add = (before: string[], pv: string[], eval_: string, words: string) => {
    const all = [...before, ...pv], t = tradesIn(pos, all, you);
    const what = t?.text.split(', leaving')[0];
    if (!t || !what || [...seen, ...main.map(m => m?.text ?? '')].some(x => x.includes(what))) return;
    seen.add(t.text);
    let b = pos;
    const line = all.slice(0, Math.max(t.plies, 4)).map((m, i) => { const x = `${!i || b.turn === 'white' ? moveNo(b) : ''}${san(b, m)}`; b = play(b, m); return x; }).join(' ');
    other.push({ trade: t.text, line, eval: eval_, standing: words });
  };
  // a capture of a defended piece by one of the same worth, other than the move the main line has there
  const spots = [[], [played[0]], [better[0]]].map(before => ({ before, at: before.reduce(play, pos) }));
  for (const { before, at } of spots) {
    if (at.isEnd()) continue;
    const next = before.length ? [played, better].filter(l => l[0] === before[0]).map(l => l[1]) : [played[0], better[0]];
    const back = before.length && pos.board.get(normalMove(before[0]).to) ? normalMove(before[0]).to : null; // taking back is no new offer
    const offers = [...at.allDests()].flatMap(([from, tos]) => [...tos].filter(to => {
      const a = at.board.get(from)!, v = at.board.get(to);
      return v && to !== back && v.color !== a.color && a.role !== 'pawn' && a.role !== 'king' && VALUE[a.role] === VALUE[v.role] && !attackers(at, v.color, to).isEmpty();
    }).map(to => makeUci({ from, to }))).filter(m => !next.includes(m));
    if (!offers.length) continue;
    const found = await search(sf, at, nodes, { moves: offers, multipv: Math.min(2, offers.length) });
    for (const { score, pv } of found) {
      if (!pv.length || cpOf(score) < cpOf(found[0].score) - CLOSE) continue;
      const mine = pov(score, at, you);
      if (tradesIn(at, pv.slice(0, 4), you)) add(before, pv.slice(0, 4), scoreStr(mine), standing(cpOf(mine)));
    }
  }
  const sans = (l: string) => l.replace(/\d+\.(\.\.)?/g, '').trim().split(/\s+/), fen = fenOf(pos);
  // a line much worse for the side that chooses it shows a mistake, not a trade to weigh
  const near = (ls: TopLine[]) => ls.filter(l => !/mate/.test(l.eval + ls[0].eval) && Math.abs(Number(l.eval) - Number(ls[0].eval)) * 100 <= CLOSE);
  for (const l of near(top.best_lines)) add([], sanToUci(fen, sans(l.line)), l.eval, l.standing);
  for (const l of near(top.replies_to_compared_move ?? [])) add([], sanToUci(fen, [top.compared_move!, ...sans(l.line)]), l.eval, l.standing);
  const [p, b] = main.map(m => m?.text ?? null);
  return p || b || other.length ? { in_played_line: p, in_better_line: b, other_trades: other.length ? other.slice(0, 3) : null } : null;
}

/** `pos` is the board for `fen`. `played` and `vs` are UCI moves; `vs` null means the engine's best other move, and then the higher-scored of the
    two is the sheet's alternative (see factSheet): the build never picks a worse better move itself.
    One move's line runs on `sf` and the other's on `sf2` at the same time. Each engine always gets the
    same searches in the same order, so its hash table carries the same history and the lines stay the same every run.
    When the two moves are about equal the sheet stops at their scores, the only facts their answer needs. */
async function buildFacts({ sf, sf2, sf15 }: Engines, fen: string, pos: Position, played: string | undefined, vs: string | null, nodes = NODES, compared = played): Promise<FactSheet> {
  let [[{ score: before, pv: best }], other] = await Promise.all([
    search(sf, pos, nodes),
    vs ?? otherBest(sf2, pos, played, nodes),
  ]);
  const [threat, threatFacts] = await opponentThreat(sf, pos, nodes, before, QUIET_THREAT, best);
  if (!played || !other) throw new Error('There is only one legal move here: nothing to compare.');
  // each move's own search comes first in its line, as it always has, so the about-equal check costs no extra search
  let [rp, ra] = await Promise.all(([[sf, played], [sf2, other]] satisfies [UciLink, string][]).map(([e, mv]) => search(e, pos, nodes, { moves: [mv] }).then(r => r[0])));
  // the move asked about outscores the best other move: it is the better move, and each move stays on its engine
  let ep = sf, ea = sf2;
  if (!vs && cpOf(ra.score) < cpOf(rp.score)) [played, other, rp, ra, ep, ea] = [other, played, ra, rp, ea, ep];
  const gap = round2((cpOf(ra.score) - cpOf(rp.score)) / 100);
  const side = pos.turn === 'white' ? 'White' : 'Black';
  const scored = (mv: string, { score }: { score: Score }): ScoredMove => ({ move: san(pos, mv), latest_sf_eval: scoreStr(score), cp: cpOf(score) });
  const equal: AboutEqualSheet = { fen, side_to_move: side, played: scored(played, rp), alternative: scored(other, ra), latest_sf_gap: gap };
  if (aboutEqual(equal)) return equal;
  const pushes: Record<string, PawnPush[]> = {}, sides: Record<string, Sf15Terms['sides']> = {};
  const lineNodes = Math.max(Math.floor(nodes / 10), 100_000);
  const line = async (engine: UciLink, mv: string, { score, pv }: PvLine): Promise<SheetLine> => {
    const { leaf, leafSans } = lineToLeaf(pos, pv);
    pushes[mv] = pawnPushes(pos, pv, pos.turn);
    const t: Sf15Terms = leaf ? await sf15Terms(sf15, leaf, pos.turn) : { terms: {}, sides: {} };
    sides[mv] = t.sides;
    const out: SheetLine = {
      ...scored(mv, { score }),
      line_with_evals: await lineWithEvals(engine, pos, pv, lineNodes),
      explained_at_position_after: leafSans.join(' '),
      explained_fen: leaf ? fenOf(leaf) : null,
      notes_at_that_position: leaf ? endNotes(leaf, pos.turn) : null,
      sf15_terms: t.terms,
    };
    if (threat) out.if_opp_plays_the_threat_at_once = await answerToThreat(engine, pos, mv, threat, lineNodes);
    return out;
  };
  const lines: { played?: SheetLine; alternative?: SheetLine } = {};
  // a line that ends in a repetition ends the game: it prepares nothing, and has no later pawn moves to compare
  const drawn = ({ pv }: PvLine) => thirdTime(pv.reduce(play, pos));
  let prep: Prepares | null = null;
  await Promise.all([
    line(ep, played, rp).then(l => (lines.played = l)),
    line(ea, other, ra).then(async l => {
      if (!drawn(ra)) prep = await prepares(ea, pos, other, played, l.cp, lineNodes);
      lines.alternative = l;
    }),
  ]);
  const a = lines.alternative!.sf15_terms, p = lines.played!.sf15_terms;
  const diff = Object.keys(a).filter(k => k in p && k !== 'Total').map((k): [string, number] => [k, round2(a[k] - p[k])]);
  const hasTerms = Object.keys(a).length && Object.keys(p).length;
  const top = await topLines({ sf, sf2 }, pos, compared!, Math.min(nodes, TOP_NODES));
  const trades = await tradeFacts(sf, pos, rp.pv, ra.pv, top, Math.min(nodes, TRADE_NODES));
  const leafOf = (l: SheetLine) => (l.explained_fen ? position(l.explained_fen) : null);
  return {
    fen,
    side_to_move: side,
    eval_before_any_move: scoreStr(before),
    position_before_move: positionBefore(pos),
    imbalances: imbalances(pos),
    opponent_threat: threatFacts,
    material_before_any_move: material(pos, pos.turn),
    values_are_from: "side to move's point of view, in pawns",
    settled_within_two_moves: settledAtOnce(pos, rp, ra),
    played_move_does: moveDoes(pos, played, threat),
    played: lines.played!,
    alternative: lines.alternative!,
    latest_sf_gap: gap,
    prepares: prep,
    pawn_plan_only_in_better_line: drawn(rp) ? null : onlyIn(pushes[other], pushes[played], san(pos, played)),
    after_each_line: leafDiff(leafOf(lines.alternative!), leafOf(lines.played!), pos.turn, pos),
    sf15_term_diff_alternative_minus_played: Object.fromEntries(diff.sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))),
    sf15_term_diff_by_side: bySide(diff, sides[other], sides[played]),
    sf15_total_gap: hasTerms ? round2((a.Total ?? 0) - (p.Total ?? 0)) : null,
    top: { ...top, trades },
  };
}

/** The two-sided term differences of at least 0.25, split into your side's part and theirs (see sf15Terms), so
    "their king is less safe" is not told as "your king is safer". Null when none. */
function bySide(diff: [string, number][], a: Sf15Terms['sides'], p: Sf15Terms['sides']): Record<string, SideSplit> | null {
  const out = diff.filter(([k, d]) => Math.abs(d) >= 0.25 && a?.[k] && p?.[k])
    .map(([k]) => [k, { yours: round2(a[k].yours - p[k].yours), theirs: round2(a[k].theirs - p[k].theirs) }]);
  return out.length ? Object.fromEntries(out) : null;
}

// ---- the LLM ----

/** Whose key it is, by its prefix: OpenRouter's start with sk-or-, every other key goes to Anthropic. */
export const isOpenRouter = (apiKey: string) => apiKey.startsWith('sk-or-');

/** OpenRouter's Auto picks the model and the effort of each call (the effort sent is only a hint to it). It weighs cost,
    so it is asked for its high tier and for two families. In this list a "latest" name stands for every version of its
    family, so the list needs no care when a new one comes out, but an older one may answer too. Gemini Helium was on the
    list until 2026-12-27: in the first real plans it picked the rule line, thought for 7,600 tokens or more each time,
    and once spent all of max_tokens on it, with no reply. How well Auto writes from our fact sheets was not measured. */
export const AUTO = 'openrouter/auto';
export const AUTO_ROUTER = { id: 'auto-router', cost_tier: 'high', allowed_models: ['~anthropic/claude-opus-latest', '~openai/gpt-sol-latest'] };

/** One Messages API call, to Anthropic or, with an OpenRouter key, to OpenRouter's copy of that API: `system`, the fact
    sheet as the user message. Returns the reply's text, or '' for a reply cut off at max_tokens: half an answer is
    none (see whole() in closing.ts). With `onText`, the reply is streamed and `onText(text so far)` hears each piece as
    it is written. */
export async function ask(system: string, facts: object, apiKey: string, model: string, onText?: OnText): Promise<string> {
  const router = isOpenRouter(apiKey), api = router ? 'OpenRouter' : 'Anthropic';
  const r = await fetch(router ? 'https://openrouter.ai/api/v1/messages' : 'https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      // OpenRouter does not let a browser send the anthropic-* headers
      ...router ? { authorization: `Bearer ${apiKey}` } : {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        // the key is the user's own, stored in their browser profile
        'anthropic-dangerous-direct-browser-access': 'true',
        // a safety decline is retried on a fallback model
        'anthropic-beta': 'server-side-fallback-2026-07-01',
      },
    },
    body: JSON.stringify({
      model,
      max_tokens: 16000,
      output_config: { effort: 'high' },
      ...router ? model === AUTO && { plugins: [AUTO_ROUTER] } : { fallbacks: 'default' },
      ...onText && { stream: true },
      // cached for 5 minutes: a write costs 1.25x input, a read 0.20 $/MTok (Opus 5.6, Fable 5.2), so one call in 5
      // minutes pays the write premium and two or more save. A prompt under 512 tokens is simply not cached.
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: JSON.stringify(facts, null, 1) }],
    }),
    signal: AbortSignal.timeout(120_000),
  }).catch(e => { throw new Error(`Could not reach the ${api} API (${e.message}).`); });
  // an error status is a plain JSON body, streamed or not
  const body: ApiReply = onText && r.ok ? await streamed(r.body!, onText, api) : await r.json().catch(() => ({}));
  if (r.status === 401) throw new Error(`${api} rejected the API key. Check it in the panel settings.`);
  // OpenRouter also reports a model that failed on the way as an error body with status 200
  if (!r.ok || body.error) throw new Error(`${api} API error ${r.status}: ${body.error?.message ?? r.statusText}`);
  if (body.stop_reason === 'refusal') return DECLINED;
  if (body.stop_reason === 'max_tokens') return '';
  if (!body.content) throw new Error(`Could not read the reply from the ${api} API. Try again.`);
  return body.content.filter(b => b.type === 'text').map(b => b.text).join('');
}

/** The Messages API reply ask() reads, streamed (see streamed) or not, or an error body. */
interface ApiReply { stop_reason?: string; content?: { type: string; text?: string }[]; error?: { message?: string } }

/** Reads ask()'s server-sent events into the reply as an unstreamed call returns it: {stop_reason, content}. The text
    is every text delta in order, across text blocks: a decline mid-stream adds a fallback block and the fallback model
    goes on, so the text before it stands. An error event, a stream that stops arriving (the timeout) or one cut off
    before its stop reason throws, and the connection is closed. */
async function streamed(stream: ReadableStream<Uint8Array>, onText: OnText, api: string): Promise<{ stop_reason: string; content: { type: 'text'; text: string }[] }> {
  const reader = stream.getReader(), utf8 = new TextDecoder();
  let buf = '', text = '', stop_reason: string | null = null;
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(e => { throw new Error(`The answer stopped arriving (${e.message}). Try again.`); });
      if (done) break;
      buf += utf8.decode(value, { stream: true });
      let end: number;
      while ((end = buf.indexOf('\n\n')) >= 0) { // one event per blank-line-ended block; its JSON is on the data line
        const data = buf.slice(0, end).match(/^data: (.*)$/m)?.[1];
        buf = buf.slice(end + 2);
        const e = data ? JSON.parse(data) : {};
        if (e.type === 'error' || e.error) throw new Error(`${api} API error: ${e.error?.message ?? e.error?.type}`);
        if (e.delta?.type === 'text_delta') onText(text += e.delta.text);
        stop_reason = e.delta?.stop_reason ?? stop_reason;
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  if (!stop_reason) throw new Error('The answer was cut off. Try again.');
  return { stop_reason, content: [{ type: 'text', text }] };
}

/** The `llm(system, facts, model, onText)` that request.ts's answer(), planAnswer() and tasks take: ask() with the user's key. */
export const llmWith = (apiKey: string): Llm => (system, facts, model, onText, tool) =>
  tool ? askWithTool(system, facts, apiKey, model, tool, onText) : ask(system, facts, apiKey, model, onText);

// ---- the fact sheet ----

/** The fact sheet for the compared move `move` (SAN or UCI) in `fen`, against `best` (optional; else the best other
    move). Its `alternative` is the better move: `best` as named, even where it scores lower (the caller owns that
    claim); with no `best`, the higher-scored of `move` and the engine's best other move. So its `played` is `move`,
    unless `move` is itself the better one (it is `best`, or it outscores the best other move): then `played` is the
    best other move, and the sheet says why `move` beats it. The panel,
    the CLI and so the eval all build it here, so they all see the same sheet. `history`: how the game got to `fen`, when
    a position has repeated (see History). `signal` stops the build (see abortable):
    it then rejects with an AbortError once the engines are idle, and the next build's ucinewgame leaves no trace of it. */
export async function factSheet(engines: Engines, fen: string, move: string, best: string | null = null, nodes = NODES, { signal, history }: { signal?: AbortSignal; history?: History | null } = {}): Promise<FactSheet> {
  let pos: Position;
  try { pos = positionAfter(fen, history); } catch { throw new Error('invalid position'); }
  let played: string | undefined = parseMove(pos, move);
  const vs = best ? parseMove(pos, best) : null;
  const e: Engines & { idle?: () => Promise<PromiseSettledResult<string[]>[]> } = signal ? abortable(engines, signal) : engines;
  try {
    // the hash and history tables carry over from earlier requests: clear them, so the same request gives the same lines
    await Promise.all([e.sf, e.sf2].map(x => x.until(['ucinewgame', 'isready'], l => l === 'readyok')));
    const compared = played;
    // you played lichess's move: still explain that move, against the best other move
    if (vs === played) played = await otherBest(e.sf, pos, played, nodes);
    return await buildFacts(e, fen, pos, played, vs, nodes, compared);
  } finally {
    await e.idle?.();
  }
}

/** `engines` for one build that `signal` can stop: every command (sf, sf2 and sf15 alike, so every search) first checks
    it, so once it aborts nothing more is sent; the search under way gets `stop` (see uciEngine) and its caller an
    AbortError once its bestmove is in. idle() resolves once every command sent has its answer. */
function abortable(engines: Engines, signal: AbortSignal): Engines & { idle: () => Promise<PromiseSettledResult<string[]>[]> } {
  const out = new Set<Promise<string[]>>();
  const wrap = (e: UciLink): UciLink => ({ until: async (cmds, done) => {
    signal.throwIfAborted();
    const p = e.until(cmds, done, signal);
    out.add(p);
    const lines = await p.finally(() => out.delete(p));
    signal.throwIfAborted();
    return lines;
  } });
  return { sf: wrap(engines.sf), sf2: wrap(engines.sf2), sf15: wrap(engines.sf15), idle: () => Promise.allSettled(out) };
}

/** True when the two moves are too close to explain: the engines' lines differ for reasons too small, and a story
    would only invent one. Such a sheet holds only the two moves' scores (older saved sheets hold everything). Two
    mates of different length are never too close: the gap between them is only their length (mate in 1 against 2). */
type Gapped = { latest_sf_gap: number; played: Pick<ScoredMove, 'latest_sf_eval'>; alternative: Pick<ScoredMove, 'latest_sf_eval'> };
export function aboutEqual(facts: FactSheet): facts is AboutEqualSheet;
export function aboutEqual(facts: Gapped): boolean;
export function aboutEqual({ latest_sf_gap: gap, played, alternative }: Gapped) {
  return Math.abs(gap) < EQUAL_GAP && (gap === 0 || !/mate/.test(played.latest_sf_eval + alternative.latest_sf_eval));
}

// ---- a plan for the side to move ----

/** "tactical" when the engine line `pv` mates, wins at least a pawn's worth of material (see winsMaterial), or has to
    meet a threat worth a pawn or more (`threatGain`, centipawns; a smaller one is a plan, such as a pawn push); else
    "positional". */
function planKind(pos: Position, score: Score, pv: string[], threatGain: number | undefined): PlanKind {
  return 'mate' in score || (threatGain ?? 0) >= 100 || winsMaterial(pos, pv) ? 'tactical' : 'positional';
}

/** The plan sheet for the side to move in `fen`: the engine's best move and its line with labels (on sf only; the
    lichess engine need not be on), what is on the board, the threat, and SF 15's terms where the line turns quiet.
    `history` as for factSheet. With `move` (SAN or UCI) it is the sheet for that move, whatever the engine prefers: its line,
    and what it wants next. */
export async function planFacts({ sf, sf2, sf15 }: Engines, fen: string, nodes = NODES, history?: History | null, move?: string): Promise<PlanFacts> {
  let pos: Position;
  try { pos = positionAfter(fen, history); } catch { throw new Error('invalid position'); }
  if (pos.isEnd()) throw new Error('The game is over here: there is no plan to find.');
  await Promise.all([sf, sf2].map(e => e.until(['ucinewgame', 'isready'], l => l === 'readyok')));
  // the top two moves on sf2, at the same time as the main search: both scores come from one search, so they compare
  const own = move ? parseMove(pos, move) : undefined;
  let [[{ score, pv }], two] = await Promise.all([search(sf, pos, nodes), search(sf2, pos, nodes, { multipv: 2 })]);
  const first = { score, pv };
  if (own && own !== pv[0]) [{ score, pv }] = await search(sf, pos, nodes, { moves: [own] });
  const [, threat, threatGain] = await opponentThreat(sf, pos, nodes, first.score, QUIET_THREAT, first.pv);
  const { leaf, leafSans } = lineToLeaf(pos, pv);
  const terms = leaf ? (await sf15Terms(sf15, leaf, pos.turn)).terms : {};
  // on the two evals the panel shows side by side; at 0.3 (EQUAL_GAP) it fired on 43% of book positions
  const other = two.find(i => i.pv[0] && i.pv[0] !== pv[0]);
  const close = other && !('mate' in score) && !('mate' in other.score) && Math.abs(score.cp - other.score.cp) / 100 < ALSO_GAP;
  const bestLine: PlanLine = {
    move: san(pos, pv[0]),
    latest_sf_eval: scoreStr(score),
    line_with_evals: await lineWithEvals(sf, pos, pv, Math.max(Math.floor(nodes / 10), 100_000)),
    explained_at_position_after: leafSans.join(' '),
    explained_fen: leaf ? fenOf(leaf) : null,
    notes_at_that_position: leaf ? endNotes(leaf, pos.turn) : null,
    sf15_terms: terms,
  };
  // beside the player's own move: the engine's first choice, when it is another move
  const second = own ? (own !== first.pv[0] ? first : null) : close ? other : null;
  const alsoGood = second ? {
    // ponytail: 8 plies, enough for one sentence on what the move does; longer lines invite claims
    move: san(pos, second.pv[0]),
    latest_sf_eval: scoreStr(second.score),
    line_with_evals: await lineWithEvals(sf, pos, second.pv, Math.max(Math.floor(nodes / 10), 100_000), 8),
  } : null;
  const top = await topLines({ sf, sf2 }, pos, own ?? null, Math.min(nodes, TOP_NODES));
  return {
    fen,
    side_to_move: pos.turn === 'white' ? 'White' : 'Black',
    plan_kind: planKind(pos, score, pv, threatGain),
    ...own && { chosen: await chosenMove(sf, pos, own, cpOf(score), first, nodes) },
    position_before_move: positionBefore(pos),
    imbalances: imbalances(pos),
    opponent_threat: threat,
    material_before_any_move: material(pos, pos.turn),
    values_are_from: "side to move's point of view, in pawns",
    best: bestLine,
    also_good: alsoGood,
    pawn_pushes_in_line: orNull(pawnPushes(pos, pv, pos.turn).filter(p => p.point).map(p => p.text)),
    top,
  };
}

const IDEA_PLIES = 5; // the player's next three moves: further on the line says more about the pass than about the idea
/** The player's own move for the plan sheet. Two searches can put it above the engine's first choice: then that is its score too. */
async function chosenMove(sf: UciLink, pos: Position, own: string, cp: number, first: PvLine, nodes: number): Promise<ChosenMove> {
  const after = play(pos, own), again = after.isEnd() || after.isCheck() ? null : passed(after);
  const idea = again && !again.isEnd() ? (await bestLines(sf, again, pos.turn, Math.min(nodes, TOP_NODES), 1))[0] : null;
  return { move: san(pos, own), cp, best_move: san(pos, first.pv[0]), best_eval: scoreStr(first.score), best_cp: Math.max(cp, cpOf(first.score)),
    next_if_opponent_passes: idea?.sans.slice(0, IDEA_PLIES).filter((_, i) => i % 2 === 0).join(', then ') ?? null };
}
