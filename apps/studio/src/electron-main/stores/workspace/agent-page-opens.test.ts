import { type WindowTab } from "@/client/atoms/window";
import { NO_CHAT_TAB } from "@/client/components/window/agent-opens";
import {
  joinTabGroups,
  splitTabGroups,
} from "@/client/components/window/tab-members";
import {
  keepPageWithNoGroup,
  type WindowTabs,
} from "@/client/components/window/tab-model";
import {
  applyTabCommand,
  type TabOpValue,
} from "@/client/components/window/tab-ops";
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

  it("gives a page it kept with no group its chat's group, under its own id, and none again once it has one", () => {
    const adopt = {
      action: { kind: "adopt" as const, tabId: ID, url: page.url },
      chatId: CHAT,
    };
    const kept = keepPageWithNoGroup(
      { activeByGroup: { "group:a": "chat-tab" }, tabs },
      { id: ID, openedAt: 0, openedBy: CHAT, url: page.url },
    );
    const given = agentPageOpen(kept.tabs, () => true, adopt, made);
    if (given === undefined || "error" in given || !given.command) {
      throw new Error("no change gave the page its tab");
    }
    const { args, op } = given.command;
    const after = applyTabCommand(
      kept,
      { onScreen: undefined },
      { args, op },
    ).state;
    expect(after.tabs.find((tab) => tab.id === ID)).toMatchObject({
      group: "group:a",
      openedBy: CHAT,
      url: page.url,
    });
    expect(after.tabs.filter((tab) => tab.id === ID)).toHaveLength(1);
    expect(agentPageOpen(after.tabs, () => true, adopt, made)).toEqual({
      group: "group:a",
      id: ID,
    });
  });

  /**
   * A page with no tab given its group beside the chat on the right, taking
   * the place of a blank New Tab that is all the left side has, with the
   * keyboard; and the group it was given. The tabs are read back as main
   * keeps them (`splitTabGroups`) before and after, as main reads them for
   * each change.
   */
  function adoptedOverBlankNewTab() {
    const asKept = (state: WindowTabs) =>
      joinTabGroups(new Map(splitTabGroups(state)));
    const kept = asKept(
      keepPageWithNoGroup(
        {
          activeByGroup: { "group:a": "new-tab" },
          besideByGroup: { "group:a": "chat-tab" },
          tabs: [
            { group: "group:a", href: "/chats", id: "new-tab", kind: "screen" },
            {
              group: "group:a",
              href: `/chats/${CHAT}`,
              id: "chat-tab",
              kind: "screen",
              side: 1,
            },
            ...tabs.slice(1),
          ],
        },
        { id: ID, openedAt: 0, openedBy: CHAT, url: page.url },
      ),
    );
    const open = agentPageOpen(
      kept.tabs,
      () => true,
      { action: { kind: "adopt", tabId: ID, url: page.url }, chatId: CHAT },
      made,
    );
    if (open === undefined || "error" in open || !open.command) {
      throw new Error("no change gave the page its tab");
    }
    const adopted = applyTabCommand(
      kept,
      { onScreen: undefined },
      open.command,
    );
    // The value of the change `open.command` names.
    const placed = adopted.value as TabOpValue<"adoptPageBesideChat">;
    if (placed === undefined || !("given" in placed)) {
      throw new Error("the page was not given its tab");
    }
    expect(adopted.state.tabs.some((tab) => tab.id === "new-tab")).toBe(false);
    return { adopted: asKept(adopted.state), given: placed.given, kept };
  }

  it("puts a page given a group for a show the window refused back with none, and the blank New Tab it took the place of back up", () => {
    const { adopted, given, kept } = adoptedOverBlankNewTab();
    const back = applyTabCommand(
      adopted,
      { onScreen: undefined },
      { args: [given], op: "pageBackToNoGroup" },
    ).state;

    // As main keeps them.
    expect(splitTabGroups(back)).toEqual(splitTabGroups(kept));
  });

  it("leaves a page given a group where it is once the group has changed since", () => {
    const { adopted, given } = adoptedOverBlankNewTab();
    const moved = applyTabCommand(
      adopted,
      { onScreen: undefined },
      { args: ["chat-tab"], op: "selectTab" },
    ).state;

    expect(
      applyTabCommand(
        moved,
        { onScreen: undefined },
        { args: [given], op: "pageBackToNoGroup" },
      ).state,
    ).toEqual(moved);
  });

  it("gives no tab to a page main does not keep", () => {
    expect(
      agentPageOpen(
        tabs,
        () => true,
        {
          action: { kind: "adopt", tabId: ID, url: page.url },
          chatId: CHAT,
        },
        made,
      ),
    ).toEqual({ error: `no tab ${ID} is open.` });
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
