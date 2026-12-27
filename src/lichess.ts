// The lichess board: everything the extension knows about lichess's page. It is read and written through lichess's own
// analysis controller (window.site.analysis), never the page's markup (but for one style rule, see hideMoves), and only
// where lichess allows its engine or in a study (see readPage); never with a game in progress.
//
// readPage, playLine, startPractice, hideMoves and showShapes run inside the lichess tab. chrome.scripting sends each
// one as source text, the text esbuild wrote into the bundle, so each must stand alone there: no name from this file and no helper of the
// build may appear in its body (test.ts builds the bundle and runs each one from that text).
import { NODES } from './explain.ts';
import type { History } from './explain.ts';

/** One of the same side's next turns on the line (see readPage). */
export interface AheadSpot { fen: string; path: string; next: string; history?: History | null }
/** What read() returns: the board's position (see readPage). */
export interface BoardPosition {
  fen: string;
  path: string;
  best: string | undefined;
  next: string | undefined;
  user: string | undefined;
  ahead: AheadSpot[];
  last: (AheadSpot & { best: string | undefined }) | null;
  game: string | null;
  practice: boolean;
  history?: History | null;
}
/** A chessground shape: an arrow (orig to dest) or a circle (orig only). */
export interface Shape { orig: string; dest?: string; brush: string }
/** Shapes by the position they belong to: [fen, its shapes]. */
export type BoardShapes = [fen: string, shapes: Shape[]][];
/** Runs `func` in one lichess page with `args` and resolves to its result (see lichessBoard). */
export type Run = <Args extends (string | number | boolean | string[] | BoardShapes)[], R>(func: (...args: Args) => R, args: Args) => Promise<R>;
/** What lichessBoard() returns. */
export interface LichessBoard {
  read(): Promise<BoardPosition>;
  play(fen: string, path: string, ucis: string[]): Promise<void>;
  punish(fen: string, path: string, uci: string): Promise<void>;
  hide(on: boolean): Promise<void>;
  draw(shapes: BoardShapes): Promise<void>;
  clear(): Promise<void>;
}
/** A lichessBoard with its tab's id (see the panel's activeBoard). */
export type TabBoard = LichessBoard & { tab: number };

// lichess's page, as the functions below read it
interface TreeNode { id: string; fen: string; san?: string; children?: TreeNode[]; ceval?: { nodes?: number; pvs?: { moves: string | string[] }[] } }
interface Chessground { setAutoShapes: (shapes: Shape[]) => void; chessExplainWrapped?: boolean }
interface AnalysisCtrl {
  node: TreeNode;
  nodeList?: TreeNode[]; // from the first position to `node`
  path: string;
  study?: { relay?: object; data?: { chapter?: { id: string } } };
  ongoing?: boolean | null;
  data?: { game?: { id: string } };
  isCevalAllowed?: () => boolean;
  cevalEnabled?: () => boolean;
  userJumpIfCan(path: string): void;
  playUciList(ucis: string[]): void;
  chessground?: Chessground;
  setChessground: (cg: Chessground) => void;
  setAutoShapes(): void;
  // lichess's practice mode: the player has the side at the bottom, lichess's engine the other one
  practice?: object;
  togglePractice?: (on: boolean) => void;
  flip?: () => void;
  bottomColor?: () => string;
  redraw?: () => void;
  chessExplainWrapped?: boolean;
}
declare global {
  interface Window {
    site?: { analysis?: AnalysisCtrl; sound: { move?: (...args: TreeNode[]) => void } };
    chessExplainShapes?: BoardShapes;
    chessExplainBottom?: string; // the side at the bottom before startPractice turned the board, until it is turned back
  }
}

/** In the lichess tab: the board's position, or {error}. `best` is lichess's top engine move, set only while lichess
    shows its engine's lines; `next` is the next game move. `ahead`: the same side's next two turns on the line
    (two and four plies on), each {fen, path, next} as above, those with no next move left out. `last`: the position
    before the move that led here, with that move as its `next` (null at the first position); its `best` only from a
    lichess search of at least `minNodes`: that search stopped when the move was played, maybe after a moment, and a
    named best is explained as the better move whatever it scores. `game`: the study chapter's id, or the game's (null
    on a board that is no game, which lichess calls 'synthetic'). `practice`: startPractice can run here; never in a
    study, where the moves played would be saved. `history` (here, in `ahead` and in `last`): the moves since the last
    capture or pawn move, or null when no position has stood on the board twice since then.
    ponytail: one that stood there once is left out; it only matters to the evals deep in a line that comes back to it twice.
    The rule: where lichess allows its engine, and also in a study where it does not (computer analysis turned off,
    or an interactive lesson). Never with a game in progress or in a broadcast. Fails closed when any of that cannot
    be read. */
