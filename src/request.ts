// From a sheet to what the user gets, and the panel's requests around it.
//
// answer() and planAnswer() turn a fact sheet or a plan sheet into the answer or the plan (the eval and the CLI start
// there). explainMove() and findPlan() are the two tasks: the engines and a position in, the answer or the plan and the
// result the panel shows out. panelRequests() is the one door for the panel's requests: fair play first, then the saved
// answers, the engines, the task and the reasons kept for later moves.

import { DECLINED, EQUAL_GAP, NODES, aboutEqual, factSheet, moveNo, planFacts, position, san, sanToUci } from './explain.ts';
import { closedPlan, whole } from './closing.ts';
import { explainShapes, planShapes, targetsOf, withConcepts, withPlan } from './concepts.ts';
import { MODEL, shown, stepModels } from './prompt.ts';
import { structureBox } from './structures.ts';
import { chosenGrade, goodEnough, winChance, writeAnswer, writePlan } from './writer.ts';
import type { AboutEqualSheet, Engines, FactSheet, FullFactSheet, History, Llm, OnText, PlanFacts, Prepares, ScoredMove, SheetLine, TopLines } from './explain.ts';
import { engineQuestions } from './questions.ts';
import type { Questions } from './questions.ts';
import type { Written } from './writer.ts';
import type { AheadSpot, BoardPosition, BoardShapes, TabBoard } from './lichess.ts';
import type { StructureBox } from './structures.ts';
import type { DeepSheet, PlanIdea, PlanShape, PlanSheet, Verified, VerifiedConcept } from './concepts.ts';

// ---- types ----

/** Hears which stage or call comes next. */
export type OnStep = (step: string) => void;
/** A reason given for an earlier move of the line (see gameReasons). */
export interface Reason { move: string; said: string; ideas: string[] }
/** A kept reason: a Reason at the position's tree path. */
export interface ReasonEntry extends Reason { path: string }
/** The explainer's fact sheet: a full sheet, with the deeper read's concepts and the reasons for earlier moves. */
export type ExplainerSheet = DeepSheet & { recent_reasons?: Reason[] };

/** answer()'s options. */
export interface AnswerOptions { model?: string; depth?: boolean; recent?: Reason[] | null; onStep?: OnStep; onText?: OnText; questions?: Questions }
/** What answer() returns. */
export interface Answer {
  text: string;
  facts: AboutEqualSheet | ExplainerSheet;
  concepts: VerifiedConcept[] | null;
  read?: boolean;
  shapes?: BoardShapes;
}
/** planAnswer()'s options. */
export interface PlanOptions { model?: string; onStep?: OnStep; questions?: Questions }
/** What planAnswer() returns. */
export interface PlanAnswer {
  text: string;
  facts: PlanSheet;
  ideas: PlanIdea[];
  shapes: PlanShape[];
}

/** One row of a task's result. */
export interface ResultRow { kind: 'best' | 'compared' | 'also'; label: string; move: string; eval: string; punish?: boolean }
/** A task's result: what the panel shows for it (see below). */
export interface TaskResult {
  head: { label: string; pill: string } | null;
  rows: ResultRow[];
  text: string;
  lines: string[];
  note: string | null;
  shapes: BoardShapes | null;
  equal?: boolean;
  structure?: StructureBox | null;
}
/** The Explain task's request: the position, the move compared, lichess's top move (UCI) and the game's repetitions. */
export interface MoveRequest { fen: string; move: string; best?: string | null; history?: History | null }
/** Builds a fact sheet: factSheet(), or a sheetCache's get. */
export type SheetBuilder = (engines: Engines, fen: string, move: string, best?: string | null, history?: History | null) => Promise<FactSheet>;
/** explainMove()'s options. */
export interface ExplainOptions extends AnswerOptions { onSheet?: (rows: ResultRow[], lines: string[]) => void; sheet?: SheetBuilder }
/** findPlan()'s options. */
export interface FindPlanOptions extends PlanOptions { move?: string; history?: History | null; sheet?: (engines: Engines, fen: string, history?: History | null, move?: string) => Promise<PlanFacts> }
/** What explainMove() returns. */
export type Explained = Answer & { result: TaskResult };
/** What findPlan() returns. */
export type Planned = PlanAnswer & { result: TaskResult };

