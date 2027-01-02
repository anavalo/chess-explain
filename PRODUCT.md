# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

A club-level chess improver, rated about 1600-2100 over the board, who studies positions on lichess: their
own finished games, studies, and book positions. They are not tied to post-game review. They sit at a
desktop browser with a lichess analysis board open and lichess's engine on. The engine has shown them a
better move and they cannot see why it is better than the move they had in mind. They know chess vocabulary
(pin, outpost, open file) and do not need it taught.

## Product Purpose

chess-explain explains why one chess move is better than another. It reads the position and the two
moves from the lichess board, runs Stockfish in the browser to collect hard facts about both lines, and
has Claude word those facts as a short explanation a human can use. Success is an answer that names the
decisive point and contains no claim the engine facts do not support.

## Positioning

For the club player, not the beginner. Public text says so early: the rating range (about 1600-2100 over the
board), and positional ideas by name, without explaining them. It does not say that other apps are for beginners:
of the store pages read on 2026-12-29, most name no level and a few name beginners or club players.

Who is better, how bad a move is and what wins or loses come from engine facts computed on the user's machine.
The explainer may add typical plans of its own, worded as ideas. It sends the board checks behind its claims; the
extension runs them and plays through every line in the text, and sends a text with a fault back once. Positional ideas
are run as checks too and thrown away when a check does not hold. With Ask Stockfish on, Stockfish also weighs the lines in the text. When the two moves are about as
good, the product says so instead of manufacturing a reason. There is no server of ours.

## Operating Context

- A Chrome side panel next to a lichess analysis board, study, or finished game.
- The user steps to a position, clicks **Explain**, and waits about half a minute while the engines run.
- By default the panel compares lichess's top engine move with the next game move. The user can play
  another move on the board, or type one, to compare with instead.
- Moves in the answer are links that play their line on the lichess board.
- **Ask Stockfish** is an optional switch, off by default. Off, a separate call proposes positional ideas first, and an idea with a
  check that does not hold is thrown away. On, the model instead tries moves of its own with Stockfish before it writes, Stockfish
  checks the lines in its text, and what is not needed is folded under "More to check".
- **Find plan** asks for a plan for the side to move, in its own Plan tab next to Explain. It is on the
  branch `feat/find-plan`.
- **Plan for my move**, in the Plan tab, gives a plan for a move the player has in mind: not the best plan, but one good enough to
  play. The model tries it out with Stockfish first. When no good plan goes with the move, it says so.
- In a known pawn structure, Find plan also names it, says what it is about and lists the usual plans of the side to move,
  from a fixed list and the board alone. The engine's lines then mark the plans they carry out and the structure they lead to.
- Setup needs an API key from Anthropic or OpenRouter, entered once in the panel's settings.

## Capabilities and Constraints

Durable constraints, confirmed by the owner:

- **No server of ours.** Engines run in the browser. Calls leave only for Anthropic or OpenRouter (the explanation)
  and lichess (the fair-play check). Free and open source, GPL-3.0.
- **The user's own API key**, from Anthropic or OpenRouter (since 2026-12-27). A no-key path is not planned.
- **Lichess only.** It works where lichess itself allows its engine, switched on or not, and in a study where
  lichess does not (computer analysis turned off, or an interactive lesson). Never with a game in progress or in a
  broadcast. No chess.com or other sites.
- **Chrome side panel only.** No standalone web app and no mobile surface.

Other product facts:

- **Fair play.** Before every explanation the panel asks lichess whether the account is playing a game.
  If it is, or if the panel cannot tell, it refuses.
- **About equal.** When the two moves are within 0.3 pawns the panel says so and skips the rest of the
  analysis and the model call. Under the verdict it offers Find plan for the position; nothing runs
  until the user clicks.
- **No evaluation numbers in answers.** Answers use words, not centipawns.
- **Two models, named only in the picker.** The settings offer a split (the default): Claude Opus 5.6
  for the writing, Claude Fable 5.2 for a plan's rule of thumb and, with Ask Stockfish off, the ideas call. They also offer each model alone, which then makes
  every call of a request. Other panel text says "the model".
- **OpenRouter keys need no version numbers kept up to date.** They get two choices: Claude by OpenRouter's names for
  the newest Fable and Opus (the default), and Auto, where OpenRouter picks from the two model families named in
  `src/explain.ts`. Auto's answers were not measured.
- TypeScript, no framework. `npm run build` bundles `src/` into `extension/background.js` and
  `extension/panel.js`; both are build output, not committed. The Stockfish builds are committed.
- An explanation takes about half a minute. The wait is a product fact, not a defect to hide.
- Terminology is fixed in `GLOSSARY.md` (fact sheet, label, feature, imbalance, explainer).

- **No whole-game review** (decided 2026-11-10). A row of chips for a game's mistakes was built and
  removed by the owner; lichess already marks them.

## Brand Commitments

- Name: **chess-explain**, lower case, hyphenated.
- Icon: `store/icon.svg`, rendered to `extension/icons/`.
- Voice in the README and store listing: dry humour at the user's and the engine's expense ("so next
  time you can blunder in a new and more interesting way").
- Voice in the panel: plain and short. Labels, errors, refusals, and answers carry no jokes.

## Evidence on Hand

- `store/screenshot.png`: the panel next to a lichess analysis board.
- `eval-sets/quiet-132.json`: 132 quiet positions from lichess games. In the October 2026 eval on it,
  Claude Opus 5.5 made about half as many false or unsupported claims as Claude Haiku and found the
  decisive point more often.
- `eval-sets/club-60.json`: 60 quiet positions from rapid and classical lichess games between players rated 1900-2350
  there, roughly 1600-2100 over the board.
- Cost with Opus (5.5 and 5.6 have the same prices): about 5 to 10 cents an explanation with Ask Stockfish off,
  by estimate. On, it is about the same before thinking as the default split's two calls, also by estimate. Fable 5.2 costs twice as much per token.
  Neither was measured (README, Cost).
- `PRIVACY.md`: what leaves the browser and where it goes.
- There are no testimonials, user counts, or press. Future work must not invent them.

## Product Principles

1. **Facts before words.** No verdict, evaluation or line in an answer goes against the engines.
2. **Honest about limits.** "Either move is fine" and a refusal are valid answers.
3. **Nothing of ours in the middle.** The user's browser, their key, their lichess board.
4. **The board is the workspace.** The panel sits beside lichess and drives it. It does not replace it.
5. **Short enough to use.** An answer is a few sentences a player can act on next game.
