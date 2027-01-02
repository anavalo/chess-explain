// A small diagram of a pawn structure for its box in the panel: the pawns alone, on lichess's board colours, with the marks
// the same box draws on the lichess board. Everything in it is our own markup, from a FEN and squares.
import { position } from './explain.ts';
import type { BoardShapes } from './lichess.ts';

const PAWN = 'M5 1.9a1.35 1.35 0 0 1 .8 2.44c.9.5 1.02 1.5.5 2.1.95.5 1.35 1.3 1.35 2.16h-5.3c0-.86.4-1.66 1.35-2.16-.52-.6-.4-1.6.5-2.1A1.35 1.35 0 0 1 5 1.9Z'; // on a 10 by 10 square

/** The pawns of `fen` as an SVG, `shapes` over them, seen from Black's side when `black`. */
export function pawnDiagram(fen: string, shapes: BoardShapes[number][1], black: boolean): string {
  const xy = (sq: number) => (black ? [7 - (sq & 7), sq >> 3] : [sq & 7, 7 - (sq >> 3)]).map(n => n * 10);
  const at = (name: string) => xy(name.charCodeAt(0) - 97 + (Number(name[1]) - 1) * 8).map(n => n + 5);
  const { board } = position(fen);
  const pawns = [...board.pawn].map(sq => {
    const [x, y] = xy(sq), white = board.white.has(sq);
    return `<path d="${PAWN}" transform="translate(${x - 1.25} ${y - 1.4}) scale(1.25)" fill="${white ? '#fff' : '#2e2a27'}" stroke="${white ? '#2e2a27' : '#f4efe8'}" stroke-width="${white ? 0.6 : 0.35}"/>`;
  });
  const marks = shapes.map(({ orig, dest }) => {
    const [x, y] = at(orig);
    if (!dest) return '';
    const [u, v] = at(dest), d = Math.hypot(u - x, v - y), [dx, dy] = [(u - x) / d, (v - y) / d], [a, b] = [u - dx * .5, v - dy * .5];
    return `<path d="M${x + dx * 3} ${y + dy * 3}L${a - dx * 3} ${b - dy * 3}" stroke="#15781b" stroke-width="1.7"/><path d="M${a} ${b}l${-dx * 3.6 - dy * 2.4} ${-dy * 3.6 + dx * 2.4}l${dy * 4.8} ${-dx * 4.8}z" fill="#15781b"/>`;
  });
  const on = shapes.filter(s => !s.dest).map(({ orig }) => at(orig)).map(([x, y]) => `<path fill="#5f9e2f" fill-opacity=".72" d="M${x - 5} ${y - 5}h10v10h-10z"/>`);
  return `<svg class="pawns" viewBox="0 0 80 80" role="img" aria-label="The pawns of this structure"><path fill="var(--light-sq)" d="M0 0h80v80H0z"/><path fill="var(--dark-sq)" d="${
    Array.from({ length: 64 }, (_, i) => ((i & 7) + (i >> 3)) % 2 ? `M${(i & 7) * 10} ${(i >> 3) * 10}h10v10h-10z` : '').join('')}"/>${on.join('')}${pawns.join('')}<g opacity=".9">${marks.join('')}</g></svg>`;
}