/** A saved answer's request: its key (see savedAnswers). */
export interface SavedRequest extends MoveRequest { depth?: boolean; ask?: boolean; model: string }
/** A saved answer: [key, result]. */
export type SavedAnswer = [key: string, result: TaskResult];
/** What the storage holds for this module. */
export interface Stored { answers?: SavedAnswer[]; reasons?: [game: string, entries: ReasonEntry[]][] }
/** The storage: chrome.storage.local, or a test's stand-in. */
export interface Store { get(key: keyof Stored): Promise<Stored>; set(items: Stored): Promise<void> }

/** The board a panel request runs on: a lichessBoard with its tab's id (read, play and punish are all it needs). */
export type PanelBoard = Pick<TabBoard, 'tab' | 'read' | 'play' | 'punish'>;
/** What panelRequests() is handed. */
export interface PanelSetup {
  storage: Store;
  version: string;
  engines: () => Promise<Engines>;
  activeBoard: () => Promise<PanelBoard | null>;
}
/** An Explain request to ask again: the position, the move and the settings it was first asked with. */
export interface Again { b: BoardPosition; move: string; depth?: boolean; ask?: boolean; model: string }
/** panelRequests' explain() options. */
export interface ExplainAsk { move?: string; depth?: boolean; ask?: boolean; model?: string; again?: Again | null }
/** panelRequests' explain() callbacks. */
export interface ExplainHooks { onStep?: OnStep; onSheet?: (rows: ResultRow[], lines: string[], b: BoardPosition) => void; onText?: OnText }
/** What panelRequests' explain() resolves to (null when another request runs). */
export interface ExplainGot { result: TaskResult; saved: boolean; b: BoardPosition; again: Again | null; ahead: Promise<void> }
/** panelRequests' plan() options. */
export interface PlanAsk { model?: string; ask?: boolean; at?: { fen: string; path: string } | null; own?: string }
/** panelRequests' plan() callbacks: `onStructure` hears the position's structure box (see structureBox), when it has one. */
export interface PlanHooks { onStep?: OnStep; onStructure?: (box: StructureBox, b: BoardPosition) => void }
/** What panelRequests' plan() resolves to (null when another request runs). */
export interface PlanGot { result: TaskResult; b: BoardPosition }

const ANSWERS = 200; // saved answers kept (see savedAnswers), oldest dropped first
const SHEETS = 20; // fact sheets a panel keeps (see sheetCache), oldest dropped first
const GAMES = 50, REASONS = 4; // games whose reasons are kept (see gameReasons), oldest dropped first, and moves per game

/** The fair-play check: fail closed unless lichess confirms `user` is not in a game. Every request passes it before
    anything else (see panelRequests), and so does each sheet built ahead (see sheetCache). The status API sets
    "playing" only for a game with a clock, and only for 3 hours after it starts (lila's PlayingUsers), so the user's
    games now playing are asked for too: they hold correspondence and unlimited games, and long ones. */
async function checkNotPlaying(user: string | undefined) {
  if (!/^[A-Za-z0-9_-]{2,30}$/.test(user ?? '')) throw new Error('Log in to lichess so I can check you are not playing a game.');
  const get = async (url: string, headers: Record<string, string> = {}) => {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      throw new Error(`Could not verify you are not in a game (${(e as Error).message}).`);
    }
  };
  const name = encodeURIComponent(user!);
  let status: { id: string; playing?: boolean }[];
  try { status = JSON.parse(await get(`https://lichess.org/api/users/status?ids=${name}`)); } catch (e) {
    throw (e as Error).message.startsWith('Could not') ? e : new Error(`Could not verify you are not in a game (${(e as Error).message}).`);
  }
  if (!status.length) throw new Error(`Unknown lichess user ${user}.`);
  const playing = await get(`https://lichess.org/api/games/user/${name}?finished=false&max=1&moves=false`, { accept: 'application/x-ndjson' });
  if (status.some(s => s.playing) || playing.trim()) throw new Error('You are playing a game on lichess. No engine help during games.');
}

/** What a sheet and a saved answer are kept under: the position and the move, with the game's repetitions when it has
    any, since the same position is drawn after some moves and not after others. */
const keyOf = (fen: string, move: string, history?: History | null) =>
  `${fen}${history ? ` (${history.fen} ${history.sans.join(' ')})` : ''} | ${move}`;

/** The fact sheets one panel has built, by keyOf(), as promises, at most SHEETS: the requests' and the next
    moves' built ahead. One engine job at a time.
    - get(engines, fen, move, best, history): factSheet()'s sheet. A kept one serves when `best` is unset or is its alternative
      (a sheet built ahead has best = null: the engine's best other move); one still being built is waited for. Else
      the builds ahead stop and, once the engines are idle, the sheet is built and kept in the old one's place. A
      failed or stopped build never serves.
    - prepare(engines, user, ahead): builds the sheets for `ahead` ([{fen, next, history}]) one at a time, each once lichess
      confirms `user` is not in a game (fail closed: a refusal or an error ends it). Sheets only, never an LLM call.
    - plan(engines, fen, history, move): planFacts()'s plan sheet. The builds ahead stop and, once the engines are idle, it is built:
      its searches wait their turn like a fact sheet's. Never kept.
    - stop(): stops the builds ahead; resolves once the engines are idle. */
