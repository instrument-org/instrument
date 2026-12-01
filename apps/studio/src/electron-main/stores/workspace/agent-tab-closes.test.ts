import { type WindowTabs } from "@/client/components/window/tab-model";
import { groupHref } from "@/client/components/window/window-href";
import { type TabId } from "@/shared/tabs";
import { type ChatId } from "@instrument-org/workspace/electron";
import { describe, expect, it } from "vitest";

import { agentCloseOnList, agentTabClose } from "./agent-tab-closes";

const CHAT = "chat-a" as ChatId;
const state: WindowTabs = {
  activeByGroup: {},
  groups: { "group:pinned": { pinned: true } },
  tabs: [
    {
      group: "group:a",
      href: `/chats/${CHAT}`,
      id: "chat-tab",
      kind: "screen",
    },
    {
      group: "group:a",
      id: "page",
      kind: "page",
      openedAt: 0,
      openedBy: CHAT,
      url: "https://example.com/",
    },
    { group: "group:b", href: "/settings", id: "b1", kind: "screen" },
    { group: "group:pinned", href: "/settings", id: "p1", kind: "screen" },
  ],
};
const made = {
  hostedPageOwner: (id: string) => (id === "file-page" ? "b1" : undefined),
  newTabId: "new-tab",
  personUsed: () => false,
};

describe("an agent's close as main makes it", () => {
  it("closes a tab, off the closed list when it is the agent's own and never used", () => {
    expect(
      agentTabClose(state, { action: { kind: "close", tabId: "page" } }, made),
    ).toEqual({
      answer: { tabId: "page" },
      closed: { group: "group:a", keeps: false, tab: "page" },
      commands: [{ args: ["page"], op: "closeTab" }],
    });
  });

  it("keeps an agent's tab the person used", () => {
    expect(
      agentTabClose(
        state,
        { action: { kind: "close", tabId: "page" } },
        { ...made, personUsed: (id) => id === "page" },
      ),
    ).toMatchObject({
      closed: { group: "group:a", keeps: true, tab: "page" },
    });
  });

  it("closes a group with its last tab", () => {
    expect(
      agentTabClose(state, { action: { kind: "close", tabId: "b1" } }, made),
    ).toEqual({
      answer: { tabId: "b1" },
      closed: { group: "group:b", keeps: true },
      commands: [{ args: ["group:b"], op: "dropGroup" }],
    });
  });

  it("leaves a pinned group a new tab in place of its last", () => {
    expect(
      agentTabClose(state, { action: { kind: "close", tabId: "p1" } }, made),
    ).toMatchObject({
      commands: [
        {
          args: [
            {
              group: "group:pinned",
              href: "/chats",
              id: "new-tab",
              kind: "screen",
            },
            { group: "group:pinned", select: false },
          ],
          op: "openInGroup",
        },
        { args: ["p1"], op: "closeTab" },
      ],
    });
  });

  it("answers whether a whole group went where Undo brings it back", () => {
    const close = { action: { group: "group:a", kind: "closeGroup" as const } };
    expect(agentTabClose(state, close, made)).toMatchObject({
      answer: { isListed: true },
    });
    expect(
      agentTabClose(
        state,
        { action: { group: "group:gone", kind: "closeGroup" } },
        made,
      ),
    ).toEqual({ error: "no tab group group:gone is open." });
  });

  it("answers a tab no group has as no open tab", () => {
    expect(
      agentTabClose(state, { action: { kind: "close", tabId: "other" } }, made),
    ).toEqual({ error: "no tab other is open." });
  });

  it("closes the tab a page is drawn inside, by the page's id", () => {
    expect(
      agentTabClose(
        state,
        { action: { kind: "close", tabId: "file-page" } },
        made,
      ),
    ).toMatchObject({
      answer: { tabId: "b1" },
      commands: [{ args: ["group:b"], op: "dropGroup" }],
    });
  });
});

describe("what an agent's close puts on the closed list", () => {
  const empty = { recentlyClosed: [], selectedId: null, tabs: [] };
  const id = "entry" as TabId;

  it("puts a tab on the list at its group's address", () => {
    const add = agentCloseOnList(
      state,
      { group: "group:b", keeps: true, tab: "b1" },
      id,
    );
    expect(add?.(empty).recentlyClosed).toMatchObject([
      { id, pathname: groupHref("group:b") },
    ]);
  });

  it("puts a whole group on the list with its pin", () => {
    const add = agentCloseOnList(
      state,
      { group: "group:pinned", keeps: true },
      id,
    );
    expect(add?.(empty).recentlyClosed).toMatchObject([{ id, pinned: true }]);
  });

  it("puts nothing on the list for a close that keeps nothing", () => {
    expect(
      agentCloseOnList(state, { group: "group:a", keeps: false }, id),
    ).toBeUndefined();
  });
});
