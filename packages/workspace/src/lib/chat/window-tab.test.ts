import { afterEach, beforeEach, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { type WindowTabAction } from "../../schemas/window-tab";
import { browserTargetOf } from "../../types";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { chatPageTabs } from "./chat-page-tabs";
import {
  forgetTablessPage,
  keepTablessPage,
  tablessPagesOf,
} from "./tabless-pages";
import { askWindow } from "./window-tab";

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
  setWorkspaceConfig({
    ...before,
    answerTabAsk: ({ action }) => {
      asked.push(action);
      if (action.kind === "adopt") {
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
        return Promise.resolve();
      },
      getTargetAddress: () => "https://example.com/menu",
    },
  });
  keepTablessPage({ chatId, tabId, targetId });
});

afterEach(() => {
  forgetTablessPage(tabId);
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
