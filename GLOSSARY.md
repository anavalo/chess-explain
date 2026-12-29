# chess-explain

Explains to a club player why one chess move is better than another, from engine facts worded by an LLM.

## Explaining

**Fact sheet**:
The engine facts about one position and two candidate moves that the explainer is given, and the only ground truth it may use. The two moves are the better move and the move it is set against: the compared move, or the engine's best other move when the compared move is itself the better one.
_Avoid_: facts block, sheet JSON

**Compared move**:
The move an Explain request asks about: one the user types; else the next move of the game; else, where the line on the board ends, the move that led there.
_Avoid_: played move (it may never have been played), asked move

**History**:
The moves since the game's last capture or pawn move, sent with a position only when one has already stood on the board twice since then. A FEN alone cannot show that a move draws by repetition.
_Avoid_: move list, game

**Better move**:
The stronger of a fact sheet's two moves: the best move the request names, else the higher-scored of the compared move and the engine's best other move. A named best stays the better move even where the engine scores it lower.
_Avoid_: engine move, best move

**Label**:
A short worded fact attached to a move or position on the fact sheet (a pin, an outpost, a pawn island change).
_Avoid_: tag, annotation

**Feature**:
A structural fact about one side's pawns or pieces (a doubled pawn, a passed pawn, an outpost square, a shield hole), before it is worded as a label. Data: a `kind` naming its label kind, plus the fields that identify it (a square, a file). Two features are the same fact when every field is equal.
_Avoid_: imbalance, weakness

**Label kind**:
One row of the kinds table in `src/features.ts`: how a feature of that kind is worded on the fact sheet, and a sample feature whose wording must appear in the sheet legend. Every feature has exactly one label kind; a tactical label on a move (a capture, a check, an attack, a pin) has none.
_Avoid_: label type, tag type

**Imbalance**:
Silman's sense: a feature that already differs between the two sides in the position before any move. A feature both sides have is listed once under "both", as shared.
_Avoid_: feature (when only the root position is meant)

**Explainer**:
The LLM that writes the answer from a fact sheet.
_Avoid_: coach, model (when the role is meant)

**Answer**:
What the user gets for one fact sheet: a plain verdict when the two moves are about equal, else the explainer's text, written after a deeper read when depth is on.
_Avoid_: reply, response

**About equal**:
Two moves whose engine gap is too small to explain: the fact sheet stops at the two moves' scores, the answer is a plain verdict and no explainer runs.
_Avoid_: draw, equal position

**Deeper read**:
An optional step before the explainer writes: the concept proposer suggests positional ideas for the fact sheet, the board checks them, and the verified concepts go on the sheet. It runs when depth is on. Find plan always runs one, with the planner in the concept proposer's place.
_Avoid_: deep mode, concept mode, second pass

**Concept proposer**:
The call in a deeper read, to the picked model, that names positional ideas for a fact sheet, each as a claim sentence plus board checks.
_Avoid_: coach, concept LLM

**Board check**:
One question a program asks the board at a named position (is e5 an outpost, how many pieces attack f7), with the value expected. One row of the checks table in `src/concepts.ts`: how the board answers and how the sheet words the answer.
_Avoid_: op, primitive, tool

**Verified concept**:
A proposed idea whose board checks all held, shown on the fact sheet in `verified_concepts` with its checks in words.
_Avoid_: concept (when an unchecked proposal is meant)

**Closing line**:
The line that ends an answer or a plan with something to take to later games. In an answer it is the rule line when a rule of thumb fits the position, else the advice line; always the advice line when the comparison is settled within two moves. A plan has only a rule line, under its reason, and none when the plan is tactical or no rule of thumb fits.
_Avoid_: last line, takeaway

**Advice line**:
The closing line the explainer writes itself, starting "Next time:": the habit that would have found the better move.
_Avoid_: tip, next-time line

