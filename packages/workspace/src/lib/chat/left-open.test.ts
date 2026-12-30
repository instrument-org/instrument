import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { type LayoutSnapshot } from "../../schemas/group-layout";
import { StoreId } from "../../schemas/store-id";
import { ChatWrites } from "../chat-writes";
import { sessionOfChat } from "../record-folders";
import * as sessionLayout from "../session-layout";
import { workspacePlaces } from "../workspace-places";
import { ensureChat } from "./chat-records";
import { leftOpenOf } from "./left-open";

/**
 * Records `layouts` on the chat's own session, one message each, in order:
 * each as a send's layout, or as a turn's end where `type` says so.
 */
async function chatWithLayouts(
  layouts: (LayoutSnapshot | { layout: LayoutSnapshot; type: "turnEnd" })[],
): Promise<ChatId> {
  const chatId = await ensureChat(StoreId.newSessionId());
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    throw new Error("The chat has no session");
  }
  for (const each of layouts) {
    const layout = "type" in each ? each.layout : each;
    const id = StoreId.newMessageId();
    const createdAt = new Date();
    const saved = await ChatWrites.saveMessageWithParts(
      {
        id,
        metadata: {
          createdAt,
          finishedAt: createdAt,
          finishReason: "stop",
          modelId: "test-model",
          providerId: "test-provider",
          sessionId,
        },
        parts: [
          {
            data: layout,
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId: id,
              sessionId,
            },
            type: "type" in each ? "data-turnEndLayout" : "data-groupLayout",
          },
        ],
        role: "assistant",
      },
      chatId,
    );
    if (saved.isErr()) {
      throw saved.error;
    }
  }
  return chatId;
}

const chatTab = {
  address: "instrument://chat/x",
  id: "tab_chat",
  isThisChat: true,
  kind: "chat",
  title: "Plan",
} as const;

function layoutOf(...tabs: LayoutSnapshot["sides"][number]["tabs"]) {
  return {
    focused: 0,
    group: { id: "group:1" },
    sides: [{ tabs: [chatTab] }, { tabs }],
  } satisfies LayoutSnapshot;
}

