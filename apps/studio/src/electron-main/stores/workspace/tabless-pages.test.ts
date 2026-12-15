import { type TabCommand } from "@/client/components/window/tab-ops";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeOfAsk, tabMembersIn } from "./tab-service";
import { tablessPages } from "./tabless-pages";

/** The groups every window shares, as main keeps them. */
const kept = vi.hoisted(() => ({ groups: {} as Record<string, unknown> }));
/** What hears each page's guest go, by the page's id. */
const going = vi.hoisted(() => new Map<string, () => void>());

vi.mock("./kept-state", () => ({
  keptTabsOf: (
    _windowId: string | undefined,
    { isPrivate }: { isPrivate?: boolean } = {},
  ) => ({ groups: isPrivate === true ? {} : kept.groups, own: {} }),
}));
vi.mock("./serve-tab-asks", async () => {
  const { outcomeOfAsk: apply, tabMembersIn: membersIn } =
    await import("./tab-service");
  return {
    askTabsInMain: ({ args, op }: TabCommand) => {
      const { changes, value } = apply(
        new Map(membersIn("groups", kept.groups)),
        { command: { args, op }, id: "main" },
      );
      const groups = { ...kept.groups };
      for (const [, key, member] of changes) {
        if (member === undefined) {
          delete groups[key];
        } else {
          groups[key] = member;
        }
      }
      kept.groups = groups;
      return value;
    },
  };
});
vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => ({
    browser: {
      onTargetDestroyed: (target: string, listener: () => void) => {
        going.set(target, listener);
        return () => going.delete(target);
      },
    },
  }),
}));

const chatId = ChatIdSchema.parse("2026-12-01-read-the-menu");
const tabId = StoreId.newTabId();
const url = "https://example.com/menu";

/** Applies one change to the kept groups, as a window's ask is applied. */
function change(command: TabCommand) {
  const { changes } = outcomeOfAsk(
    new Map(tabMembersIn("groups", kept.groups)),
    {
      command,
      id: "window",
    },
  );
  for (const [, key, member] of changes) {
    kept.groups = { ...kept.groups, [key]: member };
  }
}

beforeEach(() => {
  going.clear();
  kept.groups = {
    "tab-groups.v4/group:a": {
      focused: 0,
      sides: [
        {
          tabs: [{ href: `/chats/${chatId}`, id: "chat-tab", kind: "screen" }],
          up: "chat-tab",
        },
      ],
    },
  };
});

describe("a page an agent opened with no tab", () => {
  it("is listed as its chat's, a page tab in no group, until its guest goes", () => {
    tablessPages.keep({ chatId, tabId, url });

    expect(tablessPages.list()).toEqual([{ chatId, tabId, targetId: tabId }]);
    expect(kept.groups["tab-groups.v4/-"]).toMatchObject({
      sides: [{ tabs: [{ id: tabId, kind: "page", openedBy: chatId, url }] }],
    });

    going.get(tabId)?.();

    expect(tablessPages.list()).toEqual([]);
    expect(kept.groups["tab-groups.v4/-"]).toBeUndefined();
  });

  it("stays as its guest goes once it has its group", () => {
    tablessPages.keep({ chatId, tabId, url });
    change({
      args: [{ ask: { chatTab: "chat-tab", agent: "work" }, id: tabId }],
      op: "adoptPageBesideChat",
    });

    expect(tablessPages.list()).toEqual([]);
    going.get(tabId)?.();

    expect(JSON.stringify(kept.groups["tab-groups.v4/group:a"])).toContain(
      tabId,
    );
  });
});