function readPage(minNodes: number): BoardPosition | { error: string } {
  const ctrl = window.site?.analysis;
  if (!ctrl?.node) return { error: 'Open a lichess analysis board or study.' };
  const study = ctrl.study && ctrl.ongoing === false && !ctrl.study.relay;
  if (!ctrl.isCevalAllowed?.() && !study)
    return { error: 'Lichess does not allow its engine here (a game in progress, or a broadcast).' };
  const engineOn = ctrl.cevalEnabled?.();
  const best = (n: TreeNode) => {
    const moves = engineOn ? n.ceval?.pvs?.[0]?.moves : undefined;
    return typeof moves === 'string' ? moves.split(' ')[0] : moves?.[0];
  };
  const history = (line: TreeNode[]) => {
    const since = line.slice(-1 - Number(line.at(-1)!.fen.split(' ')[4])); // the FEN counts the moves since then
    const stood = since.map(n => n.fen.split(' ').slice(0, 4).join(' '));
    return new Set(stood).size < stood.length ? { fen: since[0].fen, sans: since.slice(1).map(n => n.san!) } : null;
  };
  const line = ctrl.nodeList ?? [ctrl.node], on = [...line];
  const ahead: AheadSpot[] = [];
  for (let n: TreeNode | undefined = ctrl.node, path = ctrl.path, i = 1; i <= 4 && (n = n.children?.[0]); i++) {
    path += n.id;
    on.push(n);
    if (i % 2 === 0 && n.children?.[0]) ahead.push({ fen: n.fen, path, next: n.children[0].san!, history: history(on) });
  }
  const { id, san } = ctrl.node, before = ctrl.nodeList?.at(-2);
  const game = ctrl.study ? ctrl.study.data?.chapter?.id : ctrl.data?.game?.id;
  return {
    fen: ctrl.node.fen,
    path: ctrl.path,
    best: best(ctrl.node),
    next: ctrl.node.children?.[0]?.san,
    user: document.querySelector('#user_tag')?.textContent.trim(),
    ahead,
    last: before && san ? { fen: before.fen, path: ctrl.path.slice(0, -id.length), best: (before.ceval?.nodes ?? 0) >= minNodes ? best(before) : undefined, next: san, history: history(line.slice(0, -1)) } : null,
    game: game && game !== 'synthetic' ? game : null,
    practice: !ctrl.study && !!(ctrl.isCevalAllowed?.() && ctrl.togglePractice && ctrl.flip && ctrl.bottomColor),
    history: history(line),
  };
}

/** In the lichess tab: puts the board back on the position a read returned (tree path `path`, FEN `fen`) and plays
    `ucis` from there, as a click on a move of lichess's engine line does. Lichess adds the moves all at once and sounds
    each one, so the sounds are held back and only the last one plays. With no `ucis` it only goes to the position.
    A running practice mode ends first, or lichess's engine would answer the moves, and a board startPractice turned
    turns back. Not in a study: there practice may be the chapter's own exercise.
    Returns an error message, or nothing. */
function playLine(fen: string, path: string, ucis: string[]): string | undefined {
  const ctrl = window.site?.analysis;
  if (!ctrl?.node) return 'Open a lichess analysis board or study to play the line on the board.';
  const bottom = window.chessExplainBottom;
  window.chessExplainBottom = undefined;
  if (ctrl.practice && !ctrl.study) ctrl.togglePractice?.(false);
  if (bottom && ctrl.bottomColor?.() !== bottom) ctrl.flip?.();
  if (ctrl.node.fen !== fen) ctrl.userJumpIfCan(path);
  if (ctrl.node.fen !== fen) return 'Could not go back to the explained position. Go there and try again.';
  if (!ucis.length) return ctrl.redraw?.() as undefined; // or the practice box stays on the page
  const sound = window.site!.sound, move = sound?.move;
  let last: TreeNode[] | undefined;
  if (move) sound.move = (...args) => (last = args);
  try {
    ctrl.playUciList([...ucis]);
  } finally {
    if (move) {
      sound.move = move;
      if (last) move.apply(sound, last);
    }
  }
}