describe("leftOpenOf", () => {
  it("answers the last layout's pages, files and folders, leaving out the chat and app screens", async () => {
    const chatId = await chatWithLayouts([
      layoutOf({
        address: "https://old.example",
        id: "tab_old",
        kind: "website",
        title: "Old",
      }),
      layoutOf(
        {
          address: "https://example.com/a",
          id: "tab_a",
          kind: "website",
          title: "A",
        },
        {
          address: "/Users/mac-user/Notes/plan.md",
          id: "tab_b",
          kind: "file",
          title: "plan.md",
        },
        {
          address: "/Users/mac-user/Notes",
          id: "tab_c",
          kind: "folder",
          title: "Notes",
        },
        {
          address: "instrument://screen/settings",
          id: "tab_d",
          kind: "builtIn",
          title: "Settings",
        },
        {
          address: "https://example.com/a",
          id: "tab_e",
          kind: "website",
          title: "A again",
        },
      ),
    ]);
    expect((await leftOpenOf(chatId))?.tabs).toEqual([
      {
        address: "https://example.com/a",
        ids: ["tab_a", "tab_e"],
        kind: "website",
        title: "A",
      },
      {
        address: "/Users/mac-user/Notes/plan.md",
        ids: ["tab_b"],
        kind: "file",
        title: "plan.md",
      },
      {
        address: "/Users/mac-user/Notes",
        ids: ["tab_c"],
        kind: "folder",
        title: "Notes",
      },
    ]);
  });

  // Asked again on every record written, and building the layout reads the
  // chat's folders and rules.
  it("builds no layout of the chat's folders for web pages alone", async () => {
    const chatId = await chatWithLayouts([
      layoutOf({
        address: "https://example.com/orders",
        id: "tab_a",
        kind: "website",
        title: "Orders",
      }),
    ]);
    const layout = vi.spyOn(sessionLayout, "sessionLayout");
    onTestFinished(() => {
      layout.mockRestore();
    });

    expect((await leftOpenOf(chatId))?.tabs).toHaveLength(1);
    expect(layout).not.toHaveBeenCalled();
  });

  it("counts a tab on an address two tabs share as up when either was", async () => {
    const chatId = await chatWithLayouts([
      layoutOf(
        {
          address: "https://example.com/orders",
          byAgent: true,
          id: "tab_a",
          kind: "website",
          title: "Orders",
        },
        {
          address: "https://example.com/cart",
          byAgent: true,
          id: "tab_b",
          kind: "website",
          title: "Cart",
        },
        {
          address: "https://example.com/orders",
          byAgent: true,
          id: "tab_c",
          isUp: true,
          kind: "website",
          title: "Orders",
        },
      ),
    ]);
    expect((await leftOpenOf(chatId))?.tabs).toEqual([
      {
        address: "https://example.com/orders",
        byAgent: true,
        ids: ["tab_a", "tab_c"],
        kind: "website",
        title: "Orders",
        wasUp: true,
      },
      {
        address: "https://example.com/cart",
        byAgent: true,
        ids: ["tab_b"],
        kind: "website",
        title: "Cart",
      },
    ]);
  });

  it("takes a turn's end over the send before it", async () => {
    const page = (address: string) =>
      layoutOf({ address, id: "tab_a", kind: "website", title: address });
    const chatId = await chatWithLayouts([
      page("https://example.com/sent"),
      { layout: page("https://example.com/opened-in-turn"), type: "turnEnd" },
    ]);
    expect((await leftOpenOf(chatId))?.tabs.map((tab) => tab.address)).toEqual([
      "https://example.com/opened-in-turn",
    ]);
  });

  it("names the chat's own tab in the last layout", async () => {
    const chatId = await chatWithLayouts([
      layoutOf({
        address: "https://example.com/a",
        id: "tab_a",
        kind: "website",
        title: "A",
      }),
    ]);
    expect((await leftOpenOf(chatId))?.chatTab).toBe("tab_chat");
  });

  it("answers nothing for a chat whose last layout is the chat alone", async () => {
    const chatId = await chatWithLayouts([layoutOf()]);
    expect(await leftOpenOf(chatId)).toBeUndefined();
  });

  it("answers a file another computer recorded where it is on this one", async () => {
    const otherRoot =
      "/Users/other-mac-user/Library/Mobile Documents/com~apple~CloudDocs/Instrument";
    const { rootDir } = workspacePlaces();
    const here = path.join(rootDir, "Files", "Report", "missed.html");
    await fs.mkdir(path.dirname(here), { recursive: true });
    await fs.writeFile(here, "<p>made</p>");
    const chatId = await chatWithLayouts([
      layoutOf({
        address: `${otherRoot}/Files/Report/missed.html`,
        id: "tab_a",
        kind: "file",
        title: "missed.html",
      }),
    ]);
    const sessionId = sessionOfChat(chatId);
    if (sessionId === undefined) {
      throw new Error("The chat has no session");
    }
    const id = StoreId.newMessageId();
    const createdAt = new Date();
    const told = await ChatWrites.saveMessageWithParts(
      {
        id,
        metadata: {
          agentName: "instrument",
          createdAt,
          environment: {
            computer: "Other Mac, macOS 27.0.1",
            homeFolder: "/Users/other-mac-user",
            outputFolder: `${otherRoot}/Files`,
            platform: "darwin",
            timeZone: "America/Chicago",
            workspaceSkillsFolder: `${otherRoot}/Skills`,
          },
          realRole: "user",
          sessionId,
        },
        parts: [
          {
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId: id,
              sessionId,
            },
            state: "done",
            text: "<system_info>…</system_info>",
            type: "text",
          },
        ],
        role: "session-context",
      },
      chatId,
    );
    if (told.isErr()) {
      throw told.error;
    }
    expect((await leftOpenOf(chatId))?.tabs.map((tab) => tab.address)).toEqual([
      here,
    ]);
  });
});
