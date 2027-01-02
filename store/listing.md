# Chrome Web Store listing

Text to paste into the developer dashboard. Upload `chess-explain.zip`, built with `npm run zip`.
The icon source is `icon.svg`; the PNGs in `extension/icons/` are rendered from it.

## Store listing

**Name** (from the manifest, max 75 characters): chess-explain: AI chess coach for club players on lichess

**Summary** (from the manifest, max 132 characters):
For club players, 1600-2100 OTB: why the engine's move is better, and what to plan. Needs an Anthropic or OpenRouter API key.

**Category:** Education

**Language:** English

**Description:**

Lichess shows you the engine's best move. chess-explain tells you why that move, and not the one you
played.

It is written for club players, rated about 1600 to 2100 over the board. You know what an outpost, a bad
bishop and a minority attack are, so the answers use those words and do not stop to explain them. They
spend the space on the critical line, the opponent's best reply, and the positional reason behind a quiet
move. If you are still learning those ideas, this is not the place to start.

What it looks at, besides tactics:
- Weak squares and outposts, bad bishops, the bishop pair, open files.
- Piece trades: which pieces come off, what is left after them, and whether you want that.
- Isolated, backward, doubled and passed pawns, and pawn islands.
- 49 pawn structures, such as the Carlsbad, the Hedgehog and the Maroczy bind: what each is about, and the
  usual plans for your side.
- In endgames: the opposition, the more central king, and rooks behind passed pawns.

Open a finished game, a study or the analysis board on lichess, and click the chess-explain icon in the
Chrome toolbar. Go to the position just before the move you want explained and click Explain. The panel
compares the engine's top move with the next move of the game, or with a move of your own: play it on the
board, or type it. You get a short answer: how bad the move is, the tactic that refutes it, the threat it
ignored or the positional reason the other move is better, and what each side wants next.

An explanation ends with something to take to your next game: a thinking habit, and what it would
have shown on this board. When the two moves are about equally good, it says so instead of making up
a reason.

Click a blue move in the answer to play its line on the lichess board. "Back to position" takes you back.

After a losing move you can punish it yourself: you get the other side, and look for the reply against
lichess's own engine before you read the explanation.

No mistake to explain, only a position? The Plan tab finds a plan for the side to move: who stands better,
which move to play and why, and what both sides want next. The first move and the squares the plan aims at are
drawn on the board. In a well-known pawn structure, such as the isolated queen pawn, you also see that side's
usual plans, with a small diagram of the pawns.

Have a move in mind that feels right? Pick "For my move" in the Plan tab, and you get a plan built on your move. The
move need not be the best one, only good enough to play. Claude tries the plan out with Stockfish before it writes,
and tells you what the move costs. When no good plan goes with it, it says so.

How it works:
- Stockfish 19 runs in your browser and analyses the moves: the evaluation after every move of each
  line, captures, checks, attacks, trapped pieces and the opponent's threats.
- An older version, Stockfish 15, scores things a player can name, such as king safety, mobility and pawn
  structure. That helps to explain the positional part.
- Claude, Anthropic's AI, puts those facts into words (or, with an OpenRouter key, a model OpenRouter picks,
  if you choose Auto). It first suggests positional ideas. The
  extension checks each idea on the board and drops those that do not hold.
- The answer is checked too: the extension plays through every line of moves in it, and runs the board checks
  Claude gives for its claims. If something does not hold, the answer is sent back once to be corrected.
- With the Ask Stockfish switch on (it is off by default; on is slower), and always in a plan for your own move, Claude skips that step and tries moves of its
  own with Stockfish before it writes. Stockfish then also looks at the lines in the finished answer, and extra
  points are folded under "More to check".

What you need:
- A lichess account, logged in.
- Your own API key, from Anthropic or OpenRouter. This is a paid access code, billed separately from a
  Claude subscription. The company it is from charges you for each answer: by our estimate often 10 cents
  or more with the default model setting. The key is saved only in this browser and sent only to that
  company.
- With an OpenRouter key you can also choose Auto: OpenRouter then picks the model each time. The cost varies.

Good to know:
- The position, the moves, the engine's analysis and short reasons from earlier answers about the same game
  are sent to Anthropic to write the answer. With an OpenRouter key they are sent to OpenRouter, which passes
  them on to the company that runs the model and, with Auto, to a second model that chooses it.
- The answers are written by AI from the engine's facts. They can still be wrong, or miss the deeper reason.
- Standard chess only, no variants. Answers are in English.

Fair play: chess-explain does not help you during a game. Before every explanation and every plan it asks
lichess whether you are playing one, correspondence games included. If you are, or if it cannot check, it
refuses. It works where lichess allows its own engine, and also in studies whose author turned that
engine off.

Free and open source (GPL-3.0): https://github.com/anavalo/chess-explain

If it helps you, you can support it on Ko-fi: https://ko-fi.com/anavalo

chess-explain is not affiliated with lichess, Stockfish, Anthropic or OpenRouter.

**Screenshots:** both 1280×800, in this order: a plan (`screenshot-plan.png`), because it shows the
positional side first, and an explanation (`screenshot.png`).

**Small promo tile** (optional): 440×280.

## Privacy practices

**Single purpose:**
Explain, in plain language, the chess engine's analysis of the position open on lichess.org: why it
prefers one move over another, and what plan its best line follows.

**Permission justifications:**
- `sidePanel`: the extension's whole interface is a side panel next to the lichess board.
- `scripting`: when the user clicks Explain or Find plan, reads the position, lichess's engine move, the
  last move played, the next few moves of the line, the moves since the last capture or pawn move when a
  position has repeated, the id of the game or study chapter and the username from the open lichess tab. After an explanation, reads the board again to prepare the next moves. Plays a
  line the user clicks, draws the answer's and the plan's arrows and circles on that board, and clears them.
  When the user clicks Punish, plays the losing move there, starts lichess's own practice mode and hides
  lichess's move list meanwhile.
- `storage`: stores, on this computer only (`chrome.storage.local`, not synced), the user's API
  key, their settings, their recent answers, and short notes on the reasons already given in recent games.
- Host permission `https://lichess.org/*`: needed to read the board from lichess tabs and to call
  lichess's public API for the fair-play check (is the user playing a game right now).

**Remote code:** No. All code, including the Stockfish WebAssembly builds, is in the package.

**Data usage:**
- Authentication information: the user's API key, stored locally. An Anthropic key is sent only to
  api.anthropic.com, an OpenRouter key only to openrouter.ai.
- Website content: the chess position and moves on the lichess page, with the Stockfish analysis of them
  and short reasons from earlier answers in the same game, sent to write the explanation or the plan
  to Anthropic, or with an OpenRouter key to OpenRouter, which passes them on to the company that
  runs the model and, with its Auto setting, to a second model that chooses it; the lichess username, sent only to lichess for the fair-play check.

Certify all three: data is not sold to third parties, not used or transferred for purposes unrelated to
the single purpose, and not used to determine creditworthiness or for lending.

**Privacy policy URL:** https://github.com/anavalo/chess-explain/blob/main/PRIVACY.md
