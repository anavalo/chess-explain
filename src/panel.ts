import { isOpenRouter, llmWith, sanToUci, startEngines, uciEngine } from './explain.ts';
import { panelRequests } from './request.ts';
import { inTab, lichessBoard } from './lichess.ts';
import { linkMoves, md } from './md.ts';
import type { Llm } from './explain.ts';
import type { Again, ExplainGot, PlanGot, ResultRow, TaskResult } from './request.ts';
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
// positional depth: before the answer, the picked model proposes positional ideas, the board checks them, and the
// answer is written with the ideas that held. One more call; on unless turned off, remembered like the model.
const deep = document.querySelector<HTMLInputElement>('#deep')!;
chrome.storage.local.get<{ deep?: boolean }>('deep').then(({ deep: on }) => (deep.checked = on !== false));
deep.onchange = () => chrome.storage.local.set({ deep: deep.checked });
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

/** The player is hunting for the reply that punishes the compared move (see punish): what names it, the explanation, its
    shapes on the board and lichess's move list, stays hidden until the player shows it or goes back to the position. */
let hunting = false, hid: TabBoard | null = null; // the board whose move list is hidden
async function hunt(on: boolean) {
  if (hunting === on) return;
  const from = document.activeElement?.closest(on ? '.punish' : '.hunt'); // the clicked button hides
  hunting = on;
  outs.explain.classList.toggle('hunting', on);
  if (from) focusOn(on ? '.hunt' : '.answer');
  const board = on ? await activeBoard() : hid;
  hid = on ? board : null;
  await syncShapes();
  await board?.hide(on).catch(console.error);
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
    await hunt(true); // before the move is on the board: its shapes show the reply
    await requests.punish(board, b, san);
    area.querySelector('.error')?.remove();
    say('Your move on the lichess board.');
  } catch (e) {
    console.error(e);
    await hunt(false);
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
    await hunt(false); // that ended the practice
    area.querySelector('.error')?.remove();
  } catch (e) {
    console.error(e);
    mark();
    error((e as Error).message, area);
  }
}

/** The answer, returned; a move link in it plays its line (one of `lines`, from b's position) on the lichess board. `cls`
    adds a class: the pawn structure's plans are such a text too, in a box of their own. */
function answerText(text: string, lines: string[], b: BoardPosition, cls = '') {
  const area = out, answer = el('div', `answer ${cls}`.trim(), { html: linkMoves(md(text), lines) });
  answer.onclick = e => {
    const a = e.target instanceof Element && e.target.closest<HTMLElement>('a[data-line]');
    if (!a) return;
    e.preventDefault();
    playOn(area, b, a.dataset.line!.split(' '), a);
  };
  return answer;
}

/** The moves: which position the result is for, with the way back to it, then a task result's rows (see explainMove). */
function moveRows(result: { head?: TaskResult['head']; rows: ResultRow[] }, b: BoardPosition) {
  const area = out, moves = el('div', 'moves'), head = el('div', 'head', {}, moves);
  const [, side, , , , no] = b.fen.split(' ');
  el('span', '', { text: result.head ? `${result.head.label}, move ${no} · ${result.head.pill}` : `Move ${no}, ${side === 'w' ? 'White' : 'Black'} to play` }, head);
  el('button', 'link', { text: 'Back to position' }, head).onclick = () => playOn(area, b);
  for (const m of result.rows) {
    const row = el('div', `move ${m.kind}`, {}, moves);
    el('span', '', { text: m.move }, row);
    el('small', '', { text: m.label }, row);
    el('span', 'eval', { text: m.eval }, row);
  }
  const bad = b.practice && result.rows.find(m => m.punish);
  if (!bad) return;
  el('button', 'quiet punish', { text: `Punish ${bad.move} yourself` }).onclick = () => punish(area, b, bad.move);
  const card = el('div', 'card hunt');
  el('p', '', { text: `You have ${side === 'w' ? 'Black' : 'White'} now. Find the reply that punishes ${bad.move} and play on: lichess's engine plays the other side and grades your moves. The explanation and lichess's move list are hidden.` }, card);
  el('button', 'link', { text: 'Show the explanation' }, card).onclick = () => hunt(false);
}

/** Shows a task's result (see explainMove) for the position `b`: every word in it comes from the task. */
function render(result: TaskResult, b: BoardPosition) {
  moveRows(result, b);
  answerText(result.text, result.lines, b);
  if (result.note) el('p', 'note', { text: `${result.note} ` });
  if (result.structure) answerText(result.structure, result.lines, b, 'card structure');
}

