// What the engine says against the lines in a writer's text. The writer plays lines on past what it was shown, and says at their
// end who stands better: there it was wrong most often (23 of its 32 wrong claims on GMBench's club positions, 2027-01-01).
// So the program weighs the end of each such line, and the moves in it that no engine line holds.
import { position, standing } from './explain.ts';
import { makeFen, parseSan } from './chessops.ts';
import { winChance } from './writer.ts';
import type { Position } from './chessops.ts';
import type { Run } from './writer.ts';

/** What the engine thinks of a position: the eval from the side to move, in centipawns, and its best move (SAN). */
export interface Weighed { cp: number; best: string }
export type Weigh = (pos: Position) => Promise<Weighed>;

const MAX_WEIGHED = 30; // positions for one text
const NEAR = 15; // centipawns by which a word may miss its range
// the words for who stands better, as standing() has them, with the range each stands for
const SIZES: [words: RegExp, low: number, high: number, name: string][] = [
  [/(?<!\bmaterial (?:\w+ )?)\b(?:equal|level|balanced)\b(?! (?:material|number|pawns|pieces|(?:game|position) (?:into|becomes|turns)))/gi, 0, 30, ''],
  [/\bslightly better\b|\b(?:small|slight) (?:edge|advantage|plus)\b/gi, 30, 70, 'slightly better'],
  [/\bclearly better\b|\bclear (?:edge|advantage|plus)\b/gi, 70, 150, 'clearly better'],
  [/\bmuch better\b|\b(?:big|large) (?:edge|advantage|plus)\b/gi, 150, 200, 'much better'],
  [/\bwinning\b(?! (?:a|an|the|two|back|material|pawns?|pieces?|it|your|his|her|their|that|chances|attempts|tries|idea)\b)/gi, 200, Infinity, 'winning'],
];
const SUBJECT = /\b(you|your opponent|the opponent|White|Black)\b(?! (?:to move|has to|must))/gi;
const CONDEMNED = /(?:\b(?:do not|don't|never|avoid) (?:play |playing |try |rush (?:with )?)?)$/i;
const CONDEMNS = /^\W*(?:is|was|would be) (?:a |an )?(?:mistake|blunder|inaccuracy|bad|wrong|too early|premature)\b/i;

const key = (p: Position) => makeFen(p.toSetup()).split(' ').slice(0, 4).join(' ');
const moveOf = (p: Position, san: string) => `${p.fullmoves}.${p.turn === 'black' ? '..' : ''}${san}`;

/** What is said of who stands better at the end of a variation. `at`: where its words are; `side`: who it is said of, when it is said. */
interface Said { at: number; words: string; part: string; low: number; high: number; name: string; side: 'white' | 'black' | null }
/** What `plain` (see plainText) says of who stands better at the end of `run`: behind it in the same sentence, up to the next
    variation, or in a sentence after it that only says that. The last such words count, and none about what was before ("was"). */
function said(plain: string, run: Run, next: number, you: 'white' | 'black'): Said | null {
  const rest = plain.slice(run.to, next), stop = rest.search(/[.!?](?=\s|$)|\n/), from = stop < 0 ? rest.length : stop;
  const then = /^[.!?]?[^\S\n]+(?=(?:You|White|Black|Your opponent|The (?:game|position|ending|endgame)|That|This|It)\b)/.exec(rest.slice(from));
  const second = from + (then?.[0].length ?? 0);
  for (const [start, part] of [[0, rest.slice(0, from)], [second, then ? /^[^.!?\n]*/.exec(rest.slice(second))![0] : '']] as [number, string][]) {
    const found = SIZES.flatMap(([r, low, high, name]) => [...part.matchAll(r)].map(m => ({ m, low, high, name })))
      .filter(f => !/\b(?:was|were|had|been|not|no longer|instead of|turns?|from|throws?|gives? up|loses?)\b[^,;:]*$/i.test(part.slice(0, f.m.index))).sort((a, b) => b.m.index - a.m.index)[0];
    if (!found) continue;
    const who = [...part.slice(0, found.m.index).matchAll(SUBJECT)].at(-1)?.[1].toLowerCase();
    const side = !who ? null : who === 'white' || who === 'black' ? who : who === 'you' ? you : you === 'white' ? 'black' : 'white';
    return { at: run.to + start + found.m.index, words: found.m[0], part: part.trim().replace(/^[\s,:;]+/, ''), low: found.low, high: found.high, name: found.name, side };
  }
  return null;
}

/** What doubts() finds: problems for the writer to mend, and sizes of an edge the program sets right itself. */
export interface Doubts { problems: string[]; sizes: { at: number; words: string; right: string }[] }

/** The problems (see checked() in writer.ts) the engine finds in the lines of a text: a line's end that is not as the text says,
    a mistake inside a line that the text does not call one, and a move called a mistake that is none. `known`: the
    engine's own lines, whose moves need no weighing. */
export async function doubts(runs: Run[], plain: string, fen: string, known: string[][], weigh: Weigh): Promise<Doubts> {
  const good = runs.filter(r => !r.why), problems: string[] = [], sizes: Doubts['sizes'] = [];
  if (!good.length) return { problems, sizes };
  const you = fen.split(' ')[1] === 'b' ? 'black' : 'white', shown = new Set<string>();
  for (const r of runsOf(fen, known)) shown.add(r);
  const kept = new Map<string, Promise<Weighed | null>>();
  const at = (p: Position) => {
    const k = key(p);
    if (!kept.has(k)) {
      if (kept.size >= MAX_WEIGHED) return Promise.resolve(null);
      const end = p.isEnd();
      kept.set(k, end ? Promise.resolve({ cp: p.isCheckmate() ? -10_000 : 0, best: '' }) : weigh(p).catch(() => null));
    }
    return kept.get(k)!;
  };
  /** What is wrong with `r` when it starts where `path` does. */
  const check = async (r: Run, path: Position[]): Promise<Doubts> => {
    const problems: string[] = [], sizes: Doubts['sizes'] = [], mine = (p: Position, cp: number) => (p.turn === you ? cp : -cp);
    const end = path.at(-1)!, claim = said(plain, r, runs[runs.indexOf(r) + 1]?.from ?? plain.length, you), w = claim && await at(end);
    if (w) {
      const cp = mine(end, w.cp), size = Math.abs(cp), sign = !claim.side || !claim.low || (claim.side === you ? cp > 0 : cp < 0);
      const right = SIZES.find(z => size < z[2])![3];
      if (sign && size >= claim.low - NEAR && size <= claim.high + NEAR) { /* as the text says */ }
      // the right side, and only how much better is off: one word for another, which needs no second call
      else if (sign && right && claim.name === claim.words.toLowerCase()) sizes.push({ at: claim.at, words: claim.words, right });
      else problems.push(`after "${r.run}" the text says "${claim.part}", but the engine says of that position: ${standing(cp)}${w.best ? ` (best there is ${moveOf(end, w.best)})` : ''}`);
    }
    let told = false; // one mistake to a variation: what follows it changes with it
    for (const [j, san] of r.sans.entries()) {
      const before = path[j], after = path[j + 1], called = /\?/.test(r.marks[j]) && !/!/.test(r.marks[j])
        || j === 0 && (CONDEMNED.test(plain.slice(0, r.from)) || r.sans.length === 1 && CONDEMNS.test(plain.slice(r.to)));
      if (!called && (told || j === 0 || shown.has(key(after)))) continue;
      const [a, b] = await Promise.all([at(before), at(after)]);
      if (!a || !b || !called && a.best === san) continue;
      const lost = winChance(a.cp) - winChance(-b.cp), was = standing(mine(before, a.cp)), is = standing(mine(after, b.cp));
      if (!called && lost >= 10 && was !== is)
        told = !!problems.push(`in "${r.run}" the move ${moveOf(before, san)} is a mistake and the text does not say so: better is ${moveOf(before, a.best)} (${was}), after ${moveOf(before, san)} ${is}`);
      if (called && lost < 4)
        problems.push(`the text calls ${moveOf(before, san)} a mistake, but the engine finds it ${a.best === san ? 'the best move there' : 'about as good as the best move there'} (${is} after it)`);
    }
    return { problems, sizes };
  };
  await Promise.all(good.map(async r => {
    let found: Doubts | null = null;
    for (const path of r.paths) { // right from any place it can start at is right
      const d = await check(r, path);
      if (!d.problems.length && !d.sizes.length) return;
      found ??= d;
    }
    problems.push(...found?.problems ?? []);
    sizes.push(...found?.sizes ?? []);
  }));
  return { problems, sizes };
}

/** `text` with the sizes of doubts() set right; `at` counts without the asterisks. */
export function resized(text: string, sizes: Doubts['sizes']): string {
  const raw = [...text].flatMap((c, i) => (c === '*' ? [] : [i]));
  return [...sizes].sort((a, b) => b.at - a.at).reduce((t, { at, words, right }) => {
    const from = raw[at];
    return t.slice(from, from + words.length) === words ? t.slice(0, from).replace(/\bonly (\**)$/i, '$1') + right + t.slice(from + words.length) : t;
  }, text);
}

/** The keys of every position in the engine's own lines from `fen`. */
function runsOf(fen: string, known: string[][]): string[] {
  return known.flatMap(sans => { const r: string[] = []; walk(fen, sans, p => r.push(key(p))); return r; });
}
function walk(fen: string, sans: string[], hear: (p: Position) => void) {
  let p = position(fen);
  for (const s of sans) {
    const mv = p.isEnd() ? undefined : parseSan(p, s.replace(/[+#]$/, ''));
    if (!mv) return;
    p = p.clone(); p.play(mv); hear(p);
  }
}