export function sheetCache() {
  const sheets = new Map<string, Promise<FactSheet>>();
  let ctl = new AbortController(), idle = Promise.resolve();
  const keep = (key: string, p: Promise<FactSheet>) => {
    sheets.delete(key);
    sheets.set(key, p);
    if (sheets.size > SHEETS) sheets.delete(sheets.keys().next().value!);
    p.catch(() => sheets.get(key) === p && sheets.delete(key));
    return p;
  };
  const after = <T>(job: () => Promise<T>): Promise<T> => { const p = idle.then(job); idle = p.then(() => {}, () => {}); return p; };
  const stop = () => (ctl.abort(), idle);
  return {
    async get(engines: Engines, fen: string, move: string, best: string | null = null, history?: History | null) {
      const key = keyOf(fen, move, history), sheet = await sheets.get(key)?.catch(() => null);
      if (sheet && (!best || sanToUci(fen, [best])[0] === sanToUci(fen, [sheet.alternative.move])[0])) return sheet;
      ctl.abort();
      return keep(key, after(() => factSheet(engines, fen, move, best, NODES, { history })));
    },
    async prepare(engines: Engines, user: string | undefined, ahead: AheadSpot[]) {
      ctl.abort();
      const { signal } = ctl = new AbortController();
      await idle; // the builds just stopped leave the Map first, so a key this list still wants is built again
      try {
        for (const { fen, next, history } of ahead) {
          const key = keyOf(fen, next, history);
          if (sheets.has(key)) continue;
          await checkNotPlaying(user);
          if (signal.aborted) return;
          await keep(key, after(() => factSheet(engines, fen, next, null, NODES, { signal, history })));
        }
      } catch {} // a refusal, an error or a stop: nothing more is built ahead
    },
    plan(engines: Engines, fen: string, history?: History | null, move?: string) {
      ctl.abort();
      return after(() => planFacts(engines, fen, NODES, history, move));
    },
    stop,
  };
}

/** The answer for a fact sheet: a plain verdict when the moves are about equal (no LLM call), else the explainer's text,
    after a deeper read when `depth` is on and the writer has no `questions` (one that can ask the engine finds the idea itself, and
    the claims behind its text take the concepts' place in the shapes). `llm(system, facts, model, onText)` is one LLM call: ask() with the key, or a
    test stub. `model` is a pick (see stepModels): its ideas model makes the deeper read, its writer the text. `onStep(words)` hears which call comes next; `onText` streams the explainer's text (see ask). `recent`:
    reasons given for earlier moves of the line (see gameReasons); when there are any, the explainer's facts (never the
    proposer's) end with them as "recent_reasons". The text ends with the advice line the
    writer wrote ("Next time:"). Returns {text, facts, concepts, read, shapes}: facts as the explainer saw them;
    concepts, the verified concepts (null when none held); read, whether the proposer's reply held a claim list, and
    shapes, explainShapes() for the text (both undefined when no deeper read ran). */
export async function answer(facts: AboutEqualSheet | ExplainerSheet, llm: Llm, { model = MODEL, depth = false, recent = null, onStep = () => {}, onText, questions }: AnswerOptions = {}): Promise<Answer> {
  if (aboutEqual(facts)) {
    return { facts, concepts: null, text: `**${facts.played.move}** is about as good as **${facts.alternative.move}**: `
      + 'the engine sees no real difference between them. Either move is fine.' };
  }
  const { ideas, writer } = stepModels(model);
  let concepts: VerifiedConcept[] | null = null, held: Pick<Verified, 'checks'>[] | undefined, read: boolean | undefined;
  if (depth && !questions) {
    onStep('Looking for positional ideas');
    ({ facts, concepts, held, read } = await withConcepts(facts, llm, ideas));
  }
  const sheet = facts; // without the recent reasons
  if (recent?.length) facts = { ...facts, recent_reasons: recent };
  onStep('Asking the model');
  const { text: written, held: said } = await writeAnswer(facts, llm, writer, onText, questions), text = whole(written);
  if (questions) held = said;
  onText?.(text); // checked, so it can differ from the last piece streamed
  return { text, facts, concepts, read, shapes: held && explainShapes(sheet, held, shown(text)) };
}

