// The closing line. An answer ends with the advice line the explainer writes itself ("Next time:", a thinking habit,
// with its "Here:" tie: ADVICE in prompt.ts). A plan ends with the rule line, a book rule of thumb tied to the board,
// when the rule picker finds one whose board checks hold, else with none.
// closedPlan() is a plan with its closing line; closingOf() reads a closed text back for the rule checks.
import { DECLINED } from './explain.ts';
import { claimsIn, verify, withoutTop } from './concepts.ts';
import { PLAN_PICKER, shown } from './prompt.ts';
import { RULE_POOL } from './rules.ts';
import type { Llm } from './explain.ts';
import type { Claim, PlanSheet } from './concepts.ts';
import type { RuleProblem } from './prompt.ts';

/** One pick in the rule picker's reply (PLAN_PICKER). */
export interface RulePick extends Claim { rule: string; kind: 'follows' | 'bent'; here: string }
/** closingOf()'s reading of a closed text. */
export interface Closing { read: string; found: RuleProblem[] }

const RULES = new Map(RULE_POOL.map(r => [r.id, r.rule]));
const TIE = 12, ADVICE = 18; // the most words a "Here:" tie and an advice line may run to
const LATE = 30_000; // how long a written text waits for its rule line, in ms: one pick once held a finished plan for 80 seconds
const count = (s?: string) => String(s ?? '').trim().split(/\s+/).filter(Boolean).length;

/** The advice line's start, "Next time:" (bold or not), at a line start. */
const NEXT = /^\**Next time:\**/m;
/** The line that ends a plan with a second move, "**Also good:**" (bold or not), at a line start. */
const ALSO = /^\**Also good:/;

/** A writer's text as it came. No text throws. */
export function whole(text: string) {
  if (!text) throw new Error('The answer was cut off. Try again.'); // see ask()
  return text;
}

/** The plan `write()` writes (the writer's call), with its rule line. `sheet` is the writer's plan sheet. Beside the
    writer, `model` picks the rule line: one `llm(PLAN_PICKER, sheet, model)` call, and none for a tactical plan
    (stage 0: no rule on 16 of 16) or for a move the player chose, since a rule is about what the engine's line does. The line is a block of its own, before the "Also good:" line when the plan has one,
    else last. No rule line, none within LATE of the text, or a decline: the text as written. No text throws. */
export async function closedPlan(write: () => Promise<string>, sheet: PlanSheet, llm: Llm, model: string): Promise<string> {
  const writing = write();
  const rule = sheet.plan_kind === 'tactical' || sheet.chosen ? null : ruleLine(sheet, llm, model);
  const text = whole(await writing);
  let timer;
  const late = new Promise<null>(done => { timer = setTimeout(done, LATE, null); });
  const out = placed(text, await Promise.race([rule, late]));
  clearTimeout(timer);
  return out;
}

/** The rule line for `sheet`: the picker picks at most one rule of thumb of RULE_POOL. A pick counts only
    with a pool id, kind "follows" or "bent", a "here" tie of 1 to TIE words and board checks that all hold (verify());
    a followed rule comes before a bent one. Returns "Rule: <the pool's sentence>\nHere: <tie>" ("Rule bent: ..." for a
    bent one), or null when no pick holds or anything fails: the picker never fails a plan. closingOf()
    reads this format. */
async function ruleLine(sheet: PlanSheet, llm: Llm, model: string): Promise<string | null> {
  try {
    const picks = (claimsIn<RulePick>(await llm(PLAN_PICKER, withoutTop(sheet), model)) ?? [])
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

/** The plan `text` with the `rule` line in its place (see closedPlan). */
function placed(text: string, rule: string | null) {
  if (!rule || text === DECLINED) return text;
  const first = shown(text), more = text.slice(first.length).trim();
  const lines = first.split('\n'), also = lines.findIndex(l => ALSO.test(l)), at = also < 0 ? lines.length : also;
  return [lines.slice(0, at).join('\n').trimEnd(), rule, lines.slice(at).join('\n'), more].filter(Boolean).join('\n\n');
}

/** 1 when the line after the advice line `i` is its "Here:" tie, else 0. */
const tied = (lines: string[], i: number) => Number(/^\**Here:/.test(lines[i + 1] ?? ''));

/** A closed text without its folded part, read back for the rule checks. Returns {read, found}. `read` is what checkAnswer() (prompt.ts)
    reads and counts: the text without the closing sentence (a rule line's is the pool's, not the writer's; the advice
    line's habit is outside the word limit); the "Here:" tie stays. `found` is rule 15's problems, as checkAnswer()'s
    [{rule, problem}]: a tie over TIE words; an advice line that is not last, runs over ADVICE words or names a square,
    which ties the habit to one position. */
export function closingOf(text: string): Closing {
  const answer = shown(text);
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
