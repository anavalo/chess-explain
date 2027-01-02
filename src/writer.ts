// The writer's call and the checks on its text. The facts it gets are the sheet's board facts and lines, the engine's best
// lines and the ideas checked on the board, with how good a move is and who stands better put in words by code. Its reply
// ends with board checks behind its claims: a check that fails, or a variation that cannot be played, sends the text back once.
import { DECLINED, EQUAL_GAP, linePlies, play, position, sanToUci, standing } from './explain.ts';
import { claimsIn, verify } from './concepts.ts';
import { doubts, resized } from './doubts.ts';
import { ASK_PLAN, CHECKS_MARK, PLAN_CHOSEN, PLAN_SYSTEM, REPAIR, askSystemFor, systemFor } from './prompt.ts';
import { parseSan } from './chessops.ts';
import type { Position } from './chessops.ts';
import type { Doubts } from './doubts.ts';
import type { Claim, DeepSheet, IdeaTarget, PlanSheet, Verified } from './concepts.ts';
import type { ChosenMove, Llm, OnText, PlanFacts, SheetLine, TopLines } from './explain.ts';
import type { ExplainerSheet } from './request.ts';
import type { Questions } from './questions.ts';

/** Lichess's win chance in percent for the side a sheet's `cp` is for (mate scores count as its 1000 cp cap). */
export const winChance = (cp: number) => 100 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp))));
/** How serious the compared move is, in lichess's own words and at its limits, so the text agrees with the marks on the board. */
export function moveGrade(best: number, compared: number): string {
  const lost = winChance(best) - winChance(compared);
  return lost >= 15 ? 'a blunder' : lost >= 10 ? 'a mistake' : lost >= 5 ? 'an inaccuracy' : 'playable, but not the best';
}

