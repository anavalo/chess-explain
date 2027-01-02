import { isOpenRouter, llmWith, sanToUci, startEngines, uciEngine } from './explain.ts';
import { panelRequests } from './request.ts';
import { boardHold } from './hold.ts';
import { inTab, lichessBoard } from './lichess.ts';
import { dress, linkMoves, md } from './md.ts';
import { winChance } from './writer.ts';
import { pawnDiagram } from './diagram.ts';
import type { Llm } from './explain.ts';
import type { Again, ExplainGot, PlanGot, ResultRow, TaskResult } from './request.ts';
import type { View } from './hold.ts';
import type { StructureBox } from './structures.ts';
import type { BoardPosition, BoardShapes, TabBoard } from './lichess.ts';

// Each view (Explain, Plan) keeps its own answer; `out` is the one the running request writes to.
const outs = { explain: document.getElementById('out-explain')!, plan: document.getElementById('out-plan')! };
let out = outs.explain;

// Both Stockfish builds run as Web Workers for as long as the panel is open. Their threads need
// SharedArrayBuffer, so the panel must be cross-origin isolated (the manifest's COOP/COEP keys).
// Without it the engines hang without any error, so they are not started at all.
// A crashed worker never answers again: its engine is told, and rejects every request from then on.
const engines = crossOriginIsolated && startEngines(path => {
  const w = new Worker(path);
  const e = uciEngine(line => w.postMessage(line));
  w.onmessage = m => e.onLine(m.data);
  w.onerror = m => e.fail(new Error(`Stockfish crashed (${m.message}). Close and reopen the panel.`));
  return e;
});
if (engines) engines.catch(() => {}); // a crash while starting is reported by the request that needs the engines
const keyInput = document.querySelector<HTMLInputElement>('#key')!;
const settings = document.getElementById('settings')!, gear = document.getElementById('gear')!;
const showSettings = (open: HTMLElement['hidden']) => {
  settings.hidden = !open;
  gear.setAttribute('aria-expanded', String(open));
};
gear.onclick = () => showSettings(settings.hidden);

// the model is a setting too: a pick is one model for every call of a request, or one for the ideas call and one for
// the writer (see stepModels). Each company has its own picks, the first of them its default, and its own saved one.
const picks = [...document.querySelectorAll<HTMLInputElement>('input[name="model"]')];
const model = () => picks.find(p => p.checked)!.value;
const offered = () => picks.filter(p => !!p.closest('.router') === document.body.classList.contains('openrouter'));

// The key lives in chrome.storage.local (this profile only, never synced) and goes only to openrouter.ai or
// api.anthropic.com (see isOpenRouter). The picker shows that company's picks, on the one saved for it. A pick saved
// with Opus 5.5 moves to Opus 5.6, which took its place at the same price; one no longer offered becomes the default.
async function showKeyStatus() {
  const { apiKey, model: saved, routerModel } = await chrome.storage.local.get<{ apiKey?: string; model?: string; routerModel?: string }>(['apiKey', 'model', 'routerModel']);
  const status = document.getElementById('key-status')!;
  const router = isOpenRouter(apiKey ?? '');
  status.textContent = apiKey ? `${router ? 'OpenRouter' : 'saved'} …${apiKey.slice(-4)}` : 'not set';
  status.classList.toggle('ok', !!apiKey);
  keyInput.placeholder = apiKey ? 'New key' : 'sk-ant-... or sk-or-...';
  document.body.classList.toggle('no-key', !apiKey);
  document.body.classList.toggle('openrouter', router);
  const pick = router ? routerModel : saved?.replace('claude-opus-5-5', 'claude-opus-5-6');
  (offered().find(p => p.value === pick) ?? offered()[0]).checked = true;
  showSettings(!apiKey);
  return apiKey;
}

document.getElementById('key-form')!.onsubmit = async e => {
  e.preventDefault();
  const apiKey = keyInput.value.trim();
  if (apiKey) await chrome.storage.local.set({ apiKey }); // the field is blank after a save: Save then only closes the settings
  keyInput.value = '';
  await showKeyStatus();
  if (isOpenRouter(apiKey)) showSettings(true); // its picks have only just appeared
};
document.getElementById('key-remove')!.onclick = async () => {
  await chrome.storage.local.remove('apiKey');
  await showKeyStatus();
  keyInput.focus(); // the button is gone
};
showKeyStatus();
settings.onchange = e => e.target instanceof HTMLInputElement && e.target.name === 'model'
  && chrome.storage.local.set({ [e.target.closest('.router') ? 'routerModel' : 'model']: e.target.value });