/** A task's result is what the panel shows for it, in the words the user reads: {head, rows, text, lines, note, shapes,
    equal}.
    head: {label, pill} over the rows, or null. rows: [{kind: best|compared, label, move, eval, punish}], punish on a
    compared move the player may punish from the other side (see punishable). text: the answer or
    the plan (markdown). lines: the sheet lines a move link in the text may play, each from the request's position.
    note: a sentence under the text, or null. shapes: for the lichess board, by position, or null when there are none. equal: true on Explain's
    about-equal verdict, where the panel offers Find plan for the position. structure: Find plan's box on the
    position's pawn structure (see structureBox), or null when it has no named one. */
const row = (kind: ResultRow['kind'], label: string, line: Pick<ScoredMove, 'move' | 'latest_sf_eval'>): ResultRow => ({ kind, label, move: line.move, eval: line.latest_sf_eval });
/** The compared move hands the opponent the better game: it costs at least 10 points of win chance, in a position not
    lost before it, and leaves the player under 45. On 300 club mistakes: 70% of them, and 1 of 300 other moves. */
export const punishable = (before: number, after: number) =>
  winChance(before) - winChance(after) >= 10 && winChance(before) >= 20 && winChance(after) <= 45;
/** The Explain task's rows, for the compared move `move`. Only a compared move that is not the better one is marked worse: about-equal
    moves are not, nor is the next best move, which the sheet holds when the compared move is itself the better one. */
const explainRows = (sheet: FactSheet, move: string) => {
  const { fen, played, alternative } = sheet, uci = (m: string) => sanToUci(fen, [m])[0], best = uci(alternative.move) === uci(move);
  return [row('best', best ? 'compared, and best' : 'engine move', alternative),
    aboutEqual(sheet) ? row('also', 'about as good', played) : best ? row('also', 'next best', played) : { ...row('compared', 'compared', played), punish: punishable(alternative.cp, played.cp) }];
};
// every line that starts at the explained position; prepares.follow_up_fails starts mid-line, after the at-once line's
// first two moves, so it goes under that line as its "Why ... fails:" row (see linkMoves)
// an about-equal sheet has no lines: nothing to link
type Lined = ScoredMove & Partial<SheetLine>;
const explainLines = ({ played, alternative, prepares }: { played: Lined; alternative: Lined; prepares?: Prepares | null }): string[] => [alternative, played]
  .flatMap(l => [l.line_with_evals, l.if_opp_plays_the_threat_at_once])
  .concat(prepares ? [prepares.line_if_played_at_once, prepares.follow_up_fails].filter(Boolean).join('\n') : undefined).filter((l): l is string => !!l);

/** The writer's extra lines (see TopLines) as linkMoves reads a line, each from the request's position: '12. you Nf3 12... opp d5'. */
const topAsLines = (fen: string, top?: TopLines, seen: string[][] = []): string[] => {
  const pos = position(fen), first = pos.fullmoves * 2 + (pos.turn === 'white' ? 0 : 1);
  const sans = (l: string) => l.replace(/\d+\.(\.\.)?/g, '').trim().split(/\s+/);
  return [...(top?.best_lines ?? []).map(l => sans(l.line)), ...(top?.replies_to_compared_move ?? []).map(l => [top!.compared_move!, ...sans(l.line)]),
    ...(top?.trades?.other_trades ?? []).map(l => sans(l.line)), ...seen]
    .map(line => line.map((m, i) => `${(first + i) >> 1}.${(first + i) % 2 ? '..' : ''} ${i % 2 ? 'opp' : 'you'} ${m}`).join(' '));
};

const SHAPES_KEY = "On the board, here and along the lines: green arrows show what your pieces attack or guard, red ones your opponent's. A yellow circle marks a piece with no defender.";

/** The Explain task. {fen, move, best, history} -> answer()'s {text, facts, concepts, read} plus its result. move: the move to
    compare against (SAN or UCI), best: lichess's top move (UCI, optional). The sheet comes from `sheet(engines, fen,
    move, best, history)`: factSheet(), or a sheetCache's get. `onSheet(rows, lines)` hears the result's rows and lines once the
    sheet is built, before any LLM call; `llm` and the other `opts` go to answer(). */