const RUN = /(\d+)(\.{3}|…|\.)\s*([KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?[+#]?|O-O(?:-O)?[+#]?)/y;
const NEXT = /[\s,]+(?:(\d+)(\.{3}|…|\.)\s*)?([KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?[+#]?|O-O(?:-O)?[+#]?)[!?]*(?![\w-])/y;
/** A numbered run of moves in a text: where it stands in the text without its asterisks, its moves with their marks ("?", "!"), and the
    positions it goes through, from each one it can start at, the last reached first. `why` is set when it cannot be played. */
export interface Run { run: string; from: number; to: number; sans: string[]; marks: string[]; paths: Position[][]; why?: string }
/** `text` as runsIn() reads it. */
export const plainText = (text: string) => text.replace(/\*+/g, '');
/** The variations in `text`: a numbered run of moves must be legal from the position, or from one that a line of the sheet
    or an earlier variation of the text reaches at that move number. */
export function runsIn(text: string, fen: string, known: string[][]): Run[] {
  const start = position(fen), at = new Map<number, Position[]>();
  const ply = (p: Position) => p.fullmoves * 2 + (p.turn === 'black' ? 1 : 0);
  const seen = (p: Position) => { const k = ply(p); at.set(k, [...at.get(k) ?? [], p]); };
  const run = (from: Position, sans: string[]) => {
    const path = [from];
    for (const s of sans) {
      const b = path.at(-1)!, mv = b.isEnd() ? undefined : parseSan(b, s.replace(/[+#]$/, ''));
      if (!mv) break;
      const next = b.clone(); next.play(mv); path.push(next);
    }
    return path;
  };
  seen(start);
  for (const sans of known) run(start, sans).slice(1).forEach(seen);
  const plain = plainText(text), out: Run[] = [];
  for (let i = 0; i < plain.length; i++) {
    if (!/\d/.test(plain[i]) || /[\w.]/.test(plain[i - 1] ?? '')) continue;
    RUN.lastIndex = i;
    const m = RUN.exec(plain);
    if (!m) continue;
    const sans = [m[3]], marks: string[] = [];
    let k = Number(m[1]) * 2 + (m[2] === '.' ? 0 : 1), end = RUN.lastIndex;
    const first = k;
    for (;;) {
      const mark = end;
      while (/[!?]/.test(plain[end] ?? '')) end++;
      marks.push(plain.slice(mark, end));
      NEXT.lastIndex = end;
      const n = NEXT.exec(plain);
      k++;
      // an unnumbered move goes on with the run; a number has to be the next one, else another variation starts
      if (!n || n[1] && Number(n[1]) * 2 + (n[2] === '.' ? 0 : 1) !== k) break;
      if (!n[1] && k % 2 === 0) break; // White's move comes with its number
      sans.push(n[3]);
      end = NEXT.lastIndex - (/[!?]*$/.exec(n[0])![0].length);
    }
    const starts = [...at.get(first) ?? []], paths = starts.map(p => run(p, sans));
    for (const p of paths) p.slice(1).forEach(seen);
    const done = Math.max(0, ...paths.map(p => p.length - 1));
    out.push({ run: plain.slice(i, end), from: i, to: end, sans, marks, paths: paths.filter(p => p.length > sans.length).reverse(),
      ...done < sans.length && { why: starts.length ? `${sans[done]} cannot be played there` : 'no line on the sheet reaches that move number' } });
    i = end - 1;
  }
  return out;
}
/** Every variation in `text` that cannot be played (see runsIn). */
export const badLines = (text: string, fen: string, known: string[][]): { run: string; why: string }[] =>
  runsIn(text, fen, known).flatMap(({ run, why }) => (why ? [{ run, why }] : []));

/** The streamed text up to the checks; an end that may yet grow into their mark is held back too. */
function beforeChecks(text: string) {
  const cut = text.indexOf(CHECKS_MARK);
  if (cut >= 0) return text.slice(0, cut);
  const last = text.slice(text.lastIndexOf('\n') + 1);
  return last && CHECKS_MARK.startsWith(last) ? text.slice(0, -last.length) : text;
}

/** A claim behind the writer's text, as it lists them after CHECKS_MARK; Find plan's may mark squares (see ASK_PLAN). */
export interface SaidClaim extends Claim { says?: string; targets?: IdeaTarget[] }
/** A writer's text and the claims behind it whose checks all hold. */
export interface Written { text: string; held: Verified<SaidClaim>[] }

type Lined = { [k in 'played' | 'alternative' | 'best' | 'also_good']?: { line_with_evals: string } | null };

/** The writer's text for `sent`, checked, with the claims that held: one `llm(system, sent, model, onText)` call, and a second one when a program finds
    a fault, whose text is taken as it comes but for sentences with a variation that still cannot be played: those are cut.
    `sheet` is what the checks' position names point into. '' for a reply cut off, as ask() gives it. With `questions` the
    first call may ask the engine before it writes, and the lines it was shown count as known. */
async function checked(system: string, sent: object, sheet: DeepSheet | PlanSheet, llm: Llm, model: string, onText?: OnText, questions?: Questions): Promise<Written> {
  const l = sheet as Lined, top = sheet.top;
  const sans = (line: string) => line.replace(/\d+\.(\.\.)?/g, '').trim().split(/\s+/);
  const known = () => [...[l.played, l.alternative, l.best, l.also_good].flatMap(x => (x ? [linePlies(x.line_with_evals)[0].map(p => p.san)] : [])),
    ...(top?.best_lines ?? []).map(t => sans(t.line)), ...(top?.replies_to_compared_move ?? []).map(t => [top!.compared_move!, ...sans(t.line)]),
    ...(top?.trades?.other_trades ?? []).map(t => sans(t.line)), ...questions?.seen ?? []];
  const read = (reply: string) => {
    const cut = reply.indexOf(CHECKS_MARK), text = (cut < 0 ? reply : reply.slice(0, cut)).trim();
    const claims = cut < 0 ? [] : claimsIn<SaidClaim>(reply.slice(cut)) ?? [], bad = badLines(text, sheet.fen, known());
    const run = verify(sheet, claims);
    return { text, bad, held: run.filter(c => c.verified), problems: [
      ...bad.map(b => `the variation "${b.run}": ${b.why}`),
      ...run.filter(c => !c.verified).map(c => `"${c.says ?? ''}": ${c.checks.filter(k => !k.ok)
        .map(k => `${k.op} ${JSON.stringify(k.args ?? {})} at ${k.pos} is ${k.error ?? k.value}, not ${JSON.stringify(k.expect)}`).join('; ') || 'no check given'}`)] };
  };
  const reply = await llm(system, sent, model, onText && (t => onText(beforeChecks(t))), questions);
  if (!reply || reply === DECLINED) return { text: reply, held: [] };
  const first = read(reply);
  // what the engine says of the lines in a text whose writer could ask it; a fair-play refusal or a dead engine leaves the text as it is
  const weighed = async (text: string): Promise<Doubts> => {
    const none: Doubts = { problems: [], sizes: [] };
    return questions ? doubts(runsIn(text, sheet.fen, known()), plainText(text), sheet.fen, known(), questions.weigh).catch(() => none) : none;
  };
  const found = await weighed(first.text), problems = [...first.problems, ...found.problems];
  if (!problems.length) return { ...first, text: resized(first.text, found.sizes) };
  // a second call that fails or declines must not lose the text there is
  const again = await llm(system + REPAIR, { ...sent, your_first_text: first.text, problems_found: problems }, model).catch(() => '');
  const { text, bad, held } = again && again !== DECLINED ? read(again) : first;
  const kept = bad.reduce(without, text).replace(/\n{3,}/g, '\n\n').trim();
  return { text: resized(kept, (await weighed(kept)).sizes), held };
}

/** `text` without the sentences that hold the variation `run`. */
function without(text: string, { run }: { run: string }) {
  const has = (s: string) => s.replace(/\*+/g, '').includes(run);
  return text.split('\n').map(line => (has(line) ? line.split(/(?<=[.!?:]\**)\s+(?=\**[A-Z])/).filter(s => !has(s)).join(' ') : line)).join('\n');
}

const board = (s: Pick<PlanFacts, 'fen' | 'side_to_move' | 'position_before_move' | 'imbalances' | 'opponent_threat' | 'material_before_any_move'>) => ({
  fen: s.fen, side_to_move: s.side_to_move, position_before_move: s.position_before_move, imbalances: s.imbalances,
  opponent_threat: s.opponent_threat, material_balance: s.material_before_any_move,
});

/** The Explain writer's text for a fact sheet (with the deeper read's concepts and the reasons for earlier moves, when it has them). */
export function writeAnswer(sheet: ExplainerSheet, llm: Llm, model: string, onText?: OnText, questions?: Questions): Promise<Written> {
  const { played, alternative, top, recent_reasons } = sheet, compared = top?.compared_move ?? played.move;
  const best = sanToUci(sheet.fen, [compared])[0] === sanToUci(sheet.fen, [alternative.move])[0];
  const line = ({ move, latest_sf_eval, line_with_evals }: SheetLine) => ({ move, latest_sf_eval, line_with_evals });
  return checked((questions ? askSystemFor : systemFor)(!!recent_reasons), {
    ...board(sheet),
    compared_move: compared,
    verdict_on_it: best ? 'the best move' : moveGrade(alternative.cp, played.cp),
    standing_before: standing(alternative.cp), standing_after_it: standing(best ? alternative.cp : played.cp),
    played: line(played), better: line(alternative),
    best_lines: top?.best_lines ?? null, replies_to_compared_move: top?.replies_to_compared_move ?? null,
    played_move_does: sheet.played_move_does, prepares: sheet.prepares, after_each_line: sheet.after_each_line,
    trades: top?.trades ?? null,
    verified_concepts: sheet.verified_concepts ?? null,
    ...recent_reasons && { recent_reasons },
  }, sheet, llm, model, onText, questions);
}

/** How good the player's own move is, in words: moves as close as Explain calls equal are equal here too. */
export const chosenGrade = ({ move, cp, best_move, best_cp }: ChosenMove) =>
  (move === best_move ? 'the best move' : best_cp - cp < EQUAL_GAP * 100 ? 'about as good as the best move' : moveGrade(best_cp, cp));

/** The player's move leaves a game to play for: it costs less than a mistake does, or the opponent is at most slightly better after it. */
export const goodEnough = (c: ChosenMove) => winChance(c.best_cp) - winChance(c.cp) < 10 || c.cp > -70;

/** The Find plan writer's text for a plan sheet with the planner's ideas. One for the player's own move needs `questions`: its
    writer plays the plan out with the engine before it writes it. */
export function writePlan(sheet: PlanSheet, llm: Llm, model: string, questions?: Questions): Promise<Written> {
  const { best, also_good, plan_kind, top, verified_plan_ideas, chosen: c } = sheet, e = best.latest_sf_eval;
  const { move, latest_sf_eval, line_with_evals } = best;
  return checked(c ? PLAN_CHOSEN : questions ? ASK_PLAN : PLAN_SYSTEM, {
    ...board(sheet), standing: standing(c ? c.best_cp : e.startsWith('mates') ? 10_000 : e.startsWith('gets') ? -10_000 : Number(e) * 100), plan_kind,
    ...c && { chosen_move: c.move, verdict_on_it: chosenGrade(c), standing_after_it: standing(c.cp),
      good_enough: goodEnough(c), engine_choice: also_good, next_if_opponent_passes: c.next_if_opponent_passes, replies_to_it: top?.replies_to_compared_move ?? null },
    best: { move, latest_sf_eval, line_with_evals }, ...!c && { also_good }, best_lines: top?.best_lines ?? null, verified_plan_ideas: verified_plan_ideas ?? null,
  }, sheet, llm, model, undefined, questions);
}