/** In the lichess tab, on the position playLine just put on the board: starts lichess's practice mode for the side to
    move, with that side at the bottom. Lichess's engine plays the other side and grades each move. playLine ends it.
    Returns an error message, or nothing. */
function startPractice(): string | undefined {
  const ctrl = window.site?.analysis, failed = 'Lichess could not start its practice mode here.';
  if (!ctrl || ctrl.study || !ctrl.isCevalAllowed?.() || !ctrl.togglePractice || !ctrl.flip || !ctrl.bottomColor) return failed;
  const bottom = ctrl.bottomColor(), turn = ctrl.node.fen.split(' ')[1] === 'w' ? 'white' : 'black';
  if (bottom !== turn) {
    window.chessExplainBottom = bottom;
    ctrl.flip();
  }
  ctrl.togglePractice(true);
  if (!ctrl.practice || ctrl.bottomColor() !== turn) return failed;
}

/** In the lichess tab: hides lichess's move list while its practice mode shows, or shows it again. The list holds the
    game's own reply and, on an analysed game, the best one ("Blunder. Qxg6 was best."). */
function hideMoves(on: boolean) {
  document.getElementById('chess-explain-hide')?.remove();
  if (!on) return;
  const style = document.createElement('style');
  style.id = 'chess-explain-hide';
  style.textContent = 'main.analyse:has(.practice-box) .analyse__moves { visibility: hidden; }';
  document.head.append(style);
}

/** In the lichess tab: draws `shapes` (chessground arrows and circles) on lichess's auto-shape layer, which studies
    never save, each while the board shows its position; an empty list clears them. Lichess redraws that layer on every move
    and engine update, so its chessground's setAutoShapes is wrapped to add ours each time, and so is the chessground
    lichess swaps in when it rebuilds the board. */
function showShapes(shapes: BoardShapes) {
  const ctrl = window.site?.analysis;
  window.chessExplainShapes = shapes;
  if (!ctrl?.chessground) return;
  const wrap = (cg: Chessground | undefined) => {
    if (!cg || cg.chessExplainWrapped) return;
    const own = cg.setAutoShapes.bind(cg);
    cg.setAutoShapes = auto => {
      const board = (fen: string) => fen.split(' ')[0], now = board(ctrl.node.fen);
      own([...auto, ...(window.chessExplainShapes ?? []).filter(([fen]) => board(fen) === now).flatMap(([, ours]) => ours)]);
    };
    cg.chessExplainWrapped = true;
  };
  if (!ctrl.chessExplainWrapped) {
    const set = ctrl.setChessground;
    ctrl.setChessground = cg => { wrap(cg); set(cg); };
    ctrl.chessExplainWrapped = true;
  }
  wrap(ctrl.chessground);
  ctrl.setAutoShapes();
}

/** The lichess board behind `run(func, args)`, which runs a function in one lichess page and resolves to its result:
    inTab() in the extension, a direct call on a fake page in the tests.
    - read(): {fen, path, best, next, user, ahead, last, game, practice}; throws, with the reason worded for the user, where there is no analysis
      board or the rule (see readPage) says no. The one place that rule is decided.
    - play(fen, path, ucis): plays a line from a position a read returned, or with no moves only goes there; throws
      when the board cannot get back there.
    - punish(fen, path, uci): plays the losing move `uci` from there and hands the player the other side, in lichess's
      practice mode; play() ends it. Throws, with the board back on the position, where lichess cannot start it.
    - hide(on): lichess's move list hidden while its practice mode shows, or shown again.
    - draw(shapes) / clear(): an answer's or a plan's shapes, each shown while the board is on its position. */
export function lichessBoard(run: Run): LichessBoard {
  return {
    async read() {
      const b = await run(readPage, [NODES]);
      if (!b || 'error' in b) throw new Error(b?.error ?? 'Could not read the lichess board.');
      return b;
    },
    async play(fen, path, ucis) {
      const error = await run(playLine, [fen, path, ucis]);
      if (error) throw new Error(error);
    },
    async punish(fen, path, uci) {
      await this.play(fen, path, [uci]);
      const error = await run(startPractice, []);
      if (!error) return;
      await this.play(fen, path, []);
      throw new Error(error);
    },
    hide: on => run(hideMoves, [on]),
    draw: shapes => run(showShapes, [shapes]),
    clear: () => run(showShapes, [[]]),
  };
}

/** run() for the lichess tab `tabId`: in the page's main world, where lichess's controller lives. */
export const inTab = (tabId: number): Run => async (func, args) =>
  (await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args }))[0].result!;
