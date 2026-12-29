// The closing line of an answer or a plan: the rule line, a book rule of thumb tied to the board, when the rule picker
// finds one whose board checks hold. Without one an answer keeps the advice line the explainer wrote itself ("Next
// time:", a thinking habit, with its own "Here:" tie: rule 15 in prompt.ts), and a plan has no closing line.
// closed() is a written text with its closing line; closingOf() reads a closed text back for the rule checks.
import { DECLINED } from './explain.ts';
import { claimsIn, verify, withoutTop } from './concepts.ts';
import { PICKER, PLAN_PICKER } from './prompt.ts';
import { RULE_POOL } from './rules.ts';
import type { Llm, OnText } from './explain.ts';
import type { Claim, DeepSheet, PlanSheet } from './concepts.ts';
import type { RuleProblem } from './prompt.ts';

/** One pick in the rule picker's reply (PICKER, PLAN_PICKER). */
export interface RulePick extends Claim { rule: string; kind: 'follows' | 'bent'; here: string }
/** closingOf()'s reading of a closed text. */
export interface Closing { read: string; found: RuleProblem[] }

const RULES = new Map(RULE_POOL.map(r => [r.id, r.rule]));
const TIE = 12, ADVICE = 18; // the most words a "Here:" tie and an advice line may run to
const LATE = 30_000; // how long a written text waits for its rule line, in ms: one pick once held a finished plan for 80 seconds
const count = (s?: string) => String(s ?? '').trim().split(/\s+/).filter(Boolean).length;

/** The advice line's start, "Next time:" (bold or not), at a line start; and what a streamed line may yet grow into. */
const NEXT = /^\**Next time:\**/m;
const STARTS = ['**Next time:', 'Next time:'];
/** The line that ends a plan with a second move, "**Also good:**" (bold or not), at a line start. */
const ALSO = /^\**Also good:/;

/** The text `write(onText)` writes (the writer's call, streaming to the `onText` it is handed), with its closing
    line. `sheet` is the writer's fact sheet or plan sheet (a plan sheet has "best"). Beside the writer, `model` picks
    the rule line for it: one `llm(PICKER, sheet, model)` call, PLAN_PICKER for a plan sheet, and no call for a
    tactical plan (stage 0: no rule on 16 of 16) or a sheet settled within two moves (a rule on 5 of 112, no
    better than the writer's own advice line). In an answer the rule line takes the place of the advice line and its tie, or goes after
    the last line when there is none. In a plan it is a block of its own, before the "Also good:"
    line when the plan has one, else last. No rule line, none within LATE of the text, or a decline: the text as written. No text throws. `onText` hears the stream only up
    to the advice line (a last line that may yet become one is held back too), then the closed text, so the closing
    line shows once, never swapped. */
export async function closed(write: (onText: OnText | undefined) => Promise<string>, sheet: DeepSheet | PlanSheet, llm: Llm, model: string, onText?: OnText): Promise<string> {
  const plan = 'best' in sheet && !!sheet.best, tactical = 'best' in sheet ? sheet.plan_kind === 'tactical' : !!sheet.settled_within_two_moves;
  const writing = write(onText && (t => onText(beforeAdvice(t))));
  const rule = tactical ? null : ruleLine(sheet, llm, model, plan ? PLAN_PICKER : PICKER);
  const text = await writing;
  if (!text) throw new Error('The answer was cut off. Try again.'); // see ask()
  let timer;
  const late = new Promise<null>(done => { timer = setTimeout(done, LATE, null); });
  const out = placed(text, await Promise.race([rule, late]), plan);
  clearTimeout(timer);
  onText?.(out);
  return out;
}

/** The rule line for `sheet`: the picker (`prompt`) picks at most one rule of thumb of RULE_POOL. A pick counts only
    with a pool id, kind "follows" or "bent", a "here" tie of 1 to TIE words and board checks that all hold (verify());
    a followed rule comes before a bent one. Returns "Rule: <the pool's sentence>\nHere: <tie>" ("Rule bent: ..." for a
    bent one), or null when no pick holds or anything fails: the picker never fails an answer or a plan. closingOf()
    reads this format. */
async function ruleLine(sheet: DeepSheet | PlanSheet, llm: Llm, model: string, prompt: string): Promise<string | null> {
  try {
    const picks = (claimsIn<RulePick>(await llm(prompt, withoutTop(sheet), model)) ?? [])
      .filter(c => RULES.has(c.rule) && count(c.here) >= 1 && count(c.here) <= TIE);
    const held = verify(sheet, picks).filter(c => c.verified);
    const pick = held.find(c => c.kind === 'follows') ?? held.find(c => c.kind === 'bent');
    if (!pick) return null;
    const rule = RULES.get(pick.rule);
    return `${pick.kind === 'follows' ? 'Rule' : 'Rule bent'}: ${rule![0].toLowerCase()}${rule!.slice(1)}\nHere: ${String(pick.here).trim()}`;
  } catch {
    return null;
  }
}

/** Streamed text up to its advice line; a last line that may yet become one is held back too. */
function beforeAdvice(text: string) {
  const m = NEXT.exec(text);
  if (m) return text.slice(0, m.index);
  const last = text.slice(text.lastIndexOf('\n') + 1);
  return last && STARTS.some(s => s.startsWith(last)) ? text.slice(0, -last.length) : text;
}

/** `text` with the `rule` line in its place (see closed); `plan`: the text is a plan. */
function placed(text: string, rule: string | null, plan: boolean) {
  if (!rule || text === DECLINED) return text;
  const lines = text.trimEnd().split('\n');
  if (plan) {
    const also = lines.findIndex(l => ALSO.test(l)), at = also < 0 ? lines.length : also;
    return [lines.slice(0, at).join('\n').trimEnd(), rule, lines.slice(at).join('\n')].filter(Boolean).join('\n\n');
  }
  const i = lines.findIndex(l => NEXT.test(l));
  return (i < 0 ? [...lines, rule] : [...lines.slice(0, i), rule, ...lines.slice(i + 1 + tied(lines, i))]).join('\n');
}

/** 1 when the line after the advice line `i` is its "Here:" tie, else 0. */
const tied = (lines: string[], i: number) => Number(/^\**Here:/.test(lines[i + 1] ?? ''));

/** A closed text, read back for the rule checks. Returns {read, found}. `read` is what checkAnswer() (prompt.ts)
    reads and counts: the text without the closing sentence (a rule line's is the pool's, not the writer's; the advice
    line's habit is outside the word limit); the "Here:" tie stays. `found` is rule 15's problems, as checkAnswer()'s
    [{rule, problem}]: a tie over TIE words; an advice line that is not last, runs over ADVICE words or names a square,
    which ties the habit to one position. */
export function closingOf(answer: string): Closing {
  const found: RuleProblem[] = [];
  const flag = (problem: string) => found.push({ rule: 15, problem });
  const tie = count(answer.match(/^Here:(.*)$/m)?.[1]);
  if (tie > TIE) flag(`here ${tie} words`);
  const lines = answer.trim().split('\n'), advice = lines.findIndex(l => NEXT.test(l));
  if (advice >= 0 && advice + tied(lines, advice) < lines.length - 1) flag('advice not last');
  const words = advice >= 0 ? count(lines[advice].replace(NEXT, '')) : 0;
  if (words > ADVICE) flag(`advice ${words} words`);
  if (advice >= 0 && /[a-h][1-8]\b|\bO-O/.test(lines[advice])) flag('advice names a square');
  return { read: answer.replace(/^(Rule( bent)?:|\**Next time:\**) .*\n(?=Here:)/m, ''), found };
}
