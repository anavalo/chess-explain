import { inTab, lichessBoard } from './lichess.ts';

// The panel belongs to lichess tabs only: off by default, switched on per lichess tab. Chrome keeps a
// tab's panel when you switch away and hides it there, so other tabs never show it.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
chrome.sidePanel.setOptions({ enabled: false });

const LICHESS = 'https://lichess.org/';
// tab.url is undefined outside lichess: the host permission covers lichess only
const sync = (tabId: number, url: string | undefined) => url?.startsWith(LICHESS)
  ? chrome.sidePanel.setOptions({ tabId, path: 'panel.html', enabled: true })
  : chrome.sidePanel.setOptions({ tabId, enabled: false });

chrome.tabs.onUpdated.addListener((tabId, _, tab) => sync(tabId, tab.url));
// lichess tabs that were open before the extension was installed or the browser restarted
chrome.tabs.query({ url: `${LICHESS}*` }).then(tabs => tabs.forEach(t => sync(t.id!, t.url)));

// Explain and Find plan draw on the lichess board, and a hunt hides its move list: the panel says on which tab (see hold()
// in panel.ts). When the panel closes, its port drops: undo both there. Another tab's panel keeps its own.
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'panel') return;
  let tab: number | null = null;
  port.onMessage.addListener((t: number | null) => { tab = t; });
  port.onDisconnect.addListener(() => {
    if (tab === null) return;
    const board = lichessBoard(inTab(tab));
    board.clear().catch(() => {});
    board.hide(false).catch(() => {});
  });
});