export async function explainMove(engines: Engines, req: MoveRequest, llm: Llm, { onSheet = () => {}, sheet: build = (e, fen, move, best, history) => factSheet(e, fen, move, best, NODES, { history }), ...opts }: ExplainOptions = {}): Promise<Explained> {
  const sheet = await build(engines, req.fen, req.move, req.best, req.history);
  const lines = [...explainLines(sheet), ...topAsLines(req.fen, 'top' in sheet ? sheet.top : undefined)];
  onSheet(explainRows(sheet, req.move), lines);
  const a = await answer(sheet, llm, opts);
  lines.push(...topAsLines(req.fen, undefined, opts.questions?.seen));
  return { ...a, result: {
    head: null,
    rows: explainRows(a.facts, req.move),
    text: a.text,
    lines,
    // what the shapes on the board mean; a deeper read that added nothing says why
    note: a.shapes?.length ? SHAPES_KEY
      : a.read === undefined || a.concepts ? null
      : a.read ? 'No positional idea passed the board checks.' : 'Could not read the positional ideas in the reply.',
    shapes: a.shapes?.length ? a.shapes : null,
    equal: aboutEqual(a.facts),
  } };
}

/** The plan for a plan sheet, as answer() is for a fact sheet: the plan ideas of `model`'s ideas model (a pick, see
    stepModels) checked on the board (withPlan), then its writer writes the plan from the ideas that held. With `questions` the writer finds the ideas itself. When none held the writer goes by the engine's
    lines alone; no idea list in the planner's reply throws, and the writer is never called. The text comes with its closing line (closedPlan() in
    closing.ts): beside the writer, the ideas model picks a rule line for a positional plan. Returns {text, facts,
    ideas}. The eval starts here from a saved sheet. */
export async function planAnswer(sheet: PlanFacts, llm: Llm, { model = MODEL, onStep = () => {}, questions }: PlanOptions = {}): Promise<PlanAnswer> {
  // the planner plans the best line only; the writer gets the about-as-good move for one sentence
  const { also_good = null, ...rest } = sheet;
  const by = stepModels(model);
  if (sheet.chosen && !questions) throw new Error('The plan for a chosen move needs the engine.');
  let facts: PlanSheet = { ...sheet, verified_plan_ideas: null }, ideas: PlanIdea[] = [], said: Written['held'] = [];
  if (!questions) {
    onStep('Looking for plan ideas');
    const got = await withPlan(rest, llm, by.ideas);
    // no idea held is no reason to stop: the engine's lines carry the plan
    if (!got.read) throw new Error('Could not read the plan ideas in the reply.');
    facts = { ...got.facts, also_good };
    ideas = got.ideas ?? [];
  }
  onStep('Asking the model');
  const text = await closedPlan(async () => {
    const w = await writePlan(facts, llm, by.writer, questions);
    said = w.held;
    return w.text;
  }, facts, llm, by.ideas);
  return { text, facts, ideas, shapes: planShapes(facts, questions ? said.map(c => ({ targets: targetsOf(c) })) : ideas, shown(text)) };
}

/** The Find plan task: the plan sheet and its planAnswer(), plus its result (see explainMove), whose shapes are
    planShapes(). The sheet comes from `sheet(engines, fen, history, move)`: planFacts(), or a sheetCache's plan. With `move` (SAN
    or UCI) it is the plan behind that move, whatever the engine prefers. The other `opts` go to planAnswer(). */
export async function findPlan(engines: Engines, fen: string, llm: Llm, { move, history, sheet: build = (e, at, h, m) => planFacts(e, at, NODES, h, m), ...opts }: FindPlanOptions = {}): Promise<Planned> {
  const a = await planAnswer(await build(engines, fen, history, move), llm, opts);
  const { best, also_good, side_to_move, plan_kind, top, chosen: c } = a.facts, grade = c && chosenGrade(c);
  // the other lines count for the structure's plans when they are about as good as the best one
  const evals = (top?.best_lines ?? []).map(l => parseFloat(l.eval)), near = topAsLines(fen, top).filter((_, i) => evals[0] - evals[i] < EQUAL_GAP);
  const structure = structureBox(position(fen), c ? [] : [best.line_with_evals, ...near]); // the box speaks of Stockfish's line: not the one of the player's own move
  return { ...a, result: {
    head: { label: c ? `Plan for ${c.move}` : `Plan for ${side_to_move}`, pill: c ? (goodEnough(c) ? 'Good enough' : 'Not good enough') : plan_kind === 'tactical' ? 'Tactical' : 'Positional' },
    rows: c ? [row(c.move === c.best_move ? 'best' : goodEnough(c) ? 'also' : 'compared', `your move, ${grade!.replace(' as the best move', '').replace('best move', 'best')}`, best),
      ...c.move === c.best_move ? [] : [row('best', 'engine move', { move: c.best_move, latest_sf_eval: c.best_eval })]]
      : [row('best', 'first move', best), ...also_good ? [row('also', 'about as good', also_good)] : []],
    text: a.text,
    lines: [best.line_with_evals, also_good?.line_with_evals, ...topAsLines(fen, a.facts.top, opts.questions?.seen)].filter((l): l is string => !!l),
    note: null,
    shapes: [[fen, a.shapes], ...structure?.there ?? []],
    structure,
  } };
}

