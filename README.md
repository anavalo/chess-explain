<div align="center">

  <img src="extension/icons/128.png" alt="chess-explain logo" width="128">

  <h3>chess-explain</h3>

  Lichess tells you your move was a blunder. chess-explain tells you why.
  <br>
  For club players, rated about 1600 to 2100 over the board.
  <br>
  <strong>[Install from the Chrome Web Store][store-link]</strong>
  <br>
  <br>
  [Report a bad explanation][issues-link]
  ·
  [Privacy][privacy-link]
  ·
  [Support on Ko-fi][kofi-link]
  <br>
  <br>
  [![Test][test-badge]][test-link]
  [![Release][release-badge]][release-link]
  [![Chrome Web Store][store-badge]][store-link]
  [![License][license-badge]][license-link]

</div>

## Overview

chess-explain is a free and open source Chrome side panel that explains why lichess's engine move is
better than the one you played, so next time you can blunder in a new and more interesting way.

![chess-explain next to a lichess analysis board](store/screenshot.png)

You know the feeling. The engine bar drops off a cliff, lichess says *"Blunder. Qd6 was best."*, and
you stare at Qd6 for a while. It looks like a perfectly ordinary queen move. Stockfish knows why it's
better. Stockfish is not telling.

chess-explain makes it talk. It runs Stockfish in your browser, collects the hard facts (what each move
threatens, what it leaves hanging, how the evaluation moves after every reply), and asks Claude to turn
them into a few sentences a human can use.

There is no server of ours anywhere: the engines run on your machine, and the only calls leave your
browser for Anthropic or OpenRouter (the explanation) and lichess (the fair-play check).

## Who it is for

Club players, rated about 1600 to 2100 over the board. You already know what an outpost, a bad bishop and a
minority attack are. What you want to know is why this quiet rook move is better than your quiet rook move.

So the answers use the vocabulary and do not teach it. They spend their 180 words on the critical line, the
opponent's best reply and the positional reason: a square no pawn can cover any more, a bishop shut in by its own
pawns, the pawn break the position is waiting for. In 49 pawn structures, from the Carlsbad to the Hedgehog, the
Plan tab says what the structure is about and lists your side's usual plans.

If you are still learning those ideas, this is not the place to start. Come back when your blunders are more
sophisticated.

## How it works

1. The side panel reads the position, lichess's top engine move, and the next game move (or, where the
   line ends, the move just played) from the lichess analysis board you have open.