// Ask Stockfish: the writer may put questions to the engine before it writes (see questions.ts). Off unless turned on,
// remembered like the model. One setting, with a switch in each view.
let ask = false;
const switches = [...document.querySelectorAll<HTMLInputElement>('input[name="ask"]')];
const setAsk = (on: boolean) => { ask = on; for (const s of switches) s.checked = on; };
chrome.storage.local.get<{ ask?: boolean }>('ask').then(({ ask: on }) => setAsk(!!on));
for (const s of switches) s.onchange = () => { setAsk(s.checked); chrome.storage.local.set({ ask }); };
// One request at a time: while one runs, every button that starts one is off, a saved answer's Ask again too. Only
// aria-disabled (run() ignores the click): a disabled button would lose the keyboard focus.
let busy = false;
const setBusy = (on: boolean) => {
  busy = on;
  for (const b of document.querySelectorAll('#go, #plan, .again')) b.setAttribute('aria-disabled', String(on));
};
// what a screen reader hears: each stage once, then that the result is there (never the seconds or the streamed text)
const say = (text: string) => { document.getElementById('said')!.textContent = text; };
const moveBox = document.querySelector<HTMLInputElement>('#move')!;

// Builds an element; `html` is only ever our own markup or md() output, which escapes the model's text.
function el(tag: string, cls: string, { text, html }: { text?: string; html?: string } = {}, parent: HTMLElement = out) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (html !== undefined) e.innerHTML = html;
  parent.append(e);
  return e;
}

/** Shows an error over what `parent` holds, in place of the last one. */
function error(text: string, parent: HTMLElement = out) {
  parent.querySelector('.error')?.remove();
  const e = el('div', 'card error', { text }, parent);
  e.role = 'alert';
  parent.prepend(e);
  e.scrollIntoView({ block: 'nearest' }); // the click that failed may be far down the text
}

// a spinner whose label counts the seconds; returns {set(stage), done()}
function spinner(stage = '') {
  const status = el('div', 'status');
  el('div', 'spinner', {}, status);
  const label = el('span', '', { text: `${stage}…` }, status);
  const started = Date.now();
  const tick = () => (label.textContent = `${stage}… ${Math.round((Date.now() - started) / 1000)} s`);
  const timer = setInterval(tick, 1000);
  return { set: (s: string) => ((stage = s), tick()), done: () => { clearInterval(timer); status.remove(); } };
}

/** Marks the move link whose line is on the board, the only one in the panel; none: no link is marked. */
function mark(link?: Element) {
  document.querySelector('[aria-current]')?.removeAttribute('aria-current');
  link?.setAttribute('aria-current', 'true');
}

/** Draws the request's view again with `draw`: the marked link stays marked (an answer only grows, so it keeps its place). */
function redraw(draw: () => void) {
  const links = () => [...out.querySelectorAll('a[data-line]')], at = links().findIndex(a => a.ariaCurrent);
  draw();
  if (at >= 0) mark(links()[at]);
}

/** The player hunts on `board` for the reply that punishes the compared move (see punish): what names it, the explanation,
    its shapes on the board and lichess's move list, stays hidden until the player shows it or goes back to the position
    (null). */
async function hunt(board: TabBoard | null) {
  const from = document.activeElement?.closest(board ? '.punish' : '.hunt'); // the clicked button hides
  outs.explain.classList.toggle('hunting', !!board);
  if (from) focusOn(board ? '.hunt' : '.answer');
  await hold.hunt(board);
}
/** Puts the focus on a box of the Explain view, not on a button in it: a second Enter must not press that. */
function focusOn(box: string) {
  const e = outs.explain.querySelector<HTMLElement>(box);
  if (e) e.tabIndex = -1;
  e?.focus();
}

/** Plays the losing move `san` from b's position on the lichess board and hands the player the other side. */
async function punish(area: HTMLElement, b: BoardPosition, san: string) {
  mark();
  try {
    const board = await activeBoard();
    if (!board) throw new Error('Switch to the lichess tab to play it.');
    await hunt(board); // before the move is on the board: its shapes show the reply
    await requests.punish(board, b, san);
    area.querySelector('.error')?.remove();
    say('Your move on the lichess board.');
  } catch (e) {
    console.error(e);
    await hunt(null);
    error((e as Error).message, area);
  }
}

