// Minimal markdown for the model's answers: paragraphs, - / 1. lists, # headings, **bold**, *italic*, `code`.
// HTML is escaped first, so the only tags in the output are the ones added here. The closing line (see closing.ts) is a
// paragraph of its own, class "closing", its leads in bold however they were written. What follows the MORE line is folded.
import { linePlies } from './explain.ts';
import { MORE, shown } from './prompt.ts';
import type { LinePly } from './explain.ts';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const CLOSING = /^\**(?:Next time|Rule(?: bent)?)\**:/, LEAD = /^\**(Next time|Rule(?: bent)?|Here)\**:\**/;

export function md(text: string): string {
  const first = shown(text), rest = text.slice(first.length).trim().split('\n').slice(1).join('\n');
  return block(first) + (rest.trim() && `<details><summary>${MORE}</summary>${block(rest)}</details>`);
}

function block(text: string): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, c => ESC[c]);
  const inline = (s: string) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  const html: string[] = [];
  let para: string[] = [], list: { tag: 'ul' | 'ol'; items: string[] } | null = null;
  const flush = () => {
    if (CLOSING.test(para[0])) html.push(`<p class="closing">${para.map(l => inline(l.replace(/^\*\*([^*]+)\*\*$/, '$1').replace(LEAD, '**$1:**'))).join('<br>')}</p>`);
    else if (para.length) html.push(`<p>${para.map(inline).join('<br>')}</p>`);
    if (list) html.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    para = [];
    list = null;
  };
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*(?:([-*•])|\d+[.)])\s+(.*)$/);
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (!line.trim()) flush();
    else if (CLOSING.test(line)) { flush(); para.push(line); }
    else if (heading) { flush(); html.push(`<h3>${inline(heading[1])}</h3>`); }
    else if (item) {
      const tag = item[1] ? 'ul' : 'ol';
      if (para.length || (list && list.tag !== tag)) flush();
      list ??= { tag, items: [] };
      list.items.push(item[2]);
    } else if (list) list.items[list.items.length - 1] += ' ' + line.trim();  // wrapped list item
    else para.push(line);
  }
  flush();
  return html.join('');
}

/** md() output with classes for the look of an answer: "lead", a whole first sentence in bold, on its own line whatever follows it;
    "price", the last word on a chosen move; and, where the answer is a `plan`, "steps", its first list. */
export function dress(html: string, plan = false): string {
  const led = html.replace(/^<p><strong>((?:(?!<\/strong>).)+[.!?:])<\/strong>\s*/, '<p class="lead">$1</p><p>').replace('<p></p>', '')
    .replace(/<p>(?=<strong>The price:?<\/strong>)/, '<p class="price">');
  return plan ? led.replace(/<([uo]l)>/, '<$1 class="steps">') : led;
}

const NO = String.raw`\d+\.(?:\.\.)?`; // '15.' or '14...'
const SAN = String.raw`(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?|O-O(?:-O)?)[+#]?`;
const RUN = new RegExp(String.raw`(?<![\w.])${NO}${SAN}(?:\s+(?:${NO})?${SAN})*(?![\w-])`, 'g');
const TOKEN = new RegExp(`(${NO})?(${SAN})`, 'g');

type Ply = Pick<LinePly, 'no' | 'san'>;

/** Marks the numbered variations in md() output ("14...Rfe8 15.Nbd2 Ne7"): each move becomes a link whose data-line
    holds the SAN moves from the explained position through it. `lines` are line_with_evals strings from that position.
    A move is linked only when the lines give it one history; the moves after it in its run count too (both lines may
    hold 12...Qa8, only one 12...Qa8 13.Qc2). A line without evals is one of the writer's extra lines (topAsLines() in
    request.ts): it counts only for a move that no line with evals gives. */
export function linkMoves(html: string, lines: string[]): string {
  // every line as [{no, san}]; a "Why X fails:" line branches off its main line at its first move, or goes on from its
  // end when the main line stops before that move
  const extra = new Set<Ply[]>(), vars = lines.filter(Boolean).flatMap(text => {
    const [main, ...whys] = linePlies(text).map(row => row.map(({ no, san }) => ({ no, san: san.replace(/[+#]/g, '') })));
    if (!/ \([^()]+\)/.test(text)) extra.add(main);
    return [main, ...whys.map(w => { const at = main.findIndex(m => m.no === w[0]?.no); return [...main.slice(0, at < 0 ? main.length : at), ...w]; })];
  });
  return html.replace(RUN, run => {
    const at: [Ply[], number][][] = []; // per move of the run, the [line, index] pairs it can be
    for (const [, no, san] of run.matchAll(TOKEN)) {
      const fits = (v: Ply[], i: number) => v[i] && v[i].san === san.replace(/[+#]/g, '') && (!no || v[i].no === no);
      const next = (at.at(-1) ?? []).map(([v, i]): [Ply[], number] => [v, i + 1]).filter(([v, i]) => fits(v, i));
      at.push(next.length || !no ? next : vars.flatMap(v => v.map((_, i): [Ply[], number] => [v, i])).filter(([v, i]) => fits(v, i)));
    }
    for (let k = at.length - 2; k >= 0; k--) {
      const on = at[k].filter(([v, i]) => at[k + 1].some(([w, j]) => w === v && j === i + 1));
      if (on.length) at[k] = on; // else the next move starts a new variation
    }
    let k = 0;
    const out = run.replace(TOKEN, tok => {
      const can = at[k++], own = can.filter(([v]) => !extra.has(v));
      const found = new Set((own.length ? own : can).map(([v, i]) => v.slice(0, i + 1).map(m => m.san).join(' ')));
      return found.size === 1 ? `<a href="#" data-line="${[...found][0]}">${tok}</a>` : tok;
    });
    return at.length > 1 && out !== run ? `<span class="line">${out}</span>` : out; // a line of moves reads as one thing
  });
}