/** The saved answers: the results of Explain requests, in `storage` under `answers`: [[key, result]], oldest first, at
    most ANSWERS. The key is the position's request: fen and move (see keyOf), best, depth, model and the extension's `version`, so
    each model keeps its own answer and a new release asks afresh. It does not hold the reasons sent: those change
    after every answer, and a position seen again must find its answer.
    - find(req): the result saved for `req` ({fen, move, best, history, depth, model}), or undefined. A request finds the answer
      that compares its two moves, as a sheetCache serves a sheet: with a `best`, the one saved for that best, or the
      one saved without a best whose engine move it is, whichever is the later; without one, the latest saved for any
      best.
    - save(req, a): keeps the result of explainMove()'s `a` over any old one, unless it has no text, the model declined
      or the moves are about equal (no LLM wrote that verdict: the sheet says it again). A failed save (get or set) is
      logged: it must not lose the answer just paid for. */
function savedAnswers(storage: Store, version: string) {
  const all = async () => (await storage.get('answers')).answers ?? [];
  const keys = ({ fen, move, best, history, depth, ask, model }: SavedRequest) => {
    const head = `${keyOf(fen, move, history)} | `, tail = ` | ${depth ? 'depth' : ''}${ask ? '+ask' : ''} | ${model} | ${version}`;
    return { head, tail, key: head + (best ?? '') + tail };
  };
  return {
    async find(req: SavedRequest): Promise<TaskResult | undefined> {
      const { head, tail, key } = keys(req), uci = (m: string) => sanToUci(req.fen, [m])[0];
      // a result's first row is its sheet's alternative (see explainRows)
      return (req.best
        ? (await all()).findLast(([k, r]) => k === key || k === head + tail && r.rows?.[0] && uci(r.rows[0].move) === uci(req.best!))
        : (await all()).findLast(([k]) => k.startsWith(head) && k.endsWith(tail)))?.[1];
    },
    async save(req: SavedRequest, { result, facts }: Pick<Explained, 'result' | 'facts'>) {
      if (!result.text || result.text === DECLINED || aboutEqual(facts)) return;
      const { key } = keys(req);
      try {
        await storage.set({ answers: [...(await all()).filter(([k]) => k !== key), [key, result] satisfies SavedAnswer].slice(-ANSWERS) });
      } catch (e) {
        console.error(e);
      }
    },
  };
}

/** What an answer gave as its reason: whole sentences of its first two paragraphs, up to about SAID words. The first
    sentence alone says only how bad the move is. The closing line is not part of it. */
const SAID = 60;
const opening = (text: string) => {
  const sentences = text.replace(/^\W*(?:Next time|Rule|Rule bent|Here):.*$/gm, '').trim().split(/\n\s*\n/).slice(0, 2).join(' ').replace(/\s+/g, ' ').trim().split(/(?<=[.!?]\**)\s+/);
  let said = sentences[0];
  for (const s of sentences.slice(1)) {
    if (`${said} ${s}`.split(' ').length > SAID) break;
    said += ` ${s}`;
  }
  return said;
};

/** `san`, played in `fen`, with its move number: '12. Nf3' for White, '12... Nf6' for Black. */
const moveLabel = (fen: string, san: string) => `${moveNo(position(fen))} ${san}`;

/** The reasons given in each game (a lichess game or study chapter id), in `storage` under `reasons`: [[game, entries]],
    oldest first, at most GAMES, each game's entries [{path, move, said, ideas}] its last REASONS explained moves.
    - recent(game, path): the reasons for earlier moves of `path`'s line in `game`: the entries whose path is a strict
      prefix of it, oldest first, as {move, said, ideas}. Empty when the game is unknown or has none.
    - keep(game, path, move, a): keeps the reason of a fresh answer `a` (explainMove's {text, facts, concepts}) for the
      position at `path`, under the compared move `move` (SAN or UCI; the sheet's `played` is another move when `move`
      is the better one): its opening sentences and its verified concepts' names. Nothing for an unknown game, a decline
      or an about-equal verdict. */
