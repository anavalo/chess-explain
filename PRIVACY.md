# chess-explain privacy policy

Last updated: 2026-12-29

chess-explain is a browser extension that explains chess moves on lichess.org. It has no server of its
own, collects no analytics, and its developer receives no data from it.

## What it reads

When you click **Explain** or **Find plan**, the extension reads from the lichess tab you have open:

- the position on the board (FEN), lichess's top engine move, the next few moves of the game,
  the last move played with the position before it, and, when the game has repeated a position, its moves
  since the last capture or pawn move;
- the id of the game or study chapter;
- your lichess username, as shown on the page.

It reads nothing from other sites, and nothing from the board until you click one of these buttons. After
an explanation it reads the board again and repeats the fair-play check, to prepare the next moves. The
**Punish** button under an explained move also reads the board and repeats that check; nothing from that
click goes to Anthropic or OpenRouter.

## Where data goes

- **lichess.org:** your username is sent to lichess's public API to check that you are not playing a
  game (the fair-play check).
- **Anthropic (api.anthropic.com), if your key is from Anthropic:** the position, the moves, the Stockfish
  analysis of them, and short reasons from earlier explanations of the same game are sent to Anthropic's
  API, using your own API key, to write the explanation or the plan. Anthropic's
  [privacy policy](https://www.anthropic.com/legal/privacy) applies to that request.
- **OpenRouter (openrouter.ai), if your key is from OpenRouter:** the same data goes to OpenRouter's API
  instead, using your own API key. OpenRouter passes it on, without the key, to the company that runs the
  model. With the Claude setting the model is made by Anthropic, but OpenRouter chooses who runs it, for
  example Anthropic, Google, Microsoft or Amazon. With the Auto setting OpenRouter picks the model for each
  request (the extension asks for one made by Anthropic or OpenAI), and the model that makes that
  choice, which another company may run, reads the request too. OpenRouter's
  [privacy policy](https://openrouter.ai/privacy) and those of the companies that run these models apply.

With **Ask Stockfish** on (it is off by default), the model also asks for moves to be tried. Stockfish's lines for them go to the same company, and
your username is checked with lichess again before each round of questions and before Stockfish checks the finished text.

Stockfish runs inside the extension; no analysis is sent anywhere else.

## What it stores

Your API key is stored in `chrome.storage.local`: on this computer, in this browser profile
only, not synced. A key that starts with sk-or- is sent only to openrouter.ai, and any other key only to
api.anthropic.com. You can remove it at any time with **Remove key** in the panel's settings, or by
removing the extension.

The extension also stores, in the same place, your settings, your last 200 explanations, and short reasons
from up to 50 games with the id of the game or chapter, so that it does not repeat itself. **Remove key**
removes only the key; removing the extension removes everything.

The extension does not sell or share data, and does not use it for anything other than writing the
explanation or the plan you asked for.

## Contact

Questions or issues: <https://github.com/anavalo/chess-explain/issues>