/** Plays `sans` from b's position on the lichess board and marks `link`, the clicked move of the answer in `area`; none:
    the board goes back to that position. An error shows in `area`. */
async function playOn(area: HTMLElement, b: BoardPosition, sans: string[] = [], link?: HTMLElement) {
  mark(link); // before the wait: a redraw may replace the link meanwhile
  try {
    const board = await activeBoard();
    if (!board) throw new Error('Switch to the lichess tab to play the line.');
    await board.play(b.fen, b.path, sanToUci(b.fen, sans));
    await hunt(null); // that ended the practice
    area.querySelector('.error')?.remove();
  } catch (e) {
    console.error(e);
    mark();
    error((e as Error).message, area);
  }
}

/** An answer's HTML: its moves as links (see linkMoves), dressed for the panel; `plan`: its first list is the steps of a plan. */
const answerHtml = (text: string, lines: string[], plan = false) => linkMoves(dress(md(text), plan), lines);

/** The answer, returned; a move link in it plays its line (one of `lines`, from b's position) on the lichess board. `cls`
    adds a class: the pawn structure's box is such a text too. */
function answerText(text: string, lines: string[], b: BoardPosition, { cls = '', plan = false } = {}) {
  const area = out, answer = el('div', `answer ${cls}`.trim(), { html: answerHtml(text, lines, plan) });
  answer.onclick = e => {
    const a = e.target instanceof Element && e.target.closest<HTMLElement>('a[data-line]');
    if (!a) return;
    e.preventDefault();
    playOn(area, b, a.dataset.line!.split(' '), a);
  };
  return answer;
}

/** The winning chances of an eval as the rows show it ("+0.35", "mates in 3"), in percent, for the length of its bar. */
const winning = (shown: string) => (shown.startsWith('mates') ? 100 : shown.startsWith('gets') ? 0 : Math.round(winChance(parseFloat(shown) * 100)));

/** The moves: which position the result is for, with the way back to it, then a task result's rows (see explainMove). */
function moveRows(result: { head?: TaskResult['head']; rows: ResultRow[] }, b: BoardPosition) {
  const area = out, moves = el('div', 'card moves'), head = el('div', 'head', {}, moves);
  const [, side, , , , no] = b.fen.split(' ');
  if (result.head) {
    const { label, pill } = result.head;
    el('h2', '', { text: label }, head);
    el('span', `pill ${pill === 'Good enough' ? 'good' : pill === 'Not good enough' ? 'bad' : ''}`.trim(), { text: pill }, head);
    el('i', '', {}, head); // the rest on a second line
  }
  el('span', '', { text: `Move ${no}, ${side === 'w' ? 'White' : 'Black'} to play` }, head);
  el('button', 'link', { text: 'Back to position' }, head).onclick = () => playOn(area, b);
  for (const m of result.rows) {
    const row = el('div', `move ${m.kind}`, {}, moves);
    el('b', '', { text: m.move }, row);
    el('small', '', { text: m.label }, row);
    el('span', 'eval', { text: m.eval }, row);
    el('div', 'chance', {}, row).style.setProperty('--win', `${winning(m.eval)}%`);
  }
  const bad = b.practice && result.rows.find(m => m.punish);
  if (!bad) return;
  el('button', 'quiet punish', { text: `Punish ${bad.move} yourself` }).onclick = () => punish(area, b, bad.move);
  const card = el('div', 'card hunt');
  el('p', '', { text: `You have ${side === 'w' ? 'Black' : 'White'} now. Find the reply that punishes ${bad.move} and play on: lichess's engine plays the other side and grades your moves. The explanation and lichess's move list are hidden.` }, card);
  el('button', 'link', { text: 'Show the explanation' }, card).onclick = () => hunt(null);
}

/** Shows a task's result (see explainMove) for the position `b`: every word in it comes from the task. */
function render(result: TaskResult, b: BoardPosition) {
  moveRows(result, b);
  answerText(result.text, result.lines, b, { plan: !!result.head && result.head.pill !== 'Not good enough' });
  if (result.note) el('p', 'note', { text: `${result.note} ` });
}

/** The pawn structure's box: its text (see answerText), then a button that draws the structure on `board` with `shapes`,
    the plan's own. `shown.on` keeps the button's state from the box shown while the engines run to the plan's. */