function gameReasons(storage: Store) {
  const all = async () => (await storage.get('reasons')).reasons ?? [];
  return {
    async recent(game: string | null, path: string): Promise<Reason[]> {
      if (!game) return [];
      const entries = (await all()).find(([g]) => g === game)?.[1] ?? [];
      return entries.filter(e => e.path !== path && path.startsWith(e.path)).map(({ move, said, ideas }) => ({ move, said, ideas }));
    },
    async keep(game: string | null, path: string, move: string, { text, facts, concepts }: Pick<Answer, 'text' | 'facts' | 'concepts'>) {
      if (!game || !text || text === DECLINED || aboutEqual(facts)) return;
      const compared = san(position(facts.fen), sanToUci(facts.fen, [move])[0]);
      const entry = { path, move: moveLabel(facts.fen, compared), said: opening(text), ideas: (concepts ?? []).map(c => c.concept) };
      const games = await all(), entries = games.find(([g]) => g === game)?.[1] ?? [];
      const kept = [...entries.filter(e => e.path !== path), entry].slice(-REASONS);
      await storage.set({ reasons: [...games.filter(([g]) => g !== game), [game, kept] satisfies [string, ReasonEntry[]]].slice(-GAMES) });
    },
  };
}

/** The position whose move is asked about when none is named: the board's, or where the line ends the one the last move was played in.
    Its `best` is named, since a missing one is no key at all once chrome has passed it on, and the board's is no move there. */
const moveOn = (now: BoardPosition): BoardPosition => (!now.next && now.last ? { ...now, ...now.last, best: now.last.best } : now);

/** One side panel's requests: Explain and Find plan, each on the lichess `board` it is handed ({read, play, tab}: a
    lichessBoard with its tab's id). `storage` keeps the saved answers and the reasons (chrome.storage.local),
    `version` is the extension's, `engines()` resolves to the started engines or throws, and `activeBoard()` to the
    board of the tab in front, or null.
    Fair play first: a request reads the board and then asks lichess, and unless lichess confirms the board's user is
    not in a game it reaches no storage, no engine and no LLM. One request at a time: one asked for while another runs
    resolves to null and does nothing. `onStep` hears each stage's name.
    - explain(board, llm, {move, depth, model, again}, {onStep, onSheet, onText}): explains `move`, or the board's next
      game move when `move` is empty, or where the line ends the move that led there: one the user just played on the
      board, a wrong try in a lesson, a game's last move (none of these: throws). A saved answer is served when there
      is one (see savedAnswers): no engine, no LLM. Else explainMove() runs on the sheets' get(), with the reasons given for earlier moves of the
      board's line in its game (see gameReasons); `onSheet(rows, lines, b)` hears the rows and lines once the sheet is
      built, `onText` the answer as it is written; the fresh answer is saved and its reason kept (a failed save is
      logged and never loses the answer). `again` is an earlier call's `again`: that request asked afresh, on the
      position it was first asked for, by the user the board shows now.
      Resolves to {result, saved, b, again, ahead}: a saved result's note says so, and `again` (null unless saved)
      asks it afresh; b is the position explained (the one before the move on the board, when that move was
      explained); `ahead` resolves once the build ahead is over.
      Then, with the request over, the sheets of the next game moves on b's line (b.ahead) are built, so a step forward
      answers without waiting for the engines: only while the board is still on b's line in the tab in front (it is
      read again: its page rule), and never once another request has started. Fail closed: an error builds nothing.
    - plan(board, llm, {model, at, own}, {onStep, onStructure}): findPlan() for the board's position; with `at` ({fen, path}, an
      about-equal verdict's position) the board goes there first. With `own`, the plan for that move, or when it is empty for the
      one explain() would take. Its plan sheet is the sheets' plan(): the builds
      ahead are stopped before its searches start, and none starts while it runs. `onStructure` hears the usual plans of the
      pawn structure right after the fair-play check: something to read while the engines run. Resolves to {result, b}.
    - punish(board, b, move): plays the losing `move` (SAN) from b's position and starts lichess's practice mode for the
      other side, once the board allows it and lichess confirms the user is not in a game. It may run beside a request.
    - stopAhead(): stops the builds ahead (another tab came to the front). */
