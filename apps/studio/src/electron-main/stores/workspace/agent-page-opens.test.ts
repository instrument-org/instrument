import { type WindowTab } from "@/client/atoms/window";
import { NO_CHAT_TAB } from "@/client/components/window/agent-opens";
import { type ChatId, StoreId } from "@instrument-org/workspace/electron";
import { describe, expect, it } from "vitest";

import {
  agentPageInNamedGroup,
  agentPageOpen,
  chatGroupGiven,
} from "./agent-page-opens";

const CHAT = "chat-a" as ChatId;
const ID = StoreId.TabSchema.parse(`tab_${"1".padStart(26, "0")}`);
const tabs: WindowTab[] = [
  { group: "group:a", href: `/chats/${CHAT}`, id: "chat-tab", kind: "screen" },
  { group: "group:b", href: "/settings", id: "b1", kind: "screen" },
];
const made = { id: ID, now: 5 };
const page = { kind: "page" as const, url: "https://example.com/" };

describe("an agent's page as main places it", () => {
  it("opens beside its chat's tab, in the chat's group", () => {
    expect(
      agentPageOpen(
        tabs,
        () => true,
        {
          action: { kind: "open", show: false, target: page },
          chatId: CHAT,
        },
        made,
      ),
    ).toEqual({
      command: {
        args: [
          {
            ask: { chatTab: "chat-tab", isOnScreen: true, isShown: false },
            id: ID,
            openedAt: 5,
            openedBy: CHAT,
            url: page.url,
          },
        ],
        guest: { id: ID, url: page.url },
        op: "openPageBesideChat",
      },
      group: "group:a",
      id: ID,
    });
  });

  it.each(["behind", "front"] as const)(
    "says whether a window has the chat's group up, and that the page may open %s",
    (flag) => {
      expect(
        agentPageOpen(
          tabs,
          () => true,
          {
            action: { [flag]: true, kind: "open", show: true, target: page },
            chatId: CHAT,
          },
          made,
          () => false,
        ),
      ).toMatchObject({
        command: {
          args: [
            {
              ask: {
                chatTab: "chat-tab",
                [flag]: true,
                isOnScreen: false,
                isShown: true,
              },
            },
          ],
        },
      });
    },
  );

  it("opens into a group it named behind what a window has up there, or up when asked to", () => {
    const state = { activeByGroup: { "group:b": "b1" }, tabs };
    const opened = (front: boolean) => {
      const open = agentPageInNamedGroup(
        state,
        { front, group: "group:b", isOnScreen: true, url: page.url },
        made,
      );
      return "error" in open
        ? open
        : { behind: open.behind, placing: open.command.args[1] };
    };
    expect(opened(false)).toEqual({
      behind: true,
      placing: { after: "b1", group: "group:b", select: false },
    });
    expect(opened(true)).toEqual({
      behind: false,
      placing: { after: "b1", group: "group:b", select: true },
    });
  });

  it("opens nothing for a chat whose tab no open window lists", () => {
    expect(
      agentPageOpen(
        tabs,
        () => false,
        {
          action: { kind: "open", show: false, target: page },
          chatId: CHAT,
        },
        made,
      ),
    ).toEqual({ error: NO_CHAT_TAB });
  });

  it("leaves a window to answer a screen, or a group the agent named that is not its chat's", () => {
    for (const action of [
      { kind: "open", show: false, target: { address: "x", kind: "app" } },
      { group: "group:b", kind: "open", show: false, target: page },
      { kind: "close", tabId: "b1" },
    ] as const) {
      expect(
        agentPageOpen(tabs, () => true, { action, chatId: CHAT }, made),
      ).toBeUndefined();
    }
  });

  it("refuses a page to show with no address", () => {
    expect(
      agentPageOpen(
        tabs,
        () => true,
        { action: { kind: "open", show: true, target: { kind: "page" } } },
        made,
      ),
    ).toEqual({ error: "a tab on screen needs an address." });
  });

  it("gives a page it made its tab as it is, and none again once it has one", () => {
    const adopt = {
      action: { kind: "adopt" as const, tabId: ID, url: page.url },
      chatId: CHAT,
    };
    expect(agentPageOpen(tabs, () => true, adopt, made)).toMatchObject({
      command: { guest: { id: ID, isLoaded: true } },
      id: ID,
    });
    expect(
      agentPageOpen(
        [...tabs, { group: "group:a", id: ID, kind: "page", openedAt: 0 }],
        () => true,
        adopt,
        made,
      ),
    ).toEqual({ group: "group:a", id: ID });
  });
});

describe("a chat's group given with no window open", () => {
  it("has the chat's tab, in a group of its own", () => {
    expect(
      chatGroupGiven(tabs, "chat-b" as ChatId, { group: "group:c", id: ID }),
    ).toEqual({
      args: [
        { group: "group:c", href: "/chats/chat-b", id: ID, kind: "screen" },
        { group: "group:c", select: true },
      ],
      op: "openInGroup",
    });
  });

  it("is none for a chat with a tab in any group", () => {
    expect(
      chatGroupGiven(tabs, CHAT, { group: "group:c", id: ID }),
    ).toBeUndefined();
  });
});