function structureCard(box: StructureBox, lines: string[], b: BoardPosition, board: TabBoard, shapes: BoardShapes, shown: { on: boolean }) {
  const area = out, card = answerText(box.text, lines, b, { cls: 'card structure' });
  if (!box.shapes.length) return;
  card.insertAdjacentHTML('afterbegin', pawnDiagram(...box.shapes[0], b.fen.split(' ')[1] === 'b'));
  const foot = el('p', 'foot', {}, card), button = el('button', 'link', {}, foot), key = el('small', '', { text: 'Circles: the pawns that make this structure. Arrows: pawn breaks still possible.' }, foot);
  const draw = () => {
    button.textContent = shown.on ? 'Hide it on the board' : 'Show it on the board';
    key.hidden = !shown.on;
    return hold.draw('plan', board, [...shapes, ...shown.on ? box.shapes : []]);
  };
  button.onclick = async () => {
    shown.on = !shown.on;
    if (shown.on) await playOn(area, b); // the board may be further down a line
    await draw();
  };
  return draw();
}

/** The lichess board of the active tab, with its `tab` id; null when that tab is not lichess. */
const activeBoard = async (): Promise<TabBoard | null> => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.url?.startsWith('https://lichess.org/') ? { ...lichessBoard(inTab(tab.id!)), tab: tab.id! } : null;
};

// The views: Explain and Plan. What they draw and hide on the lichess board goes through `hold`.
const view = () => document.querySelector<HTMLInputElement>('input[name="view"]:checked')!.value as View;
const hold = boardHold({ view, activeBoard, connect: () => chrome.runtime.connect({ name: 'panel' }) });
document.getElementById('view')!.onchange = () => {
  for (const s of document.querySelectorAll<HTMLElement>('[data-view]')) s.hidden = s.dataset.view !== view();
  hold.viewChanged();
};

/** The engines once they have started; throws when they cannot. */
async function ready() {
  if (!engines) throw new Error('Stockfish cannot start: the panel is not cross-origin isolated. Reload the extension at chrome://extensions.');
  return Promise.race([engines, new Promise<never>((_, fail) =>
    setTimeout(() => fail(new Error('Stockfish did not start within 30 s.')), 30_000))]);
}

/** A spinner whose stages are also logged in the console, with the seconds since it started. */
function staged() {
  const s = spinner(), started = Date.now();
  const log = (stage: string) => console.log(`${((Date.now() - started) / 1000).toFixed(1)} s: ${stage}`);
  return { step: (stage: string) => (log(stage), say(stage), s.set(stage)), done: () => (log('done'), s.done()) };
}

// This panel's requests (see panelRequests): Explain and Find plan, the fact sheets they build and those of the next
// moves, built while the user reads. Another tab stops a build under way. Closing the panel ends them all.
const requests = panelRequests({ storage: chrome.storage.local, version: chrome.runtime.getManifest().version, engines: ready, activeBoard });
chrome.tabs.onActivated.addListener(() => requests.stopAhead());

/** Explain for the board's position, or `again`: a saved answer's request (see panelRequests), asked afresh. */
async function explain(llm: Llm, board: TabBoard, again?: Again | null) {
  // a saved answer waits on the fair-play check alone, the first stage of every request
  const s = staged();
  // a new one shows its moves once the sheet is built, then the answer as it is written (redrawn once a frame at most)
  let card: HTMLElement, lines: string[], text: string | null = null, frame = 0;
  const onSheet = (rows: ResultRow[], l: string[], b: BoardPosition) => { moveRows({ rows }, b); lines = l; card = answerText('', lines, b); };
  const onText = (t: string) => {
    if (text === null) s.step('Writing');
    text = t;
    frame ||= requestAnimationFrame(() => { frame = 0; redraw(() => (card.innerHTML = answerHtml(text!, lines))); });
  };
  const typed = moveBox.value;
  let got: ExplainGot | null;
  try {
    // Ask again repeats its request, but a key saved since may be from a company that does not offer its model
    got = await requests.explain(board, llm, { move: typed.trim(), depth: true, ask, model: model(), again: again && { ...again, model: offered().some(p => p.value === again.model) ? again.model : model() } },
      { onStep: s.step, onSheet, onText });
  } finally {
    s.done();
  }
  if (!got) return;
  const { result, b } = got;
  const onCard = document.activeElement?.closest('.hunt');
  redraw(() => {
    out.replaceChildren();
    render(result, b);
  });
  if (onCard) focusOn('.hunt');
  say('Answer ready.');
  await hold.draw('explain', board, result.shapes);
  // a typed move is asked about once: left in the box, it would also be the next position's compared move
  if (!again && moveBox.value === typed) moveBox.value = '';
  // a saved answer always has a note, which says so
  if (got.again) el('button', 'link again', { text: 'Ask again' }, out.querySelector<HTMLElement>('.note')!).onclick = () => run((l, bd) => explain(l, bd, got!.again), 'explain');
  // about equal: no reason to give, but a plan for the position may say what to aim at. Asked only on this click.
  if (result.equal) {
    const offer = (text: string, own?: string) => {
      el('button', 'quiet again', { text }).onclick = () => {
        if (busy) return;
        document.querySelector<HTMLInputElement>('input[name="view"][value="plan"]')!.click();
        document.querySelector<HTMLInputElement>(`input[name="for"][value="${own ? 'own' : 'best'}"]`)!.click();
        run((l, bd) => plan(l, bd, { at: b, own }), 'plan');
      };
    };
    offer('Find a plan for this position');
    // the move asked about: the second row, unless it is the better of the two (see explainRows)
    const { move } = result.rows.find(r => r.label.startsWith('compared')) ?? result.rows[1];
    offer(`Find a plan for ${move}`, move);
  }
}

