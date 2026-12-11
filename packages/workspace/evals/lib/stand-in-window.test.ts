import { afterEach, expect, it } from "vitest";

import { tabStanding } from "../../src/lib/capabilities/window";
import { askWindow } from "../../src/lib/chat/window-tab";
import { ChatIdSchema } from "../../src/schemas/chat-id";
import { StoreId } from "../../src/schemas/store-id";
import { createStandInWindow } from "./stand-in-window";

const chatId = ChatIdSchema.parse("2026-11-17-stand-in");
let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  stop = undefined;
});

// What the agent is told about its own pages has to be what the app tells
// it: a new chat is alone in its group, a page given its tab waits behind
// the chat until the agent acts in it, and then comes up beside the chat, so
// a run never hears its page is in view when the app would say it is hidden.
it("keeps a new chat's page behind it until the agent acts in it, then shows it beside", async () => {
  const window = createStandInWindow();
  await window.lay(undefined);
  stop = window.listen();
  const tabId = StoreId.newTabId();
  await askWindow({
    action: { kind: "adopt", tabId, url: "https://example.com/" },
    askedBy: chatId,
    group: chatId,
  });
  expect(await tabStanding(chatId, tabId)).toMatchInlineSnapshot(`
    {
      "place": "hidden in the group's one side, behind you; it comes up beside you when you click or type in it",
      "shown": false,
    }
  `);
  await askWindow({
    action: { kind: "bringAcross", tabId },
    askedBy: chatId,
    group: chatId,
  });
  expect(await tabStanding(chatId, tabId)).toMatchInlineSnapshot(`
    {
      "place": "showing on the right side, beside you",
      "shown": true,
    }
  `);
});

it("brings the page on a handed-over file up beside the chat, as one tab", async () => {
  const window = createStandInWindow();
  await window.lay(undefined);
  stop = window.listen();
  const tabId = StoreId.newTabId();
  await askWindow({
    action: { kind: "adopt", tabId, url: "file:///work/chat/site/index.html" },
    askedBy: chatId,
    group: chatId,
  });
  const handed = await askWindow({
    action: { kind: "handOver", path: "site/index.html" },
    askedBy: chatId,
    group: chatId,
  });
  expect(handed?.tabId).toBe(tabId);
  expect(await tabStanding(chatId, tabId)).toMatchInlineSnapshot(`
    {
      "place": "showing on the right side, beside you",
      "shown": true,
    }
  `);
});