**Rule line**:
The closing line made from a book rule of thumb: the rule's sentence, word for word from a fixed list, then a "Here:" tie to a square, piece or pawn on the board. It reads "Rule bent" when the better move, or a plan's engine line, breaks the rule of thumb.
_Avoid_: principle line; rule (alone, for a rule of thumb: the rules are the explainer's writing instructions)

**Rule picker**:
The call, to the picked model, that chooses at most one rule of thumb for a sheet and backs it with board checks. A pick with a board check that fails gives no rule line.
_Avoid_: picker (alone), rule LLM

## Planning

**Plan sheet**:
The engine facts about one position and the engine's best line from it, which the plan is written from.
_Avoid_: plan facts, fact sheet (that one compares two moves)

**Planner**:
The call, to the picked model, that proposes plan ideas for a plan sheet, each as a claim sentence plus board checks.
_Avoid_: coach, plan LLM

**Plan idea**:
A proposed idea whose board checks all held, shown on the plan sheet with its checks in words and the squares it aims at.
_Avoid_: concept, verified concept (those belong to a fact sheet)

**Plan**:
What the user gets for one plan sheet: who stands better, the move to play and what both sides want next, written from the plan ideas and the engine's best lines, with a closing line when a rule of thumb fits.
_Avoid_: answer (that one explains two moves)

**Pawn structure**:
A named arrangement of both sides' pawns (isolated queen pawn, Carlsbad), recognised on the board alone. One entry of the list in `src/structures.ts`.
_Avoid_: formation, pawn feature (a feature is one side's single fact)

**Usual plans**:
What the side to move generally aims for in a pawn structure, shown with the plan and taken from a fixed list, without the engines or the model. Only the plans the board still allows are shown.
_Avoid_: plan (that is written for the one position), plan idea

## Panel

**Request**:
One Explain or Find plan run from the panel: the fair-play check, then the engines, then the task. An Explain request also reads the reasons given earlier in the game, serves a saved answer when it has one, and keeps a fresh answer's reason.
_Avoid_: handler, flow

**Fair-play check**:
The question to lichess, asked before anything else a request does, whether the logged-in user is in a game. Anything but a clear "no" refuses the request.
_Avoid_: status check, game check

**Saved answer**:
An Explain request's result kept in the browser, shown again when the same two moves are asked about at the same position with the same depth, model pick and release. A declined answer and an about-equal verdict are never saved.
_Avoid_: cached answer, remembered answer, history

**Reason**:
What is kept of a fresh answer for later moves of the same game line: its opening sentences and the names of its verified concepts. The explainer gets the reasons of earlier moves so that it does not repeat them.
_Avoid_: recent reason (that is the sheet field), summary

**Build ahead**:
The fact sheets of the next game moves, built once a request is over so that a step forward does not wait for the engines. No LLM is called, and any request stops it.
_Avoid_: prefetch, preload

**Result**:
What one request shows in the panel: the move rows, the answer's or plan's text, the lines its move links play, a note and the board shapes.
_Avoid_: card (that is one box in the panel), view

## Lichess

**Lichess board**:
The analysis board in the lichess tab: where the position comes from, where an answer's lines are played and where the shapes of an answer or a plan are drawn. It can be used where lichess allows its engine, whether or not the engine is switched on, and in a study where lichess does not (computer analysis turned off, or an interactive lesson); never with a game in progress or in a broadcast.
_Avoid_: page, tab, DOM

**Punish**:
The player takes the other side after the compared move, in lichess's own practice mode, and looks for the reply that punishes it. Offered when that move hands the opponent the better game (`punishable` in `src/request.ts`). The explanation stays hidden meanwhile.
_Avoid_: puzzle, training, guess

**Hold**:
What the panel has changed on lichess boards and must undo: the shapes it drew, and lichess's move list while it is hidden during a punish. It ends when the panel closes. `src/hold.ts`.
_Avoid_: lock, board state

## Prompt

**Sheet legend**:
What each fact sheet field and label means, as the judge is told. The explainer prompt has a short version of its own, for the facts the writer gets.
_Avoid_: glossary, field guide

**Rules**:
The instructions on how the explainer must write its answer.
_Avoid_: guidelines, style rules

**Explainer prompt**:
What the facts mean, the rules, and the board checks to send with the text.
_Avoid_: SYSTEM, system prompt

**Rule check**:
A mechanical test of one answer against one rule, with no LLM involved.
_Avoid_: problem, lint

**Standing**:
Who stands better in a position and by how much, in words that code picks from the engine's eval ("your opponent is clearly better"). The explainer uses these words and no size of its own.
_Avoid_: eval (that is the number), edge

**Repair**:
The one extra call that sends a text back to its writer with what the board checks found wrong in it. Most texts need none.
_Avoid_: retry, second draft

## Evaluation

**Judge**:
The LLM that grades answers against their fact sheet, given the sheet legend but never the rules, so a rule change under test cannot bias it.
_Avoid_: grader