/** Find plan for the board's position, or for `at`, an about-equal verdict's position: the board goes there first. `own`: the plan
    for that move, or for the board's when it is empty. */
async function plan(llm: Llm, board: TabBoard, { at, own }: { at?: BoardPosition; own?: string } = {}) {
  const s = staged(), shown = { on: false };
  let got: PlanGot | null;
  try {
    got = await requests.plan(board, llm, { model: model(), ask, at, own }, { onStep: s.step, onStructure: (box, b) => structureCard(box, [], b, board, [], shown) });
  } finally {
    s.done();
  }
  if (!got) return;
  out.replaceChildren();
  const { result, b } = got, shapes = result.shapes ?? [];
  render(result, b);
  say('Plan ready.');
  await (result.structure && structureCard(result.structure, result.lines, b, board, shapes, shown) || hold.draw('plan', board, shapes));
}

/** One request at a time: Explain or Find plan, each in its own view (`name`). With a key and a lichess board in front,
    it clears that view's last answer first, and its shapes on the board. */
async function run(task: (llm: Llm, board: TabBoard) => Promise<void>, name: View) {
  if (busy) return;
  setBusy(true);
  out = outs[name];
  try {
    const apiKey = await showKeyStatus();
    if (!apiKey) return error('Set your API key first (above).');
    const board = await activeBoard();
    if (!board) return error('Open a lichess analysis board.');
    if (out.contains(document.activeElement)) document.getElementById(name === 'plan' ? 'plan' : 'go')!.focus(); // Ask again goes
    out.replaceChildren();
    document.querySelector<HTMLElement>(`[data-view="${name}"] .hint`)!.hidden = true; // read once: from here on, results
    if (name === 'explain') hunt(null);
    await hold.draw(name, board, null);
    await task(llmWith(apiKey), board);
  } catch (e) {
    console.error(e);
    if (!hold.hunting || name === 'plan') out.replaceChildren(...out.querySelectorAll('.structure')); // the player still needs the way back, and the usual plans hold without the engine's
    error((e as Error).message);
  } finally {
    setBusy(false);
  }
}

document.getElementById('form')!.onsubmit = e => {
  e.preventDefault();
  run(explain, 'explain');
};
// Plan has two questions, the best plan or one for the player's own move, and one button for both
const planForm = document.querySelector<HTMLFormElement>('#plan-form')!, ownBox = document.querySelector<HTMLInputElement>('#own')!;
planForm.onchange = e => {
  if (!(e.target instanceof HTMLInputElement) || e.target.name !== 'for') return;
  planForm.closest('section')!.classList.toggle('own', e.target.value === 'own');
};
planForm.onsubmit = e => {
  e.preventDefault();
  if (planForm.querySelector<HTMLInputElement>('input[name="for"]:checked')!.value === 'best') return run(plan, 'plan');
  const own = ownBox.value.trim();
  run(async (l, bd) => { await plan(l, bd, { own }); if (ownBox.value.trim() === own) ownBox.value = ''; }, 'plan'); // asked about once, as in Explain
};
