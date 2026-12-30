import { beforeEach, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { chatDeletion } from "./record-changes";
import {
  isUndoOffered,
  offerUndo,
  takeUndoOffer,
  undoOfferStands,
} from "./undo-offers";

const plums = ChatIdSchema.parse("2026-12-01-plums");
const figs = ChatIdSchema.parse("2026-12-01-figs");
/** Longer than an offer ends in once nothing holds it. */
const AFTER_ITS_END = 3000;
const PAST_ANY = 10 * 60 * 1000;

let over: string[];

beforeEach(() => {
  vi.useFakeTimers();
  over = [];
  return () => {
    vi.runAllTimers();
    vi.useRealTimers();
  };
});

const offer = () =>
  offerUndo([plums, figs], (chats) => {
    over.push(...chats);
  });

/** An offer shown by a window, which stops showing it by `gone`. */
function shown(id: string) {
  const window = new AbortController();
  const seen = { ended: false };
  void (async () => {
    for await (const _ of undoOfferStands(id, window.signal)) {
      // Up.
    }
    seen.ended = true;
  })();
  return { gone: () => window.abort(), seen };
}

/** Puts a chat back as `delete-chat.ts` does. */
const back = (chat: typeof plums) => {
  chatDeletion({ chat, did: "back" });
  return Promise.resolve();
};

it("is over moments after the toast that shows it goes, with an Undo pressed as it went still taken", async () => {
  const first = offer();
  const window = shown(first);
  await vi.advanceTimersByTimeAsync(20_000);
  window.gone();
  await vi.advanceTimersByTimeAsync(500);
  expect(over).toEqual([]);
  expect(await takeUndoOffer(first, back)).toEqual({
    back: [plums, figs],
    failed: [],
  });

  const second = offer();
  shown(second).gone();
  await vi.advanceTimersByTimeAsync(AFTER_ITS_END);
  expect(over).toEqual([plums, figs]);
  expect(isUndoOffered(plums)).toBe(false);
  expect(await takeUndoOffer(second, back)).toBeUndefined();
});

it("takes itself down after a minute however long the toast is hovered, before it stops working", async () => {
  const id = offer();
  const { seen } = shown(id);
  await vi.advanceTimersByTimeAsync(59_000);
  expect(seen.ended).toBe(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(seen.ended).toBe(true);
  expect({ isOffered: isUndoOffered(plums), over }).toEqual({
    isOffered: true,
    over: [],
  });
  await vi.advanceTimersByTimeAsync(AFTER_ITS_END);
  expect(over).toEqual([plums, figs]);
});

it("counts its minute from when its toast shows, and ends where none ever does", async () => {
  const late = offer();
  await vi.advanceTimersByTimeAsync(50_000);
  shown(late);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(over).toEqual([]);
  await vi.advanceTimersByTimeAsync(PAST_ANY);
  expect(over).toEqual([plums, figs]);

  offer();
  await vi.advanceTimersByTimeAsync(PAST_ANY);
  expect(over).toHaveLength(4);
});

it("stands, for as long as the first did, for a chat that could not be put back", async () => {
  const id = offer();
  const window = shown(id);
  const taking = takeUndoOffer(id, async (chat) => {
    // Its toast goes as it is pressed.
    window.gone();
    await vi.advanceTimersByTimeAsync(AFTER_ITS_END);
    if (chat === plums) {
      await back(chat);
    }
  });
  expect(await taking).toEqual({ back: [plums], failed: [figs] });
  expect(over).toEqual([]);

  const { seen } = shown(id);
  expect(await takeUndoOffer(id, back)).toEqual({ back: [figs], failed: [] });
  await vi.advanceTimersByTimeAsync(PAST_ANY);
  expect({ over, seen }).toEqual({ over: [], seen: { ended: true } });
});

it("goes from the screen once every chat in it came back another way", async () => {
  const id = offer();
  const { seen } = shown(id);
  chatDeletion({ chat: plums, did: "back" });
  await vi.advanceTimersByTimeAsync(0);
  expect(seen.ended).toBe(false);
  chatDeletion({ chat: figs, did: "back" });
  await vi.advanceTimersByTimeAsync(PAST_ANY);
  expect({ over, seen }).toEqual({ over: [], seen: { ended: true } });
});
