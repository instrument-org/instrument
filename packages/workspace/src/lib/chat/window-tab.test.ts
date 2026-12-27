import { afterEach, beforeEach, expect, it } from "vitest";
import { whenDestroyedOf } from "../../test/helpers/browser-events";

import { publisher } from "../../rpc/publisher";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { type WindowTabAction } from "../../schemas/window-tab";
import { browserTargetOf } from "../../types";
import { createTablessPagesHost } from "../../test/helpers/tabless-pages-host";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { chatPageTabs, chatTabs } from "./chat-page-tabs";
import { askWindow, tablessPagesOf } from "./window-tab";

const chatId = ChatIdSchema.parse("read-the-menu");
const otherChat = ChatIdSchema.parse("plan-the-trip");
const tabId = StoreId.newTabId();
const targetId = browserTargetOf(tabId);

/** What reached the window, and the pages the browser closed. */
let asked: WindowTabAction[];
/** A tab main gave a page, and how many lists before the window has it. */
let adopted: undefined | { id: string; lists: number };
/** The page tabs the window lists for the chat. */
let listed: { id: string; kind: "page"; title: string; url: string }[];
let closed: string[];
const before = getWorkspaceConfig();

beforeEach(() => {
  asked = [];
  closed = [];
  listed = [];
  adopted = undefined;
  const host = createTablessPagesHost();
  /** What hears each page go, as the browser tells it. */
  const going = new Map<string, () => void>();
  setWorkspaceConfig({
    ...before,
    tablessPages: host.tablessPages,
    answerTabAsk: ({ action }) => {
      asked.push(action);
      if (action.kind === "adopt") {
        // The host gives the page a group, so it has a tab now.
        host.forget(action.tabId);
        // The window has the tab main gave from its second list on.
        adopted = { id: action.tabId, lists: 2 };
        return Promise.resolve({ tabId: action.tabId });
      }
      if (action.kind === "list") {
        if (adopted !== undefined && --adopted.lists === 0) {
          listed = [
            ...listed,
            { id: adopted.id, kind: "page", title: "", url: "" },
          ];
        }
        return Promise.resolve({ pages: listed });
      }
      return Promise.resolve({});
    },
    browser: {
      ...before.browser,
      closeTarget: (id) => {
        closed.push(id);
        going.get(id)?.();
        return Promise.resolve();
      },
      getTargetAddress: () => "https://example.com/menu",
      whenTargetDestroyed: whenDestroyedOf((id, listener) => {
        going.set(id, listener);
        return () => going.delete(id);
      }),
    },
  });
  host.tablessPages.keep({ chatId, tabId, url: "https://example.com/menu" });
});

afterEach(() => {
  setWorkspaceConfig(before);
});

it("gives the chat's page with no tab its tab, at its address, and asks the window to bring it across once the window has it", async () => {
  await askWindow({
    action: { kind: "bringAcross", tabId },
    askedBy: chatId,
    group: chatId,
  });

  expect(asked).toEqual([
    { kind: "adopt", tabId, url: "https://example.com/menu" },
    { kind: "list" },
    { kind: "list" },
    { kind: "bringAcross", tabId },
  ]);
  expect(tablessPagesOf(chatId)).toEqual([]);
});

it("leaves another chat's page with no tab as it is", async () => {
  await askWindow({
    action: { kind: "show", tabId },
    askedBy: otherChat,
    group: otherChat,
  });

  expect(asked).toEqual([{ kind: "show", tabId }]);
  expect(tablessPagesOf(chatId)).toHaveLength(1);
});

it("leaves a page with no tab with none when the window refuses to show it", async () => {
  const config = getWorkspaceConfig();
  setWorkspaceConfig({
    ...config,
    // The show goes to the window, which refuses it: the person is working
    // on the side it would come up on.
    answerTabAsk: (ask) =>
      ask.action.kind === "show"
        ? Promise.resolve(undefined)
        : (config.answerTabAsk?.(ask) ?? Promise.resolve(undefined)),
  });
  const stop = publisher.subscribe("window.tab", (ask) => {
    publisher.publish("window.tabDone", {
      id: ask.id,
      requestId: ask.requestId,
      tabId,
      unshown: true,
    });
  });
  try {
    const answer = await askWindow({
      action: { kind: "show", tabId },
      askedBy: chatId,
      group: chatId,
    });
    expect(answer?.unshown).toBe(true);
  } finally {
    stop();
  }

  expect(tablessPagesOf(chatId)).toEqual([{ chatId, tabId, targetId }]);
});

it("closes a page with no tab in the browser, asking the window nothing", async () => {
  const answer = await askWindow({
    action: { kind: "close", tabId },
    askedBy: chatId,
    group: chatId,
  });

  expect(answer?.tabId).toBe(tabId);
  expect(closed).toEqual([targetId]);
  expect(asked).toEqual([]);
  expect(tablessPagesOf(chatId)).toEqual([]);
});

it("lists the chat's page with no tab after its tabs, once", async () => {
  const shown = StoreId.newTabId();
  listed = [{ id: shown, kind: "page", title: "Menu", url: "https://a.test/" }];

  expect(
    (await chatPageTabs(chatId))?.map((tab) => [tab.id, tab.tabless]),
  ).toEqual([
    [shown, undefined],
    [tabId, true],
  ]);

  listed = [
    ...listed,
    { id: tabId, kind: "page", title: "", url: "https://example.com/menu" },
  ];
  expect((await chatPageTabs(chatId))?.map((tab) => tab.id)).toEqual([
    shown,
    tabId,
  ]);
});

it("lists the tabs the chat's agents opened while the chat is in no tab group", async () => {
  const draft = StoreId.newTabId();
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    answerTabAsk: () =>
      Promise.resolve({
        opened: [{ id: draft, title: "Draft", url: "https://example.com/" }],
        windows: [
          {
            groups: [
              {
                focused: 0,
                group: { id: "group_a" },
                sides: [
                  {
                    tabs: [
                      {
                        address: "https://example.com/",
                        id: draft,
                        isUp: true,
                        kind: "website",
                        title: "Draft",
                      },
                    ],
                  },
                ],
                title: "Draft",
              },
            ],
          },
        ],
      }),
  });

  const tabs = await chatTabs(chatId);

  expect(tabs?.pages.map((page) => page.id)).toEqual([draft, tabId]);
  expect(tabs?.standing).toBeUndefined();
});

it("lists the chat's pages with no tab while the chat is in no tab group", async () => {
  // As the window answers for a chat open in none of its groups, one the
  // person drives from another computer: the windows, and no group's pages.
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    answerTabAsk: () => Promise.resolve({ windows: [{ groups: [] }] }),
  });

  const tabs = await chatTabs(chatId);

  expect(tabs?.pages.map((page) => page.id)).toEqual([tabId]);
  // Which tabs stand in a group of the chat's is not known, rather than none.
  expect(tabs?.standing).toBeUndefined();
});

it("sends the window the time the ask is waited for until", async () => {
  setWorkspaceConfig({ ...getWorkspaceConfig(), answerTabAsk: undefined });
  const controller = new AbortController();
  const asks = publisher.subscribe("window.tab", { signal: controller.signal });
  const askedAt = Date.now();
  const answer = askWindow({
    action: { kind: "list" },
    askedBy: otherChat,
    group: otherChat,
    timeoutMs: 20,
  });
  const { value: ask } = await asks.next();
  expect(ask?.deadline).toBeGreaterThanOrEqual(askedAt + 20);
  expect(ask?.deadline).toBeLessThanOrEqual(Date.now() + 20);
  await expect(answer).resolves.toBeUndefined();
  controller.abort();
});
