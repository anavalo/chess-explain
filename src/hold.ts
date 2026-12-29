// The hold: what this panel has changed on the lichess boards and must undo, i.e. the shapes it drew and the move list it
// hid. The panel says what each view draws and when a hunt starts or ends; the order of the changes is kept here.
import type { BoardShapes, LichessBoard, TabBoard } from './lichess.ts';

export type View = 'explain' | 'plan';
type Undo = Pick<LichessBoard, 'clear' | 'hide'>;
/** What the hold uses of a TabBoard. */
export type HeldBoard = Undo & Pick<TabBoard, 'tab' | 'draw'>;
interface Event<Args extends unknown[]> { addListener(heard: (...args: Args) => void): void }
/** The panel's end of its port to the background (a chrome.runtime.Port). */
export interface PanelPort { postMessage(tabs: number[]): void; onDisconnect: Event<[]> }
/** The background's end of it. */
export interface BackgroundPort { onMessage: Event<[number[]]>; onDisconnect: Event<[]> }

/** The panel's hold. `view()` is the view that shows, `activeBoard()` the lichess board in front or null, `connect()`
    opens a port to the background, which ends in undoOnClose().
    - draw(view, on, shapes): the shapes of `view`'s result, for the board `on` it was asked for: another tab may be in
      front by the time it arrives. They are on the board only while that view shows; null: none.
    - hunt(board): the player hunts on `board` for the reply that punishes the compared move, so Explain's shapes
      are on no board and lichess's move list is hidden on that one; null: the hunt is over. `hunting` says so from the call on.
    - viewChanged(): another view shows.
    Each resolves once the boards show it. The changes run one at a time, and each brings the boards to the latest state,
    so whatever is called meanwhile, the last call wins. */
export function boardHold({ view, activeBoard, connect }: { view: () => View; activeBoard: () => Promise<Undo & { tab: number } | null>; connect: () => PanelPort }) {
  const shapes: Record<View, { on: HeldBoard; shapes: BoardShapes } | null> = { explain: null, plan: null };
  let hunted: HeldBoard | null = null;
  let lit: HeldBoard | null = null, hid: HeldBoard | null = null; // the boards drawn on and with the move list hidden
  let port: PanelPort | null = null, last: Promise<void> = Promise.resolve();

  /** Tells the background which tabs to undo when this port closes, i.e. when the panel closes. Chrome also stops an idle
      background after 30 s, which closes the port: then connect again. */
  function report() {
    const tabs = [lit, hid].flatMap(b => b ? [b.tab] : []);
    if (!port) {
      if (!tabs.length) return;
      port = connect();
      port.onDisconnect.addListener(() => { port = null; report(); });
    }
    port.postMessage(tabs);
  }
  async function apply() {
    const now = hunted && view() === 'explain' ? null : shapes[view()], [wasLit, wasHid] = [lit, hid];
    [lit, hid] = [now && now.on, hunted];
    report(); // before the changes: a panel closed halfway is undone too
    // nothing drawn by this panel: what an earlier one left on the board in front goes too
    const old = wasLit ?? (now ? null : await activeBoard()), moved = wasHid?.tab !== hid?.tab;
    await Promise.all([
      old?.tab !== now?.on.tab && old?.clear(),
      now?.on.draw(now.shapes),
      moved && wasHid?.hide(false),
      moved && hid?.hide(true),
    ].map(change => change && change.catch(console.error))); // a tab closed meanwhile fails its own change only
  }
  const sync = () => (last = last.then(apply, apply));

  return {
    get hunting() { return hunted !== null; },
    draw(name: View, on: HeldBoard, drawn: BoardShapes | null) {
      shapes[name] = drawn && { on, shapes: drawn };
      return sync();
    },
    hunt(board: HeldBoard | null) {
      if (hunted?.tab === board?.tab) return last;
      hunted = board;
      return sync();
    },
    viewChanged: sync,
  };
}

/** In the background: undoes a panel's hold when its `port` closes. Another tab's panel keeps its own. */
export function undoOnClose(port: BackgroundPort, boardOf: (tab: number) => Undo) {
  let tabs: number[] = [];
  port.onMessage.addListener(held => { tabs = held; });
  port.onDisconnect.addListener(() => {
    for (const board of tabs.map(boardOf)) {
      board.clear().catch(() => {});
      board.hide(false).catch(() => {});
    }
  });
}
