// The writer's questions to the engine: a tool it may call before it writes (see ask() in explain.ts), such as "what if
// Black just takes?". Each question is a few moves played from the position the player sees; the answer is the engine's
// three best lines there. Limited in number and time, since the engines run on the player's machine and they wait for it.
import { TOP_NODES, TOP_LINES, bestLines, material, moveNo, play, position, positionAfter, san, sanToUci, weighOn } from './explain.ts';
import { makeFen, opposite } from './chessops.ts';
import type { Engines, History, LlmTool } from './explain.ts';
import type { Position } from './chessops.ts';
import type { Weigh } from './doubts.ts';

/** The writer's tool, with the moves of every line it was shown (SAN, from the request's position), and the engine's word on
    one position, for the check of the lines in its text (see doubts.ts). */
export interface Questions extends LlmTool { seen: string[][]; weigh: Weigh }
/** engineQuestions()'s options. `before` runs before the engines are used, once for the questions of one reply, and throws to
    refuse: the panel's fair-play check. `onAsk` hears each question in the writer's words. */
export interface QuestionOptions { history?: History | null; before?: () => Promise<unknown>; onAsk?: (question: string) => void }

export const MAX_QUESTIONS = 8, MAX_ROUNDS = 3; // for one answer
const MAX_MS = 25_000; // engine time for one answer, about: a slow machine gets fewer questions answered
const WEIGH_NODES = 500_000, MAX_WEIGH_MS = 15_000; // the search per position weighed after the text is written, and the time for all of them
const MAX_PLIES = 16; // how deep into a line a question may go

/** The tool for one answer about `fen`. Its two engines take the questions of a reply in turn, so two run at once. */
export function engineQuestions({ sf, sf2 }: Pick<Engines, 'sf' | 'sf2'>, fen: string, { history, before = async () => {}, onAsk = () => {} }: QuestionOptions = {}): Questions {
  const start = positionAfter(fen, history), you = start.turn, seen: string[][] = [];
  let asked = 0, weighed = 0, began = 0, busy = 0; // busy: ms of waiting for answers, halved since two engines share it
  let checked: Promise<unknown> | null = null;
  const turns: Promise<any>[] = [Promise.resolve(), Promise.resolve()];
  /** The position after `text`'s moves, with the moves as shown; 'pass' lets the other side move twice. */
  const walk = (text: string) => {
    let pos: Position = start, passed = false;
    const sans: string[] = [], shown: string[] = [];
    for (const word of text.replace(/\d+\.(\.\.)?/g, ' ').split(/[\s,]+/).filter(Boolean)) {
      const no = !shown.length || pos.turn === 'white' ? moveNo(pos) : '';
      if (shown.length >= MAX_PLIES) throw new Error(`at most ${MAX_PLIES} moves`);
      if (/^pass$/i.test(word)) {
        const f = makeFen(pos.toSetup()).split(' ');
        if (pos.isCheck()) throw new Error(`nobody can pass in check (after ${shown.join(' ') || 'no moves'})`);
        [f[1], f[3], f[5]] = [f[1] === 'w' ? 'b' : 'w', '-', String(Number(f[5]) + (f[1] === 'b' ? 1 : 0))];
        pos = position(f.join(' '));
        passed = true;
        shown.push(`${no}pass`);
        continue;
      }
      const at = pos, move = word.replace(/[!?]+$/, '');
      let uci: string;
      try { [uci] = sanToUci(makeFen(at.toSetup()), [move]); } catch {
        const can = [...at.allDests()].flatMap(([from, tos]) => [...tos].map(to => san(at, sanToUciSquares(at, from, to))));
        throw new Error(`${move} is not legal ${shown.length ? `after ${shown.join(' ')}` : 'here'}. Legal moves: ${[...new Set(can)].join(' ')}`);
      }
      sans.push(san(at, uci));
      shown.push(`${no}${sans.at(-1)}`);
      pos = play(at, uci);
    }
    return { pos, sans, shown, passed };
  };
  const one = async (input: unknown, n: number): Promise<string> => {
    const { moves = '', question = '' } = (input ?? {}) as { moves?: unknown; question?: unknown };
    const { pos, sans, shown, passed } = walk(String(moves));
    if (question) onAsk(String(question));
    const out = { after: shown.join(' ') || 'the position itself', fen: makeFen(pos.toSetup()), to_move: pos.turn === you ? 'you' : 'opponent', material_balance: material(pos, you) };
    if (!passed && sans.length) seen.push(sans);
    if (pos.isEnd()) return JSON.stringify({ ...out, result: pos.isCheckmate() ? `checkmate: ${pos.turn === you ? 'you lose' : 'you win'}` : 'draw' });
    const lines = await bestLines(n % 2 ? sf2 : sf, pos, you, TOP_NODES, TOP_LINES);
    if (!passed) for (const { sans: line } of lines) seen.push([...sans, ...line]);
    return JSON.stringify({ ...out, best_lines: lines.map(({ sans: _, ...l }) => l) }, null, 1);
  };
  // the questions of one reply come at once: one check serves them all
  let gate: Promise<unknown> | null = null;
  const allowed = () => (gate ??= before().finally(() => { gate = null; }));
  const tool: Questions = {
    seen,
    async weigh(pos) {
      await (checked ??= before()); // once for the whole text
      const n = weighed++ % 2;
      // one at a time on each engine, so that none starts when the time is up
      return turns[n] = turns[n].catch(() => {}).then(() => {
        began ||= performance.now();
        if (performance.now() - began > MAX_WEIGH_MS) throw new Error('no time left');
        return weighOn(n ? sf2 : sf, pos, WEIGH_NODES);
      });
    },
    maxRounds: MAX_ROUNDS,
    name: 'ask_engine',
    description: 'Plays moves from the position the player sees, then gives the three best lines there with their evals in pawns from the player\'s view ("you"), who stands better, the FEN and the material balance.',
    input_schema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'What you want to know, in at most ten plain words, such as "What if Black just takes on c4?"' },
        moves: { type: 'string', description: 'The moves to play first, in SAN, one after another for both sides, such as "Bd3 dxc4". "pass" as a move lets that side do nothing, which shows what the other side wants. Empty for the position itself.' },
      },
      required: ['question', 'moves'],
      additionalProperties: false,
    },
    async run(input) {
      if (asked >= MAX_QUESTIONS || busy >= MAX_MS) return 'No questions left: write your answer now.';
      const n = asked++;
      try { await allowed(); } catch (e) { throw tool.refused = e as Error; }
      const began = performance.now();
      try { return await one(input, n); } catch (e) { return `Error: ${(e as Error).message}`; } finally { busy += (performance.now() - began) / 2; }
    },
  };
  return tool;
}

/** A king's or a piece's move by squares, as UCI with castling the king's two steps and a pawn's last step a queen. */
function sanToUciSquares(pos: Position, from: number, to: number): string {
  const sq = (s: number) => 'abcdefgh'[s & 7] + ((s >> 3) + 1), last = pos.board.getRole(from) === 'pawn' && (to >> 3 === 0 || to >> 3 === 7);
  const king = pos.board.getRole(from) === 'king' && pos.board.get(to)?.color === pos.turn;
  return king ? `${sq(from)}${to > from ? 'g' : 'c'}${sq(from)[1]}` : `${sq(from)}${sq(to)}${last ? 'q' : ''}`;
}
