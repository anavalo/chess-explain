# chess-explain privacy policy

Last updated: 2026-12-27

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
click goes to Anthropic.

## Where data goes

- **lichess.org:** your username is sent to lichess's public API to check that you are not playing a
  game (the fair-play check).
- **Anthropic (api.anthropic.com):** the position, the moves, the Stockfish analysis of them, and short
  reasons from earlier explanations of the same game are sent to Anthropic's API, using your own API
  key, to write the explanation or the plan. Anthropic's
  [privacy policy](https://www.anthropic.com/legal/privacy) applies to that request.

Stockfish runs inside the extension; no analysis is sent anywhere else.

## What it stores

Your Anthropic API key is stored in `chrome.storage.local`: on this computer, in this browser profile
only, not synced. It is sent only to api.anthropic.com. You can remove it at any time by saving an
empty key in the panel's settings, or by removing the extension.

The extension also stores, in the same place, your settings, your last 200 explanations, and short reasons
from up to 50 games with the id of the game or chapter, so that it does not repeat itself. Saving an empty
key removes only the key; removing the extension removes everything.

The extension does not sell or share data, and does not use it for anything other than writing the
explanation or the plan you asked for.

## Contact

Questions or issues: <https://github.com/anavalo/chess-explain/issues>