2. **Stockfish 19** (the WebAssembly "lite" build, one copy per move, so both lines are searched at
   once) analyses both moves: the evaluation after every move of each line, captures, checks, new
   attacks, pins, trapped pieces, and what the opponent threatens (a null-move search: "what would you
   do if I passed?"). When the better move is a quiet one that sets up
   a capture, it also plays that capture right away, and the follow-up the capture is for, to show why
   it has to wait.
   It also collects the three best moves of the position and the three best replies to the move you ask about, so
   the answer can say what else was playable and what your opponent does next.
   And it lists the even trades of pieces: which ones each line makes, what is left after them, and who stands better
   after the trades those lines avoid, so the answer can say whether you want the trade.
3. **Stockfish 15's classical evaluation terms** (mobility, king safety, pawn structure, ...) are
   compared a few moves into each line, to find the positional ideas. Modern Stockfish
   evaluates with a neural network, which is brilliant and completely unable to explain itself, so the
   old hand-written terms are brought back to do the explaining. They are rescaled to match Stockfish
   15.1's values.
4. **Claude** (Opus 5.6 by default; the settings offer Fable 5.2 too, and with an OpenRouter key a model that OpenRouter picks) turns those facts into a short explanation. It is free to say what matters most and to add
   typical plans, but how bad the move is and who stands better are put in words by code, from the engine's numbers. It
   also lists the board checks behind its claims. The extension runs them, and plays through every line of moves in the
   text. If something does not hold, the model gets one chance to correct the answer; a sentence with a line that
   still cannot be played is cut. Chess commentary is a field with a long
   tradition of confident nonsense; we try not to add to it.

In a game or study, the coach remembers the reasons it gave for the last few moves of that line (kept in this browser
profile only) and does not repeat them unless they decide the move.

When both moves are within 0.3 pawns, it says so and skips the rest of the analysis and the LLM call. Sometimes the honest answer is
"either move is fine".

Before the answer, the extension asks the model for the positional ideas behind the better
move (a weak square, a bad bishop, an open file), each backed by board checks: which piece stands where,
what it attacks, whether a pawn can ever cover a square. The extension runs every check on the board and
throws away any idea with a check that does not hold, then writes the answer with the ideas that passed.

With the **Ask Stockfish** switch on (under the Explain and Find plan buttons, off by default), there is no call for the ideas. Instead, the writing
model may try moves of its own before it writes: "what if Black just takes?". The extension plays those moves from
your position and gives it Stockfish's three best lines there, for at most 8 questions in 3 rounds. Then Stockfish goes over
the lines in the finished text: who stands better where each one ends, and
whether a move in it is a mistake the text does not mention. A word for the size of an edge is set right on the spot; a text
with any other fault goes back to the model once. What is worth knowing but not needed is folded under **More to check**.
Lichess is asked again before each round, and before that last check, whether you are playing a game.

On 40 new positions from club games, two graders each, the answers with the switch on were preferred 62 times and the others 15,
with one tie; the two were about as easy to follow (21 to 23, with 34 ties). Claude wrote and graded them. The switch is off by default
because a player who compared ten pairs without knowing which was which found the answers with it off easier to follow 7 times and those with it
on once, with 2 ties, and learned about as much from either.

The checks that passed are also drawn on the lichess board, where the answer names their squares: a green arrow
for what your piece attacks or guards, a red one for your opponent's, a yellow circle around a piece with no
defender. Each belongs to one position, so the arrows change as you play the answer's lines. They are never saved to a study.

After a move that hands the opponent the better game, the panel offers a button to punish it yourself. It plays that
move on the lichess board, puts the other side at the bottom and starts lichess's own practice mode: you find the reply
that punishes the move and play on against lichess's engine, which grades your moves. The explanation, its arrows and
lichess's move list stay hidden until you ask for them. "Back to position" ends it. It costs no LLM call. It is not offered in a study, where the moves would be saved.

An explanation ends with a "Next time:" line, written by the model: a thinking habit to take into other games (what to
notice, then what to check), and a `Here:` line with what it would have shown on this board.

## Find plan

Sometimes there is no blunder to explain, only a position and the question of what to do with it. The
**Plan** tab answers that for the side to move.

![A plan for White next to the lichess board, with its first move and target squares marked](store/screenshot-plan.png)

1. **Stockfish 19** finds the best move and its line, with the same labels as above, and what the
   opponent threatens.
2. The model proposes one to three plan ideas (a weak pawn to attack, a square for a
   knight, a file to take), each backed by board checks. The extension runs every check on the board
   and throws away any idea with a check that does not hold.
3. The writing model says who stands better, which move to play and why, and what both sides want next. It gets the
   ideas that passed and the engine's three best moves, and its text is checked like an explanation. When no idea passes,
   it goes by the engine's moves alone. With Ask Stockfish on, step 2 is left out: the writer tries moves of its own with
   Stockfish and finds the ideas itself.
4. A positional plan may end with a rule of thumb from the chess books, when one fits what the engine's line does: a
   `Rule:` line with the rule, and a `Here:` line that ties it to a square, piece or pawn on the board. A separate call
   picks at most one rule from a fixed list of 237 and backs it with board checks; the extension drops the rule when a
   check does not hold. A tactical plan gets none, and no call.

When the position has a known pawn structure, a box under the plan names it, says what it gives each side, and lists the usual
plans of the side to move. It knows 49: named ones, such as the isolated queen pawn, the Carlsbad or a French pawn
chain, and wider types of centre, such as an open d-file, for positions with no such name. The structure, its idea and its plans
come from a fixed list and the board alone, with no call to the model, so the box is there while the engines still run. A plan is
left out when the board no longer allows it (the pawn is gone or blocked, the piece is traded). Once the engines are done:

- A plan that Stockfish's line carries out comes first and names the move, a link like the others. If only another line about
  as good does, the box says that.
- If the line turns the structure into another one, or gives it up, the box says with which move, and what the new one is about.

**Show it on the board** circles the pawns that make the structure and draws an arrow for each pawn break still possible.

These are the ideas that go with the structure, not advice for the exact position; that is the plan above them. In 4,000
rapid and classical lichess games between players rated 1900-2350 there, more than 8 in 10 had a structure from the list at some
point from move 10 to move 30, and about half of the positions did. In 572 other positions from such games, neither side more than 2.5
pawns ahead, Stockfish's line made a move of a listed plan 26% of the time, against 10% for the same moves in positions with another structure or none.

### A plan for your own move

You have a move in mind that feels right, and you want a plan to go with it. In the Plan tab, pick **For my
move**, type it or play it on the board, and click **Find plan**. The plan is built on that move, not on the engine's first choice: it does not have to be the best one,
only good enough to play. The answer says what the move plays for, the next two or three steps, the opponent's best reply and
what changes after it, and last what the move costs next to the best one.

Here the writing model always tries its plan out with Stockfish before it writes, so this choice has no Ask Stockfish switch, with the same
limit of 8 questions: the opponent's best reply to your move, its own next step, the reply to that. It is told to write down only the steps that held.
There is no call for plan ideas and no rule of thumb. When the move costs at least 10 points of win chance and leaves the opponent more
than slightly better, the answer says that no good plan goes with it, and what to play for the same aim. On 20 moves from
club players' games, judged blind by models from three companies, all 15 plans held up and the 5 bad moves were turned down.

After an "either move is fine" verdict, the panel also offers the plan for the move you asked about.

### On the board

The first move is drawn on the board as a green arrow, and the squares the plan aims at are circled:
red to attack, green to occupy. They are only drawn, never saved to a study.

## Fair play

Using engine help during a game you are playing is cheating, and this tool would rather not be your
accomplice. chess-explain works where lichess itself allows its engine (analysis boards, studies,
finished games), and in a study where lichess has it turned off (computer analysis disabled, or an
interactive lesson). It never works with a game in progress or in a broadcast. Before every explanation,
every plan and every move you punish, the panel asks lichess's public API whether your account is playing a game, correspondence games included. If you are, or if it cannot tell (logged out, network error), it refuses. Go finish
your game. It will still be a blunder afterwards, and we can talk about it then.

## Installation

You need Chrome (or another Chromium-based browser) and an API key from
[Anthropic](https://console.anthropic.com/) or [OpenRouter](https://openrouter.ai/settings/keys).

1. Install chess-explain from the [Chrome Web Store][store-link].
2. Log in to lichess, open a finished game on the analysis board and click the extension's toolbar
   icon to open the side panel. It opens on lichess only.
3. Set your API key in the panel's settings. It is stored in `chrome.storage.local` (this browser
   profile only, not synced) and sent only to the company it is from.

**From source:** clone this repository, run `npm install && npm run build`, open `chrome://extensions`, turn on Developer mode, click
**Load unpacked** and pick the `extension/` folder.

## Usage

Open a game or position on lichess's analysis board, step to the position where you want an
explanation, and click **Explain**. By default it compares the engine's top move with the move played
next in the game. To ask about a move of your own, play it on the board and click **Explain**, or type
it in the box. (A move that already has moves after it on the board must be typed, one position
earlier.) With lichess's engine on, the top move is lichess's; with it off, the extension's own
Stockfish picks it. Click a move in the answer to play its line on the board, up to that move. **Back to
position**, above the moves, returns to the explained position.

For a plan instead, switch to the **Plan** tab and click **Find plan**. It needs no move to compare
with and works with lichess's engine off. With a move in mind, pick **For my move** there first.

Each explanation takes a little while. That is three engines running dozens of searches in a
browser tab, so make a cup of tea, or use the time to guess the answer yourself. If lichess's own
engine is set to search without a time limit, stop it first: with both at once, one plan's engine work
took 61 seconds instead of 14.

The position, the two moves, the engine analysis and short reasons from earlier answers about the same game
are sent to Anthropic, or with an OpenRouter key to OpenRouter, which passes them on to the company that runs
the model and, with Auto, to a second model that chooses it; your lichess username is sent only to lichess, for the fair-play check. See [PRIVACY.md][privacy-link].

## Cost

You pay the company your key is from for what you use. The figures here are for an Anthropic key; OpenRouter is at the end. An explanation is written by Claude Opus 5.6, with effort set to high
so it thinks the facts through before it writes. The engines do the
heavy lifting for free on your own machine; the model only has to put a one-page fact sheet into words.

With **Ask Stockfish** off, as it is by default, a model is first asked for the positional ideas, so an explanation is two calls. By default that first call
goes to Claude Fable 5.2 (see below); the figures here are for Opus making both calls, with token counts from Opus 5.5 (Opus 5.6 has the same prices).
At Anthropic's prices as of October 2026 ($4 per million input tokens, $20 per million output tokens), the
call that writes the answer sends about 4,000 tokens, half of them the system prompt, and gets back about 700: the
text and the board checks behind it. These two are estimates from the length of the text. The call for the positional ideas sends about 2,300 and gets back about 270. That comes to about 4 or 5
cents. A text that fails a check is written once more, which was needed for 1 of 86 answers. The model's thinking comes on top and was not measured; each 1,000 thinking tokens adds about 2 cents
to a call. So an explanation costs about 5 to 10 cents.
With **Ask Stockfish** on, there is no call for the ideas. The writer asks about eight questions in two rounds, each one more reply, and
writes a longer text, and about one text in five is written once more. By estimate from the length of the texts that costs about as
much, before thinking, as the two calls of the default setting below do with the switch off. It also takes about 10 to 20 seconds more of Stockfish. Neither
the cost nor the thinking was measured.
A positional plan has one more call, which picks its rule of thumb: it sends the list of rules, about 6,000 tokens, and
the plan's fact sheet. By estimate that adds about 3 cents with Opus 5.6 or 6 with Fable 5.2 on a first call, before
thinking, and less while the prompt is still cached; it was not measured.

The default setting splits the work: Opus 5.6 writes, and Fable 5.2 picks a plan's rule line and, with Ask Stockfish off, makes
the ideas call (the positional ideas, or the plan ideas). Fable 5.2 costs twice as much per token ($8 per million input tokens, $40 per
million output tokens) and takes longer, and only those two calls pay that. At the token counts above the
ideas call then costs about 3 cents instead of 1.5, before thinking; the cost per explanation was not
measured. With Opus 5.5 as the writer, on 126 positions from three chess books, this setting gave the book's reason more
often than Opus 5.5 making both calls, with no rise in false claims; its answers ran a little longer. Opus 5.6 was
not measured. On the command line it is
`--model claude-fable-5-2+claude-opus-5-6`.

The settings also offer each model alone: Opus 5.6 for every call (the figures above), or Fable 5.2 for
every call (not measured; expect about twice those figures).

With an OpenRouter key the settings offer two other choices. **Claude** is the default setting above, with the newest
Fable and Opus that your OpenRouter settings allow; OpenRouter charges Anthropic's prices, plus a fee when you buy
credit (by card 5.5%, at least $0.80, in December 2026). With **Auto**, OpenRouter picks the model for each call. It is
asked to pick from the Claude Opus and GPT Sol families, and may pick an older version of one. What an answer then
costs, and how good it is, was not measured. OpenRouter sets aside the price of the longest possible reply before each
call, so on a small balance it can refuse one: the answer or plan then does not come, or a plan comes without its rule of thumb.

The system prompts are cached for 5 minutes where they are long enough for that, so a second explanation within 5 minutes costs a little less. Asking about the same move
again (the same position, the same two moves compared, the same Ask Stockfish setting, model and extension version) shows the
saved answer, for free. A positional plan
has one more call to the model than a tactical one: it picks the rule of thumb.

## Development

The extension is TypeScript in `src/`, with no UI framework. The model's questions to Stockfish go through Vercel's [AI SDK](https://ai-sdk.dev). `npm run build` bundles it with esbuild into
`extension/`, next to the manifest, the panel page and the Stockfish builds.

| Path                       | What it is                                                                 |
| -------------------------- | -------------------------------------------------------------------------- |
| `src/explain.ts`           | The core: engine I/O, the fact builder and the model call. Runs in the side panel and in Node. |
| `src/request.ts`           | From a sheet to the answer or the plan, and the panel's requests: fair play, saved answers, the sheets built ahead. |
| `src/features.ts`          | The pawn and piece features, the one table that words them as labels, and the imbalances built from them. |
| `src/prompt.ts`            | The writers' prompts, the sheet legend the judge gets, the concept proposer's prompt and the rule checks the eval runs on each answer. |
| `src/writer.ts`            | The writer's call: the facts it gets, how bad a move is and who stands better in words, and the checks on its text. |
| `src/questions.ts`         | The writer's questions to Stockfish: the tool it may call, its limits and the fair-play check before each round. |
| `src/doubts.ts`            | What Stockfish says against the lines in a finished text: who stands better at their end, and mistakes not called so. |
| `src/agent.ts`             | A model call with that tool, for either company's key, on Vercel's AI SDK. |
| `src/concepts.ts`          | The deeper read: the board checks behind each positional idea the proposer suggests, and their wording on the fact sheet. |
| `src/closing.ts`           | The closing line: for a plan, the rule picker's call, the rule line it makes and where it goes in the text.   |
| `src/rules.ts`             | The 237 book rules of thumb a plan's rule line is picked from.             |
| `src/structures.ts`        | The pawn structures, what each is about and the usual plans in it, for Find plan. |
| `src/panel.ts`             | The side panel UI: the settings, the spinners and the rendering of a request's result. |
| `src/lichess.ts`           | The lichess board: reads the position, plays a line, starts lichess's practice mode, draws arrows and circles. |
| `src/hold.ts`              | What the panel has drawn and hidden on the lichess boards: per view, during a hunt, and undone when it closes. |
| `src/md.ts`                | The small Markdown renderer and the move links in the answer.              |
| `src/background.ts`        | Shows the side panel on lichess tabs only; undoes the panel's hold when it closes. |
| `src/cli.ts`               | The command line, and the engines as child processes for it, the tests and the eval. Node only, not in the bundle. |
| `extension/vendor/`        | The two Stockfish builds, generated by `npm run vendor`.                  |
| `test.ts`                  | Regression tests.                                                          |
| `test-engines.json`        | The engine replies test.ts replays, recorded with `node test.ts --record`. |
| `eval.ts`                  | The eval runner for positional explanations.                               |
| `eval-sets/quiet-132.json` | The 132-position eval set it runs by default.                              |
| `eval-sets/club-60.json`   | 60 positions from games between club players, for `--set`.                 |

All commands below need [Node.js](https://nodejs.org/) 24.2 or newer, which runs the TypeScript directly, and `npm install`.

### Command line

`src/cli.ts` explains a move without the extension:

```sh
ANTHROPIC_API_KEY=... node src/cli.ts "<FEN>" <move> [--vs <move>] [--nodes <N>] [--no-llm] [--model ID] [--deep]
```

`--no-llm` prints the fact sheet the model would see, and needs no API key. It is the best way to see
what an explanation is built from. `--deep` checks positional ideas before the answer, as the panel
does unless Ask Stockfish is on, and prints the sheet with them. An OpenRouter key goes in the same variable, with a `--model` of
OpenRouter's, such as `openrouter/auto`.

### Tests

```sh
node test.ts            # replays the recorded engine replies: about a second
node test.ts --record   # runs the real engines and, if every test passes, rewrites test-engines.json: about five to ten minutes
npm run typecheck       # tsc, no output files
```

The tests build fact sheets for a set of regression positions, with the LLM stubbed out. By default the engines
are replayed from `test-engines.json`, the replies the real engines gave to the same commands. A change that sends
the engines a command they were not recorded with fails with "not recorded": run `--record` and commit the new file.
The engines run on one thread, so they give the same lines on every run. lichess's status API is stubbed for the
fair-play check. The functions that run inside the lichess tab are tested from the text the build writes into
`extension/`, the text Chrome sends to the tab, so `node test.ts` runs the build first. CI runs both modes on every
push to `main` and every pull request, and fails if the recording is out of date.

### Eval set

```sh
ANTHROPIC_API_KEY=... node eval.ts [out-dir] [--no-llm] [--model ID] [--deep] [--facts DIR] [--set FILE] [--summary] [--judge]
```

This explains the 132 quiet positions in `eval-sets/quiet-132.json`, from lichess games, where the better move
wins on position rather than with a tactic, and writes one fact sheet and answer per position to `out-dir` (default `eval-out/`). Run
it before and after a change and diff the two folders. `--no-llm` writes the fact sheets only.
`--model ID` picks the model, or two as `IDEAS+WRITER` (default: Fable 5.2 for the ideas, Opus 5.6 writes). `--deep` checks positional ideas before each answer, as the
panel does unless Ask Stockfish is on, and tells the judge what the checked ideas on a sheet mean; to compare a deep run
with a plain one, judge both with `--deep`. `--facts DIR` reuses the fact sheets in `DIR`
instead of running the engines, so a prompt or model change takes a minute or two instead of half an hour.
`out-dir/summary.txt` lists the rule checks each answer fails: over 180 words, raw labels, a space after a move
number, evals or other numbers, naming the engine, and a
"Next time:" line that is not last, runs over 18 words or names a square, and a "Here:" line over 12 words. The
"Next time:" line and a rule's sentence do not count towards the 180 words.
`--summary` re-checks
an existing `out-dir` without a run. `--judge` (it needs an Anthropic key, as `--pair` does) also has Claude Opus grade each answer against its fact sheet:
whether it finds the decisive point, which of its claims the facts do not support, and whether it invents a
cause for a term difference. The judge gets the sheet legend but not the rules, so a rule change under test does not
bias it. A verdict costs about 4 cents and is kept in `out-dir/<name>.judge.json`, so a
second `--judge` only grades new answers. `--set FILE` runs a JSON list of `{id, fen, played, better}` instead
of `eval-sets/quiet-132.json`; an entry with a `reference_reason` (a strong player's reason) also has the judge
say whether the answer gives that reason. A position where the two moves are within 0.3 pawns gets the panel's
plain "about as good" verdict, no LLM call, and is left out of the checks and the judge totals. Each run prints the judge totals, the median answer length and how
many answers go over 180 words.

```sh
node eval.ts --print explainer|judge|pair|planner|plan|plan-picker [--model ID] [--set FILE] [--deep]
```

prints that prompt exactly and exits: the explainer prompt for `--model` (default: Opus 5.6 writes), a judge prompt with the
JSON schema its verdict must match, or
the planner's, the plan writer's and the plan's rule picker's. Use it to run the explainer and judge as Claude Code subagents instead of through
the API.

```sh
node eval.ts --sample N --month YYYY-MM [--elo MIN-MAX]
```

draws N fresh positions from that month's [lichess database](https://database.lichess.org) (rapid and
classical games, both players rated 1600-2200 on lichess, or in the `--elo` range, the same quiet screen as the eval set) into
`eval-sets/holdout-YYYY-MM.json`, for `--set`. It needs the `zstd` command and reads only the start of the
file. Use these positions to measure a change, never to design one. `eval-sets/club-60.json` was drawn this way
from October and November 2026 (30 each) with `--elo 1900-2350`: lichess ratings run above over-the-board ones, and by
[ChessDojo's conversion table](https://lichess.org/@/NoseKnowsAll/blog/introducing-a-universal-rating-converter-for-2024/X2QAH27t)
that is roughly 1600-2100 FIDE. The table covers lichess classical only, so for rapid games the match is a guess. `--masked` writes
`out-dir/<name>.masked.txt` per answer with both candidate moves hidden; a reader saves which move the text
argues for in `<name>.masked.json` (`{"better": "<SAN>"}`), and the summary counts how often that is the
better move.

### Updating the bundled libraries

`extension/vendor/` holds the two Stockfish builds and is committed. To rebuild it after
changing their versions in `package.json`:

```sh
npm install
npm run vendor
```

### Releasing

Set `version` in `extension/manifest.json`, commit, then tag and push:

```sh
git tag v<version> && git push origin v<version>
```

The release workflow checks that the tag matches the manifest and attaches `chess-explain.zip` to a
GitHub release. `npm run zip` builds the extension and the same zip locally, for the Chrome Web Store.

## Contributing

Issues and pull requests are welcome, and so are bad explanations: if chess-explain tells you something
wrong about a position, [open an issue][issues-link] with the FEN and the two moves. A good bad example
can become a regression test.

Some things that would make it better:

- **Smarter labels.** Attacks are labelled only when they are direct. Pins are labelled, skewers are
  not, and batteries and discovered attacks show up only through the "threatens" labels.
- **Other browsers.** Firefox has no side panel API, so it needs a port to its sidebar.

## Limitations

- The lite Stockfish build uses a small network: far stronger than any human, weaker than full
  Stockfish.
- Standard chess only. Your Crazyhouse blunders remain a mystery.
- The answer explains the engine line and the structure it leaves; the deeper positional reason a strong
  player would give (what a move keeps guarded, what a manoeuvre aims at) is often not in the engine
  facts at all. Letting the model query the engine itself was tested and did not change that.

## Support

chess-explain is free and stays free. If it explained one of your blunders well enough that you made a
different one next time, you can [buy me a coffee on Ko-fi][kofi-link].

## License and acknowledgements

chess-explain is free software, licensed under the GNU General Public License v3.0 or later. See
[LICENSE][license-link].

It stands on the shoulders of people who gave their work away:
[Stockfish](https://stockfishchess.org/) (GPL-3.0) and its many contributors, the WebAssembly builds
from [stockfish.js](https://github.com/nmrugg/stockfish.js), lichess's
[chessops](https://github.com/niklasf/chessops) (GPL-3.0-or-later), and
[lichess.org](https://lichess.org/) itself, free and open source and the reason any of this is fun.

[store-link]:     https://chromewebstore.google.com/detail/chess-explain/bjdphipaglklkipdgnafphplndgplipc
[store-badge]:    https://img.shields.io/chrome-web-store/v/bjdphipaglklkipdgnafphplndgplipc?style=for-the-badge&label=chrome%20web%20store
[test-link]:      https://github.com/anavalo/chess-explain/actions/workflows/test.yml
[test-badge]:     https://img.shields.io/github/actions/workflow/status/anavalo/chess-explain/test.yml?branch=main&style=for-the-badge&label=tests
[release-link]:   https://github.com/anavalo/chess-explain/releases/latest
[release-badge]:  https://img.shields.io/github/v/release/anavalo/chess-explain?style=for-the-badge&label=release
[license-link]:   LICENSE
[license-badge]:  https://img.shields.io/github/license/anavalo/chess-explain?style=for-the-badge
[issues-link]:    https://github.com/anavalo/chess-explain/issues
[privacy-link]:   PRIVACY.md
[kofi-link]:      https://ko-fi.com/anavalo