export function panelRequests({ storage, version, engines, activeBoard }: PanelSetup) {
  const sheets = sheetCache(), answers = savedAnswers(storage, version), reasons = gameReasons(storage);
  let busy = false;
  const one = async <T>(job: () => Promise<T>): Promise<T | null> => {
    if (busy) return null;
    busy = true;
    try { return await job(); } finally { busy = false; }
  };
  const fairPlay = (user: string | undefined, onStep: OnStep) => (onStep('Checking you are not in a game'), checkNotPlaying(user));
  // the writer's questions use the engines well after the request's own check: lichess is asked again before each round of them
  const questions = (e: Engines, b: BoardPosition, onStep: OnStep) => engineQuestions(e, b.fen, { history: b.history,
    before: async () => { await checkNotPlaying(b.user); await sheets.stop(); }, onAsk: q => onStep(`Asking Stockfish: ${q}`) });
  const started = (onStep: OnStep) => (onStep('Starting Stockfish'), engines());
  const buildAhead = async (board: PanelBoard, b: BoardPosition) => {
    const now = await activeBoard();
    if (now?.tab !== board.tab) return;
    const { user, path, fen } = await now.read();
    // the board must still be on b's line (b, or one of b.ahead): another game or chapter, or an old saved b, builds nothing
    if (![b, ...b.ahead].some(a => a.path === path && a.fen === fen)) return;
    const e = await engines();
    if (busy) return; // a request started meanwhile: the builds ahead belong to the pause after a request, not to one under way
    await sheets.prepare(e, user, b.ahead.filter(a => a.path.startsWith(path)));
  };
  return {
    stopAhead: () => sheets.stop(),
    async punish(board: PanelBoard, b: BoardPosition, move: string) {
      const { practice, user } = await board.read();
      if (!practice) throw new Error('Lichess has no practice mode here. Use its analysis board or a finished game, not a study.');
      await checkNotPlaying(user);
      await board.punish(b.fen, b.path, sanToUci(b.fen, [move])[0]);
    },
    async explain(board: PanelBoard, llm: Llm, { move, depth, ask, model = MODEL, again = null }: ExplainAsk, { onStep = () => {}, onSheet, onText }: ExplainHooks = {}): Promise<ExplainGot | null> {
      const got = await one(async () => {
        // the board is read either way, so its page rule and the logged-in user are the current ones
        const now = await board.read();
        const at = move ? now : moveOn(now);
        // move! : checked on the next line
        const asked: Again = again ? { ...again, b: { ...again.b, user: now.user } } : { b: at, move: (move || at.next)!, depth, ...ask && { ask }, model };
        if (!asked.move) throw new Error('No move to explain here. Play one on the board, or type one to compare with.');
        const { b } = asked, req = { fen: b.fen, move: asked.move, best: b.best, history: b.history, depth: asked.depth, ask: asked.ask, model: asked.model };
        await fairPlay(b.user, onStep);
        const saved = !again && await answers.find(req);
        if (saved) return { result: { ...saved, note: [saved.note, 'Saved answer.'].filter(Boolean).join(' ') }, saved: true, b, again: asked };
        const recent = await reasons.recent(b.game, b.path);
        const e = await started(onStep);
        onStep(`Analysing ${asked.move}`);
        const a = await explainMove(e, req, llm, { depth: asked.depth, model: asked.model,
          questions: asked.ask ? questions(e, b, onStep) : undefined, recent, sheet: sheets.get, onStep, onText, onSheet: onSheet && ((rows, lines) => onSheet(rows, lines, b)) });
        await answers.save(req, a);
        await reasons.keep(b.game, b.path, asked.move, a).catch(console.error);
        return { result: a.result, saved: false, b, again: null };
      });
      // only now, with the request over: a build ahead never starts while one runs
      return got && { ...got, ahead: buildAhead(board, got.b).catch(() => {}) };
    },
    plan: (board: PanelBoard, llm: Llm, { model, ask, at = null, own }: PlanAsk, { onStep = () => {}, onStructure }: PlanHooks = {}): Promise<PlanGot | null> => one(async () => {
      if (at) await board.play(at.fen, at.path, []);
      const now = await board.read(), b = own === '' ? moveOn(now) : now, move = own === '' ? b.next : own;
      if (own !== undefined && !move) throw new Error('No move to plan for here. Play one on the board, or type one.');
      await fairPlay(b.user, onStep);
      const structure = onStructure && structureBox(position(b.fen));
      if (structure) onStructure(structure, b);
      const e = await started(onStep);
      onStep(move ? `Analysing ${move}` : "Finding the engine's plan");
      // the plan for a move of the player's own is always played out with the engine first
      const { result } = await findPlan(e, b.fen, llm, { move, model, onStep, history: b.history, sheet: sheets.plan, questions: ask || move ? questions(e, b, onStep) : undefined }); // its searches never run beside a build ahead
      return { result, b };
    }),
  };
}