/** The lichess board of the active tab, with its `tab` id; null when that tab is not lichess. */
const activeBoard = async (): Promise<TabBoard | null> => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.url?.startsWith('https://lichess.org/') ? { ...lichessBoard(inTab(tab.id!)), tab: tab.id! } : null;
};

// The views: Explain and Plan. A view's board shapes are drawn only while it shows, on the board its answer was asked
// for: another tab may be the active one by the time the answer arrives. `lit` is the board drawn on.
type View = 'explain' | 'plan';
const view = () => document.querySelector<HTMLInputElement>('input[name="view"]:checked')!.value as View;
const shapes: Record<View, { on: TabBoard; shapes: BoardShapes } | null> = { explain: null, plan: null };
let lit: TabBoard | null = null, port: chrome.runtime.Port | null = null;
/** Tells the background which tab is drawn on or has its move list hidden: it undoes that when this port closes, i.e.
    when the panel closes. Chrome also stops an idle background after 30 s, which closes the port: then connect again. */
function hold() {
  const held = lit ?? hid;
  if (!port) {
    if (!held) return;
    port = chrome.runtime.connect({ name: 'panel' });
    port.onDisconnect.addListener(() => { port = null; hold(); });
  }
  port.postMessage(held?.tab ?? null);
}
async function syncShapes() {
  const now = hunting && view() === 'explain' ? null : shapes[view()], old = lit;
  lit = now && now.on;
  hold();
  // nothing drawn by this panel: what an earlier one left on the board in front goes too
  if (!now) await (old ?? await activeBoard())?.clear().catch(console.error);
  else if (old && old.tab !== now.on.tab) await old.clear().catch(console.error);
  if (now) await now.on.draw(now.shapes).catch(console.error);
}
document.getElementById('view')!.onchange = () => {
  for (const s of document.querySelectorAll<HTMLElement>('[data-view]')) s.hidden = s.dataset.view !== view();
  syncShapes();
};

/** Draws a result's shapes on the board it was asked for, once its view shows. */
function show(name: View, on: TabBoard, result: TaskResult) {
  shapes[name] = result.shapes && { on, shapes: result.shapes };
  return syncShapes();
}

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
    frame ||= requestAnimationFrame(() => { frame = 0; redraw(() => (card.innerHTML = linkMoves(md(text!), lines))); });
  };
  const typed = moveBox.value;
  let got: ExplainGot | null;
  try {
    // Ask again repeats its request, but a key saved since may be from a company that does not offer its model
    got = await requests.explain(board, llm, { move: typed.trim(), depth: deep.checked, model: model(), again: again && { ...again, model: offered().some(p => p.value === again.model) ? again.model : model() } },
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
  await show('explain', board, result);
  // a typed move is asked about once: left in the box, it would also be the next position's compared move
  if (!again && moveBox.value === typed) moveBox.value = '';
  // a saved answer always has a note, which says so
  if (got.again) el('button', 'link again', { text: 'Ask again' }, out.querySelector<HTMLElement>('.note')!).onclick = () => run((l, bd) => explain(l, bd, got!.again), 'explain');
  // about equal: no reason to give, but a plan for the position may say what to aim at. Asked only on this click.
  if (result.equal) {
    el('button', 'quiet again', { text: 'Find a plan for this position' }).onclick = () => {
      if (busy) return;
      document.querySelector<HTMLInputElement>('input[name="view"][value="plan"]')!.click();
      run((l, bd) => plan(l, bd, b), 'plan');
    };
  }
}

/** Find plan for the board's position, or for `at`, an about-equal verdict's position: the board goes there first. */
async function plan(llm: Llm, board: TabBoard, at?: BoardPosition) {
  const s = staged();
  let got: PlanGot | null;
  try {
    got = await requests.plan(board, llm, { model: model(), at }, { onStep: s.step, onStructure: (text, b) => answerText(text, [], b, 'card structure') });
  } finally {
    s.done();
  }
  if (!got) return;
  out.replaceChildren();
  render(got.result, got.b);
  say('Plan ready.');
  await show('plan', board, got.result);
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
    shapes[name] = null;
    if (name === 'explain') hunt(false);
    await syncShapes();
    await task(llmWith(apiKey), board);
  } catch (e) {
    console.error(e);
    if (!hunting || name === 'plan') out.replaceChildren(...out.querySelectorAll('.structure')); // the player still needs the way back, and the usual plans hold without the engine's
    error((e as Error).message);
  } finally {
    setBusy(false);
  }
}

document.getElementById('form')!.onsubmit = e => {
  e.preventDefault();
  run(explain, 'explain');
};
document.getElementById('plan')!.onclick = () => run(plan, 'plan');
